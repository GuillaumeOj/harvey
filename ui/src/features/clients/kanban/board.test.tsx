// The kanban in the whole app: every move by pointer and by menu, the drag itself, the keyboard and the focus. jsdom has
// no layout: `layOut` gives the board one, and the pointer events are synthetic.
import { act, fireEvent, screen, waitFor, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { getToasts } from "@/components/ui-kit";
import { runAction } from "@/components/ui-kit/toast/store";
import { formatDate } from "@/lib/format";
import { events } from "@/lib/ipc";
import { BILLING_REFUSAL, namedRecord, STATUSES, status, tag } from "@/test/clients";
import { FakeApp, refValue, setUpClientsApp } from "@/test/clientsApp";
import { renderContactsApp, search, stubGridViewport } from "@/test/contactsApp";
import type { Client } from "../../contacts/keys";

vi.mock("@/lib/format", { spy: true });

type User = ReturnType<typeof userEvent.setup>;

let app: FakeApp;
let tearDown: () => Promise<void>;

const ARCHIVED = "2026-01-01T00:00:00.000Z";

const prospect = (id: string, name: string, statusId: string, fields: Partial<Client> = {}): Client =>
  namedRecord(id, name, { prospect_status: tag(statusId), ...fields });

/** The backend says that a record has changed. */
const changed = (id: string, entity: "client" | "ref_value" = "client") =>
  act(() => events.entityChanged.emit({ entity, ids: [id], source: "mcp" }));

beforeEach(() => {
  app = new FakeApp();
  tearDown = setUpClientsApp();
  stubGridViewport();
  app.contacts.settings["ui.prospects_view"] = "board";
  app.clients.add(
    prospect("ana", "Ana", "new", { first_contact_date: "2026-03-12" }),
    prospect("bob", "Bob", "new", { first_contact_date: "2026-03-01" }),
    prospect("cleo", "Cléo", "new"),
    prospect("dan", "Dan", "met"),
    prospect("eve", "Eve", "lost", { lost_reason: "Trop cher" }),
  );
});

afterEach(async () => {
  await tearDown();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const board = () => screen.getByRole("region", { name: "Kanban des prospects" });
const column = (key: string) => board().querySelector(`[data-board-column="${key}"]`) as HTMLElement;
const names = (key: string) =>
  within(column(key))
    .queryAllByRole("link")
    .map((link) => link.querySelector(".corps-fort")?.textContent);
const link = (id: string) => board().querySelector(`[data-card-id="${id}"] a`) as HTMLElement;
const written = () =>
  app.clients.calls
    .filter(({ cmd }) => cmd === "client_update" || cmd === "prospect_convert")
    .map(({ cmd, args }) => (cmd === "client_update" ? args.patch : { convert: args.prospectStatusId }));
const said = () => document.querySelector("[data-announcer]")?.textContent;
const toasts = () => getToasts().map((toast) => toast.message);

async function open() {
  const rendered = await renderContactsApp("/prospects", { settled: true });
  await waitFor(() => expect(within(board()).getAllByRole("link").length).toBeGreaterThan(0));
  return rendered;
}

const menuItems = () => [...document.querySelectorAll<HTMLElement>("[role^=menuitem]")];
/** Where the card under the pointer is drawn. */
const liftedStyle = () => document.querySelector<HTMLElement>("[data-lifted-card] > *")?.style;

const COLUMN_PX = 200;
const rectOf = (left: number, top: number, width: number, height: number) => new DOMRect(left, top, width, height);

/** Columns of 200 px side by side from 0, under a header of 50 px, in a board of `width` × 650 px; cards of 100 px. */
function layOut(width = 1600) {
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (this: Element) {
    const region = document.querySelector<HTMLElement>("[aria-label='Kanban des prospects']");
    if (!region?.contains(this)) return rectOf(0, 0, 0, 0);
    if (this === region) return rectOf(0, 0, width, 650);
    const holder = this.closest("[data-board-column]");
    const left = [...region.querySelectorAll("[data-board-column]")].indexOf(holder as Element) * COLUMN_PX;
    const x = left - region.scrollLeft;
    if (this === holder) return rectOf(x, 0, COLUMN_PX, 650);
    if (this.hasAttribute("data-board-cards")) return rectOf(x, 50, COLUMN_PX, 600);
    const card = this.closest("li");
    const rank = card ? [...(card.parentElement?.children ?? [])].indexOf(card) : 0;
    return rectOf(x, 50 + rank * 100, COLUMN_PX, 100);
  });
}

const at = (key: string, y = 300) => {
  const box = column(key).getBoundingClientRect();
  return { clientX: box.left + 100, clientY: y };
};
function pickUp(id: string) {
  const box = link(id).getBoundingClientRect();
  fireEvent.pointerDown(link(id), { button: 0, clientX: box.left + 10, clientY: box.top + 10 });
  fireEvent.pointerMove(window, { buttons: 1, clientX: box.left + 20, clientY: box.top + 10 });
}
const hover = (key: string, y?: number) => fireEvent.pointerMove(window, { ...at(key, y), buttons: 1 });

const labelOf = (key: string) => STATUSES.find((s) => s.id === key)?.label as string;
async function byPointer(_user: User, id: string, key: string) {
  layOut();
  pickUp(id);
  const point = at(key);
  hover(key);
  fireEvent.pointerUp(window, point);
}
async function byMenu(user: User, id: string, key: string) {
  act(() => link(id).focus());
  await user.keyboard("d");
  const label = labelOf(key);
  await screen.findByRole("menu");
  const item = menuItems().find(({ textContent: text }) => text === label || text?.startsWith(`${label} (`));
  await user.click(item as HTMLElement);
}

describe.each([
  ["by pointer", byPointer],
  ["by menu", byMenu],
])("a move %s", (_, moveTo) => {
  it.each([
    ["open to open", "ana", "met", { prospect_status_id: "met" }],
    ["lost to open", "eve", "new", { prospect_status_id: "new" }],
    ["between two lost statuses, without asking", "eve", "dropped", { prospect_status_id: "dropped" }],
  ])("%s: the card goes at once, locked, then stays with the focus", async (_, id, key, patch) => {
    const { user } = await open();
    const name = link(id).querySelector(".corps-fort")?.textContent as string;
    const release = app.clients.hold("client_update");
    await moveTo(user, id, key);
    await waitFor(() => expect(names(key)).toContain(name));
    const locked = within(column(key)).getByRole("link", { name: `${name}, déplacement en cours` });
    expect(locked.closest("[aria-busy=true]")).not.toBeNull();
    expect(screen.queryByRole("button", { name: `Déplacer ${name} vers…` })).not.toBeInTheDocument();
    // Neither the pointer nor the keyboard moves it meanwhile.
    fireEvent.pointerDown(locked, { button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(window, { buttons: 1, clientX: 50, clientY: 50 });
    expect(document.querySelector("[data-lifted-card]")).toBeNull();
    fireEvent.keyDown(locked, { key: "d" });
    fireEvent.contextMenu(locked);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    release();
    await waitFor(() => expect(said()).toBe(`Prospect ${name} déplacé vers ${labelOf(key)}.`));
    await waitFor(() => expect(link(id)).toHaveFocus());
    expect(names(key)).toContain(name);
    expect(board().querySelector("[aria-busy]")).toBeNull();
    expect(written()).toEqual([patch]);
    expect(toasts()).toEqual([]);
  });

  it.each(["won", "signed"])(
    "converts to « %s »: that status, a toast that leads to the page, the neighbour",
    async (key) => {
      const { user, router } = await open();
      const release = app.clients.hold("prospect_convert");
      await moveTo(user, "ana", key);
      // It stays where it was until the server has said yes.
      await waitFor(() => expect(link("ana")).toHaveAccessibleName("Ana, déplacement en cours"));
      expect(names("new")).toEqual(["Ana", "Bob", "Cléo"]);
      release();
      await waitFor(() => expect(names("new")).toEqual(["Bob", "Cléo"]));
      expect(within(column(key)).queryByRole("link")).not.toBeInTheDocument();
      await waitFor(() => expect(link("bob")).toHaveFocus());
      expect(written()).toEqual([{ convert: key }]);
      expect(getToasts()).toMatchObject([
        { kind: "success", message: "Prospect converti en client", action: { name: "Ouvrir la fiche de Ana" } },
      ]);
      await act(() => runAction(getToasts()[0]?.id ?? ""));
      await waitFor(() => expect(router.state.location.pathname).toBe("/clients/ana"));
    },
  );

  it("asks for the reason of a loss, then records it", async () => {
    const { user } = await open();
    await moveTo(user, "ana", "lost");
    const dialog = await screen.findByRole("dialog", { name: "Marquer comme perdu" });
    expect(document.querySelector('[data-board-column="lost"] [data-card-id="ana"]')).not.toBeNull();
    await user.click(within(dialog).getByRole("button", { name: "Marquer comme perdu" }));
    expect(await within(dialog).findByText("Saisissez le motif.")).toBeInTheDocument();
    expect(written()).toEqual([]);
    await user.type(within(dialog).getByRole("textbox"), "Trop loin");
    // The lists are read again meanwhile: the dialog and what is typed stay.
    await changed("dan");
    await user.click(within(dialog).getByRole("button", { name: "Marquer comme perdu" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(written()).toEqual([{ prospect_status_id: "lost", lost_reason: "Trop loin" }]);
    expect(names("lost")).toContain("Ana");
    await waitFor(() => expect(link("ana")).toHaveFocus());
    expect(board().querySelector("[aria-busy]")).toBeNull();
  });

  it("puts the card back when the reason is not given", async () => {
    const { user } = await open();
    await moveTo(user, "ana", "lost");
    await screen.findByRole("dialog");
    await user.keyboard("{Escape}");
    await waitFor(() => expect(names("new")).toEqual(["Ana", "Bob", "Cléo"]));
    await waitFor(() => expect(said()).toBe("Déplacement annulé."));
    expect(written()).toEqual([]);
    await waitFor(() => expect(link("ana")).toHaveFocus());
  });

  it("says a prospect is already a client, and reads the board again", async () => {
    const { user } = await open();
    app.clients.change("ana", { stage: "client" });
    await moveTo(user, "ana", "won");
    await waitFor(() => expect(toasts()).toEqual(["Ce prospect est déjà client."]));
    await waitFor(() => expect(names("new")).toEqual(["Bob", "Cléo"]));
    await waitFor(() => expect(link("bob")).toHaveFocus());
  });

  const refuseBilling = () => app.clients.fail("prospect_convert", BILLING_REFUSAL);

  it("asks for the billing profile a conversion was refused for, then converts the saved record", async () => {
    app.clients.change("ana", { is_professional: true });
    const { user } = await open();
    refuseBilling();
    await moveTo(user, "ana", "signed");
    const dialog = await screen.findByRole("dialog", { name: "Profil de facturation" });
    // The card is back under the dialog, and free.
    expect(document.querySelector('[data-board-column="new"] [data-card-id="ana"]')).not.toBeNull();
    expect(document.querySelector("[data-board-column] [aria-busy]")).toBeNull();
    const siren = within(dialog).getByRole("textbox", { name: /SIREN/ });
    await waitFor(() => expect(siren).toHaveFocus());
    await user.type(siren, "732829320");
    await user.type(within(dialog).getByRole("textbox", { name: /TVA/ }), "FR44732829320");
    await user.click(within(dialog).getByRole("button", { name: "Enregistrer et convertir" }));
    await waitFor(() => expect(names("new")).toEqual(["Bob", "Cléo"]));
    expect(written().at(-1)).toEqual({ convert: "signed" });
    expect(app.clients.records.get("ana")).toMatchObject({ stage: "client", billing_siren: "732829320" });
    expect(toasts()).toEqual(["Prospect converti en client"]);
    await waitFor(() => expect(link("bob")).toHaveFocus());
  });

  it("puts the card back when the billing profile is not completed", async () => {
    app.clients.change("ana", { is_professional: true });
    const { user } = await open();
    refuseBilling();
    await moveTo(user, "ana", "won");
    await screen.findByRole("dialog", { name: "Profil de facturation" });
    await user.keyboard("{Escape}");
    await waitFor(() => expect(link("ana")).toHaveFocus());
    await waitFor(() => expect(said()).toBe("Déplacement annulé."));
    expect(names("new")).toEqual(["Ana", "Bob", "Cléo"]);
    expect(app.clients.records.get("ana")?.stage).toBe("prospect");
  });

  it("gives up when the record of a refused conversion cannot be read", async () => {
    const { user } = await open();
    refuseBilling();
    app.clients.fail("client_get");
    await moveTo(user, "ana", "won");
    await waitFor(() => expect(getToasts()).toMatchObject([{ kind: "error" }]));
    await waitFor(() => expect(link("ana")).toHaveFocus());
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("tries again by itself when the version alone is stale", async () => {
    const { user } = await open();
    app.clients.change("ana", { short_code: "ABC" });
    await moveTo(user, "ana", "met");
    await waitFor(() => expect(said()).toBe("Prospect Ana déplacé vers met."));
    expect(written()).toHaveLength(2);
    expect(toasts()).toEqual([]);
  });

  it("shows the new state when the status has changed elsewhere", async () => {
    const { user } = await open();
    app.clients.change("ana", { prospect_status: tag("lost") });
    await moveTo(user, "ana", "met");
    await waitFor(() =>
      expect(toasts()).toEqual(["Le statut de Ana a été modifié entre-temps. Le kanban a été mis à jour."]),
    );
    await waitFor(() => expect(names("lost")).toContain("Ana"));
    await waitFor(() => expect(link("ana")).toHaveFocus());
    expect(app.clients.records.get("ana")?.prospect_status?.id).toBe("lost");
  });

  it("puts the card back on any other error", async () => {
    const { user } = await open();
    app.clients.fail("client_update");
    await moveTo(user, "ana", "met");
    await waitFor(() => expect(getToasts()).toMatchObject([{ kind: "error" }]));
    await waitFor(() => expect(names("new")).toEqual(["Ana", "Bob", "Cléo"]));
    await waitFor(() => expect(link("ana")).toHaveFocus());
  });

  it("moves a card out of « Autres statuts », which then goes", async () => {
    app.clients.add(prospect("old", "Odile", "old"));
    const { user } = await open();
    expect(names("other")).toEqual(["Odile"]);
    expect(within(column("other")).getByText("Statuts désactivés. Vous ne pouvez rien y déposer.")).toBeInTheDocument();
    await moveTo(user, "old", "met");
    await waitFor(() => expect(names("met")).toContain("Odile"));
    expect(board().querySelector('[data-board-column="other"]')).toBeNull();
  });
});

describe("at rest", () => {
  it("has a column per active status, its count, its cards by first contact, and no archived prospect", async () => {
    app.clients.add(prospect("gone", "Zoé", "new", { archived_at: ARCHIVED }));
    await open();
    expect(
      within(board())
        .getAllByRole("heading", { level: 2 })
        .map((heading) => heading.textContent),
    ).toEqual([
      "new, 3 prospects",
      "met, 1 prospect",
      "won, colonne de conversion",
      "signed, colonne de conversion",
      "lost, 1 prospect",
      "dropped, 0 prospect",
    ]);
    expect(names("new")).toEqual(["Ana", "Bob", "Cléo"]);
    expect(within(column("won")).getByText(/^Déposez un prospect ici/)).toBeInTheDocument();
    expect(within(column("dropped")).getByText("Aucun prospect")).toBeInTheDocument();
    expect(screen.getByText("5 prospects")).toBeInTheDocument();
    expect(board()).toHaveAccessibleDescription(/^Flèches pour passer/);
  });

  it("reads a card in full, and leaves out what it has not", async () => {
    app.contacts.refs.practice_area = [refValue("practice_area", "family", "Famille", 0)];
    app.clients.add(
      prospect("full", "Benali Conseil", "old", {
        contact: { kind: "company" } as Client["contact"],
        expected_area: { ...tag("family"), label: "Famille" },
        source: { ...tag("web"), label: "Site web" },
        first_contact_date: "2026-03-02",
      }),
    );
    await open();
    expect(link("full")).toHaveAccessibleName(
      "Benali Conseil, Société, Famille, premier contact le 02/03/2026, source\u00a0: Site web, old",
    );
    expect(link("full")).toHaveTextContent("Benali ConseilFamille02/03/2026Site webold");
    expect(link("cleo")).toHaveAccessibleName("Cléo, Personne");
    expect(link("cleo")).toHaveTextContent(/^Cléo$/);
    const { violations } = await axe.run(document.body, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    expect(violations).toEqual([]);
  });

  it("follows what changes elsewhere, and keeps the focus on the card", async () => {
    await open();
    act(() => link("ana").focus());
    app.clients.change("ana", { prospect_status: tag("met") });
    await changed("ana");
    await waitFor(() => expect(names("met")).toContain("Ana"));
    await waitFor(() => expect(link("ana")).toHaveFocus());
    app.contacts.refs.prospect_status = [...STATUSES, status("later", "open", 9, { label: "Plus tard" })];
    await changed("later", "ref_value");
    expect(await screen.findByRole("heading", { name: "Plus tard, 0 prospect" })).toBeInTheDocument();
  });

  it("shows empty columns when every prospect is archived, and the empty state when there is none", async () => {
    app.clients.records.clear();
    app.clients.add(prospect("gone", "Zoé", "new", { archived_at: ARCHIVED }));
    await renderContactsApp("/prospects", { settled: true });
    expect(await screen.findByText("0 prospect")).toBeInTheDocument();
    expect(within(board()).getAllByText("Aucun prospect")).toHaveLength(4);
    app.clients.records.clear();
    await changed("gone");
    await waitFor(() => expect(screen.queryByRole("region", { name: "Kanban des prospects" })).toBeNull());
    expect(screen.getByRole("radio", { name: "Kanban" })).toBeChecked();
    expect(screen.getAllByRole("button", { name: "Nouveau prospect" })).toHaveLength(1);
  });

  it("replaces the columns when nothing matches", async () => {
    const { user } = await open();
    await user.type(search(), "zzz");
    await user.click(await screen.findByRole("button", { name: "Effacer la recherche" }));
    await waitFor(() => expect(names("new")).toHaveLength(3));
  });

  it("says it cannot be read, and tries again", async () => {
    for (let i = 0; i < 3; i += 1) app.clients.fail("client_list");
    const { user } = await renderContactsApp("/prospects", { settled: true });
    expect(await screen.findByText("Impossible d’afficher le kanban")).toBeInTheDocument();
    for (let i = 0; i < 3 && screen.queryByRole("button", { name: "Réessayer" }); i += 1) {
      await user.click(screen.getByRole("button", { name: "Réessayer" }));
      await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    }
    await waitFor(() => expect(names("new")).toHaveLength(3));
  });
});

describe("the drag", () => {
  const lifted = () => document.querySelector<HTMLElement>("[data-lifted-card]");
  const strip = (key: string) => column(key).querySelector("[data-drop-strip]")?.textContent;

  it("starts past 4 px, follows the pointer, and leaves an empty place", async () => {
    await open();
    layOut();
    fireEvent.pointerDown(link("ana"), { button: 0, clientX: 10, clientY: 60 });
    fireEvent.pointerMove(window, { buttons: 1, clientX: 12, clientY: 62 });
    expect(lifted()).toBeNull();
    fireEvent.pointerMove(window, { buttons: 1, clientX: 40, clientY: 80 });
    expect(lifted()).toHaveTextContent("Ana");
    expect(liftedStyle()).toMatchObject({
      left: "0px",
      top: "50px",
      width: "200px",
      transform: "translate(30px, 20px)",
    });
    expect(column("new").querySelectorAll("[data-card-slot]")).toHaveLength(1);
    expect(names("new")).toEqual(["Ana", "Bob", "Cléo"]);
  });

  it.each([
    ["new", undefined],
    ["met", "Déposer ici"],
    ["lost", "Déposer pour marquer comme perdu"],
    ["signed", "Déposer pour convertir en clientLa conversion est définitive."],
    ["other", "Impossible de déposer ici"],
  ])("says what a drop does on « %s »", async (key, text) => {
    app.clients.add(prospect("old", "Odile", "old"));
    await open();
    layOut();
    pickUp("ana");
    hover(key);
    expect(strip(key)).toBe(text);
    expect(document.querySelectorAll("[data-drop-strip]")).toHaveLength(text ? 1 : 0);
    expect(lifted()?.textContent?.includes("Conversion")).toBe(key === "signed");
    expect(lifted()?.className.includes("cursor-not-allowed")).toBe(key === "other");
  });

  it.each<[string, () => void]>([
    ["« Autres statuts »", () => fireEvent.pointerUp(window, at("other"))],
    ["outside the columns", () => fireEvent.pointerUp(window, { clientX: 5000, clientY: 300 })],
    ["with Échap", () => fireEvent.keyDown(window, { key: "Escape" })],
    ["when the pointer is lost", () => fireEvent.pointerCancel(window, at("met"))],
  ])("a card let go %s goes back, and says so", async (_, letGo) => {
    app.clients.add(prospect("old", "Odile", "old"));
    await open();
    layOut();
    pickUp("bob");
    hover("met");
    letGo();
    expect(document.querySelector("[data-drop-strip]")).toBeNull();
    expect(liftedStyle()?.transform).toBe("translate(0px)");
    await waitFor(() => expect(lifted()).toBeNull());
    await waitFor(() => expect(said()).toBe("Déplacement annulé."));
    expect(link("bob")).toHaveFocus();
    expect(written()).toEqual([]);
  });

  it("does nothing on its own column, not even the click of the release", async () => {
    const { router } = await open();
    layOut();
    pickUp("ana");
    fireEvent.pointerUp(window, at("new"));
    fireEvent.click(link("ana"));
    await waitFor(() => expect(lifted()).toBeNull());
    expect(said()).toBe("");
    expect(written()).toEqual([]);
    expect(router.state.location.pathname).toBe("/prospects");
    // The next one counts.
    await act(() => new Promise((resolve) => setTimeout(resolve, 5)));
    fireEvent.click(link("ana"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/ana"));
  });

  it("leaves the next click alone when the release after Échap never arrives", async () => {
    const { router } = await open();
    layOut();
    pickUp("bob");
    fireEvent.keyDown(window, { key: "Escape" });
    fireEvent.pointerDown(link("ana"), { button: 0 });
    fireEvent.pointerUp(link("ana"));
    fireEvent.click(link("ana"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/ana"));
  });

  it("ignores the other buttons, ⌃-click and the browser's own drag of a link", async () => {
    await open();
    layOut();
    for (const init of [{ button: 2 }, { button: 0, ctrlKey: true }]) {
      fireEvent.pointerDown(link("ana"), { ...init, clientX: 10, clientY: 60 });
      fireEvent.pointerMove(window, { buttons: 1, clientX: 100, clientY: 100 });
      expect(lifted()).toBeNull();
    }
    expect(fireEvent.dragStart(link("ana"))).toBe(false);
  });

  it("forgets a press whose release never arrived when another card is pressed", async () => {
    await open();
    layOut();
    fireEvent.pointerDown(link("ana"), { button: 0, clientX: 10, clientY: 60 });
    pickUp("bob");
    expect(lifted()).toHaveTextContent("Bob");
    hover("signed");
    fireEvent.pointerUp(window, at("signed"));
    await waitFor(() => expect(written()).toEqual([{ convert: "signed" }]));
    expect(app.clients.of("prospect_convert")).toMatchObject([{ id: "bob" }]);
    expect(names("new")).toContain("Ana");
  });

  it("does not lift a card when the pointer moves with no button down after a lost release", async () => {
    await open();
    layOut();
    fireEvent.pointerDown(link("ana"), { button: 0, clientX: 10, clientY: 60 });
    fireEvent.pointerMove(window, { ...at("signed"), buttons: 0 });
    expect(lifted()).toBeNull();
    fireEvent.pointerUp(window, at("signed"));
    expect(written()).toEqual([]);
  });

  it.each<[string, () => void]>([
    ["a move with no button down", () => fireEvent.pointerMove(window, { ...at("signed"), buttons: 0 })],
    ["a new press", () => fireEvent.pointerDown(link("bob"), { button: 0, buttons: 1, ...at("signed") })],
  ])("a held card whose release was lost goes back at %s, and is never converted", async (_, next) => {
    await open();
    layOut();
    pickUp("ana");
    hover("signed");
    next();
    fireEvent.pointerUp(window, at("signed"));
    expect(liftedStyle()?.transform).toBe("translate(0px)");
    await waitFor(() => expect(lifted()).toBeNull());
    await waitFor(() => expect(said()).toBe("Déplacement annulé."));
    expect(written()).toEqual([]);
  });

  it("stops when the card leaves the board meanwhile", async () => {
    await open();
    layOut();
    pickUp("ana");
    app.clients.change("ana", { archived_at: ARCHIVED });
    await changed("ana");
    await waitFor(() => expect(lifted()).toBeNull());
    fireEvent.pointerUp(window, at("met"));
    expect(written()).toEqual([]);
  });

  it("checks the move against the card as it was picked up", async () => {
    await open();
    layOut();
    pickUp("ana");
    app.clients.change("ana", { prospect_status: tag("lost") });
    await changed("ana");
    await waitFor(() => expect(names("lost")).toContain("Ana"));
    hover("met");
    fireEvent.pointerUp(window, at("met"));
    await waitFor(() => expect(toasts()).toHaveLength(1));
    expect(app.clients.records.get("ana")?.prospect_status?.id).toBe("lost");
  });

  it("scrolls sideways and inside the column while the pointer stays near an edge", async () => {
    await open();
    layOut(700);
    pickUp("ana");
    fireEvent.pointerMove(window, { buttons: 1, clientX: 690, clientY: 300 });
    await waitFor(() => expect(board().scrollLeft).toBeGreaterThan(20));
    fireEvent.pointerMove(window, { buttons: 1, clientX: 5, clientY: 300 });
    await waitFor(() => expect(board().scrollLeft).toBeLessThan(5));
    const cards = column("new").querySelector("[data-board-cards]") as HTMLElement;
    fireEvent.pointerMove(window, { buttons: 1, clientX: 100, clientY: 645 });
    await waitFor(() => expect(cards.scrollTop).toBeGreaterThan(20));
    fireEvent.pointerUp(window, { clientX: 100, clientY: 300 });
    const still = cards.scrollTop;
    await act(() => new Promise((resolve) => setTimeout(resolve, 50)));
    expect(cards.scrollTop).toBe(still);
  });
});

describe("without a mouse", () => {
  it("has one card in the Tab order, and the arrows go through the board", async () => {
    const { user } = await open();
    expect(board().querySelectorAll("a[tabindex='0']")).toHaveLength(1);
    act(() => search().focus());
    await user.keyboard("{ArrowDown}");
    await waitFor(() => expect(link("ana")).toHaveFocus());
    for (const [key, id] of [
      ["ArrowUp", "ana"],
      ["ArrowDown", "bob"],
      ["End", "cleo"],
      ["ArrowRight", "dan"],
      ["ArrowRight", "eve"],
      ["ArrowRight", "eve"],
      ["ArrowLeft", "dan"],
      ["ArrowLeft", "ana"],
      ["ArrowDown", "bob"],
      ["Home", "ana"],
    ] as const) {
      await user.keyboard(`{${key}}`);
      expect(link(id)).toHaveFocus();
    }
    await user.tab();
    expect(screen.getByRole("button", { name: "Déplacer Ana vers…" })).toHaveFocus();
    await user.tab();
    expect(board()).not.toContainElement(document.activeElement as HTMLElement);
  });

  it("opens the page with ↩", async () => {
    const { user, router } = await open();
    act(() => link("dan").focus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/dan"));
  });

  it.each<[string, (user: User) => unknown, () => HTMLElement]>([
    ["D", (user) => user.keyboard("d"), () => link("dan")],
    ["⇧F10", (user) => user.keyboard("{Shift>}{F10}{/Shift}"), () => link("dan")],
    ["a right click", () => fireEvent.contextMenu(link("dan")), () => link("dan")],
    [
      "the « … » button",
      (user) => user.click(screen.getByRole("button", { name: "Déplacer Dan vers…" })),
      () => screen.getByRole("button", { name: "Déplacer Dan vers…" }),
    ],
  ])("opens the menu with %s, and gives the focus back", async (way, ask, back) => {
    const byKey = way === "D" || way === "⇧F10";
    const { user } = await open();
    act(() => link("dan").focus());
    await ask(user);
    const menu = await screen.findByRole("menu", { name: "Déplacer vers…" });
    expect(menuItems().map((item) => item.textContent)).toEqual([
      "new",
      "met",
      "lost",
      "dropped",
      "won (convertir en client)",
      "signed (convertir en client)",
      "Ouvrir la fiche",
    ]);
    const current = within(menu).getByRole("menuitemradio", { name: "met" });
    expect(current).toBeChecked();
    expect(current).toHaveAttribute("aria-disabled", "true");
    // By a key it starts on the first item, by a click on none.
    if (byKey) await waitFor(() => expect(menuItems()[0]).toHaveFocus());
    else expect(menu).toHaveFocus();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(back()).toHaveFocus());
    expect(written()).toEqual([]);
  });

  it("leaves « D » with a modifier to the app", async () => {
    await open();
    act(() => link("dan").focus());
    fireEvent.keyDown(link("dan"), { key: "d", metaKey: true });
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("opens the page from the menu", async () => {
    const { user, router } = await open();
    act(() => link("dan").focus());
    await user.keyboard("d");
    await user.click(await screen.findByRole("menuitem", { name: "Ouvrir la fiche" }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/dan"));
  });

  it("closes the menu of a card that leaves the board", async () => {
    const { user } = await open();
    act(() => link("dan").focus());
    await user.keyboard("d");
    await screen.findByRole("menu");
    app.clients.change("dan", { archived_at: ARCHIVED });
    await changed("dan");
    await waitFor(() => expect(screen.queryByRole("menu")).not.toBeInTheDocument());
    // Dan is alone in the column: the nearest one that has a card takes the focus.
    await waitFor(() => expect(link("ana")).toHaveFocus());
  });

  it("gives the focus to the title when the last card is converted", async () => {
    for (const id of ["ana", "bob", "cleo", "eve"]) app.clients.records.delete(id);
    const { user } = await open();
    await byMenu(user, "dan", "won");
    await waitFor(() => expect(screen.getByRole("heading", { level: 1 })).toHaveFocus());
  });

  it("does not take the focus back from where the user has put it", async () => {
    const { user } = await open();
    const release = app.clients.hold("client_update");
    await byMenu(user, "ana", "met");
    await waitFor(() => expect(link("ana")).toHaveFocus());
    await user.click(search());
    release();
    await waitFor(() => expect(said()).toBe("Prospect Ana déplacé vers met."));
    await waitFor(() => expect(board().querySelector("[aria-busy]")).toBeNull());
    expect(search()).toHaveFocus();
  });
});

describe("several moves at once", () => {
  it("asks one question at a time", async () => {
    app.clients.change("ana", { is_professional: true });
    const { user } = await open();
    const refuse = app.clients.hold("prospect_convert", BILLING_REFUSAL);
    await byMenu(user, "ana", "won");
    await byMenu(user, "bob", "lost");
    const lost = await screen.findByRole("dialog", { name: "Marquer comme perdu" });
    await user.type(within(lost).getByRole("textbox"), "Trop loin");
    refuse();
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    expect(within(lost).getByRole("textbox")).toHaveValue("Trop loin");
    await user.click(within(lost).getByRole("button", { name: "Marquer comme perdu" }));
    expect(await screen.findByRole("dialog", { name: "Profil de facturation" })).toBeInTheDocument();
    expect(app.clients.records.get("bob")?.lost_reason).toBe("Trop loin");
  });

  it("still says why a conversion was refused once the user has left the board", async () => {
    const { user } = await open();
    const release = app.clients.hold("prospect_convert", BILLING_REFUSAL);
    await byMenu(user, "ana", "won");
    await user.click(screen.getByRole("radio", { name: "Tableau" }));
    await screen.findByRole("grid");
    release();
    await waitFor(() => expect(getToasts()).toMatchObject([{ kind: "error" }]));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("still says why when the board is left while the refused record is read", async () => {
    const { user } = await open();
    app.clients.fail("prospect_convert", BILLING_REFUSAL);
    const release = app.clients.hold("client_get");
    await byMenu(user, "ana", "won");
    await waitFor(() => expect(app.clients.of("client_get")).toHaveLength(1));
    await user.click(screen.getByRole("radio", { name: "Tableau" }));
    await screen.findByRole("grid");
    release();
    await waitFor(() => expect(getToasts()).toMatchObject([{ kind: "error" }]));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

it("does not draw again a card the move does not touch", async () => {
  await open();
  layOut();
  vi.mocked(formatDate).mockClear();
  pickUp("cleo");
  hover("met");
  fireEvent.pointerUp(window, at("met"));
  await waitFor(() => expect(said()).toBe("Prospect Cléo déplacé vers met."));
  // Ana gives its Tab stop away; nothing changes for Bob, whose date is this one.
  expect(formatDate).not.toHaveBeenCalledWith("2026-03-01");
});
