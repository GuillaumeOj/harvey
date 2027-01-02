import { act, screen, waitFor, within } from "@testing-library/react";
import type userEvent from "@testing-library/user-event";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { NumberingPreview_Serialize } from "@/bindings";
import { getToasts } from "@/components/ui-kit";
import type { Matter } from "@/features/contacts/keys";
import { namedRecord } from "@/test/clients";
import { renderContactsApp } from "@/test/contactsApp";
import { areaTag, matter, party } from "@/test/matters";
import { FakeMattersApp, setUpMattersApp } from "@/test/mattersApp";
import { registerDuplicateMatter } from "./register";

type User = ReturnType<typeof userEvent.setup>;

let app: FakeMattersApp;
let tearDown: () => Promise<void>;
let unregister: () => void;

const SOURCE_CLIENT: Matter["client"] = {
  id: "k-a",
  stage: "client",
  kind: "person",
  display_name: "Hélène Aubry",
  archived_at: null,
};

beforeEach(() => {
  app = new FakeMattersApp();
  tearDown = setUpMattersApp();
  unregister = registerDuplicateMatter();
  app.clients.add(namedRecord("k-a", "Hélène Aubry", { stage: "client" }));
  app.clients.add(namedRecord("k-b", "Société Belvédère", { stage: "client" }));
  app.matters.clients = app.clients.records as unknown as typeof app.matters.clients;
  source();
});

afterEach(async () => {
  await tearDown();
  unregister();
  vi.restoreAllMocks();
});

/** The matter duplicated, with three parties. */
function source(fields: Partial<Matter> = {}, parties = 3) {
  app.matters.add(
    matter({ title: "Divorce Aubry", client: SOURCE_CLIENT, practice_area: areaTag("family"), ...fields }),
  );
  app.matters.parties.clear();
  for (let i = 0; i < parties; i++) {
    const record = party({ id: `y${i}`, position: i, display_name: `Partie ${i}` });
    app.matters.parties.set(record.id, record);
  }
}

const preview = (reference: string | null, ...keys: string[]): NumberingPreview_Serialize => ({
  reference,
  next_value: 1,
  errors: keys.map((key) => ({ key, field: null })) as unknown as NumberingPreview_Serialize["errors"],
});
const AREA_CODE = "numbering.area_code_missing";
const CLIENT_CODE = "numbering.client_short_code_missing";

const dialog = () => screen.getByRole("dialog", { name: "Dupliquer le dossier" });
const title = () => within(dialog()).getByRole("textbox", { name: /^Intitulé/ }) as HTMLInputElement;
const area = () => within(dialog()).getByRole("combobox", { name: /^Domaine/ });
const clientRow = () => within(dialog()).getByRole("group", { name: "Client" });
const clientSearch = () => within(dialog()).getByRole("combobox", { name: /^Client/ });
const block = () => within(dialog()).getByRole("group", { name: "Référence" });
const checkbox = (name = "Copier les parties (3)") => within(dialog()).getByRole("checkbox", { name });
const button = (name: string | RegExp) => within(dialog()).getByRole("button", { name });
const sent = () => app.matters.of("matter_duplicate") as { id: string; input: Record<string, unknown> }[];
const toasts = () => getToasts().map((toast) => toast.message);

async function open(path = "/dossiers/m1") {
  const rendered = await renderContactsApp(path);
  await rendered.user.click(await screen.findByRole("button", { name: "Actions sur le dossier" }));
  await rendered.user.click(await screen.findByRole("menuitem", { name: "Dupliquer le dossier" }));
  await screen.findByRole("dialog", { name: "Dupliquer le dossier" });
  return rendered;
}

async function pickArea(user: User, option: string) {
  await user.click(area());
  await user.click(await screen.findByRole("option", { name: option }));
}

async function retitle(user: User) {
  await user.clear(title());
  await user.type(title(), "Bornage");
}

async function changeClient(user: User) {
  await user.click(button("Changer"));
  await user.type(clientSearch(), "belv");
  await user.click(await screen.findByRole("option", { name: /Société Belvédère/ }));
  await waitFor(() => expect(area()).toHaveFocus());
}

describe("the menu entry", () => {
  it.each([
    ["an open", {}],
    ["a closed", { closed_at: "2026-12-20T00:00:00.000Z" }],
    ["an archived", { archived_at: "2026-12-20T00:00:00.000Z" }],
  ])("opens the modal from %s matter", async (_, fields) => {
    source(fields);
    await open();
    expect(title()).toHaveValue("Divorce Aubry (copie)");
  });

  it("is not in the « + » menu", async () => {
    const { user } = await renderContactsApp("/personnes");
    await user.click(screen.getByRole("button", { name: /^Nouveau \(/ }));
    await screen.findByRole("menuitem", { name: "Nouveau dossier" });
    expect(screen.queryByRole("menuitem", { name: "Dupliquer le dossier" })).not.toBeInTheDocument();
  });

  it("gives the focus back to « … » when cancelled", async () => {
    const { user } = await open();
    await user.click(button("Annuler"));
    await waitFor(() => expect(screen.getByRole("button", { name: "Actions sur le dossier" })).toHaveFocus());
    expect(sent()).toEqual([]);
  });
});

describe("the prefill", () => {
  it("has the title selected, the client, the area, the preview and the ticked parties", async () => {
    await open();
    await waitFor(() => expect(title()).toHaveFocus());
    expect([title().selectionStart, title().selectionEnd]).toEqual([0, "Divorce Aubry (copie)".length]);
    expect(clientRow()).toHaveTextContent("Hélène AubryClientChanger");
    expect(area()).toHaveTextContent("Famille");
    expect(await within(dialog()).findByText("Référence prévue : 2026-0002.")).toBeInTheDocument();
    expect(within(block()).queryByRole("button")).not.toBeInTheDocument();
    expect(await within(dialog()).findByRole("checkbox", { name: "Copier les parties (3)" })).toBeChecked();
    expect(checkbox()).toHaveAccessibleDescription("Avec les informations de procédure et les notes.");
    expect(dialog()).toHaveAccessibleDescription(
      "Le nouveau dossier s’ouvre aujourd’hui, sans le résumé, les notes ni les fichiers du dossier.",
    );
    expect(within(dialog()).queryByText(/convention/)).not.toBeInTheDocument();
    expect((await axe.run(dialog(), { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
  });

  it("announces a preview that is already known as the modal opens", async () => {
    const { user } = await open();
    await within(dialog()).findByText("Référence prévue : 2026-0002.");
    await user.click(button("Annuler"));
    await user.click(await screen.findByRole("button", { name: "Actions sur le dossier" }));
    await user.click(await screen.findByRole("menuitem", { name: "Dupliquer le dossier" }));
    await screen.findByRole("dialog", { name: "Dupliquer le dossier" });
    expect(await within(dialog()).findByText("Référence prévue : 2026-0002.")).toBeInTheDocument();
  });

  it("says that a long title was cut, until it is edited", async () => {
    source({ title: "a".repeat(200) });
    const { user } = await open();
    expect(title()).toHaveValue(`${"a".repeat(191)}… (copie)`);
    expect(title()).toHaveAccessibleDescription(/L’intitulé a été raccourci pour tenir en 200 caractères\./);
    await user.type(title(), "{ArrowRight}{Backspace}");
    expect(within(dialog()).queryByText(/raccourci/)).not.toBeInTheDocument();
  });

  it("says that the source is archived", async () => {
    source({ archived_at: "2026-12-20T00:00:00.000Z" });
    await open();
    const line = "Ce dossier est archivé. Le nouveau ne le sera pas.";
    expect(within(dialog()).getByText(line)).toBeInTheDocument();
    expect(dialog()).toHaveAccessibleDescription(new RegExp(line));
  });

  it("leaves an archived client out, says why, and leads to its page", async () => {
    source({ client: { ...SOURCE_CLIENT, archived_at: "2026-01-01T00:00:00.000Z" } });
    const { user, router } = await open();
    expect(clientSearch()).toHaveValue("");
    const line = /La fiche de Hélène Aubry est archivée\. Choisissez un autre client/;
    expect(clientSearch()).toHaveAccessibleDescription(line);
    expect(block()).toHaveTextContent("Choisissez un client : la référence sera calculée.");
    await user.click(button("Ouvrir sa fiche"));
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/k-a"));
  });

  it("keeps the focus on the selected title with no client, and gives it to the search on « Changer »", async () => {
    source({ client: { ...SOURCE_CLIENT, archived_at: "2026-01-01T00:00:00.000Z" } });
    const { user } = await open();
    await waitFor(() => expect(title()).toHaveFocus());
    expect([title().selectionStart, title().selectionEnd]).toEqual([0, "Divorce Aubry (copie)".length]);
    await user.keyboard("Bail");
    expect(title()).toHaveValue("Bail");
    await user.type(clientSearch(), "belv");
    await user.click(await screen.findByRole("option", { name: /Société Belvédère/ }));
    await user.click(button("Changer"));
    expect(clientSearch()).toHaveFocus();
  });

  it("requires a client, and drops the line once one is chosen", async () => {
    source({ client: { ...SOURCE_CLIENT, archived_at: "2026-01-01T00:00:00.000Z" } });
    const { user } = await open();
    await user.click(button("Dupliquer"));
    expect(await within(dialog()).findByText("Ce champ est obligatoire.")).toBeInTheDocument();
    await user.type(clientSearch(), "belv");
    await user.click(await screen.findByRole("option", { name: /Société Belvédère/ }));
    expect(within(dialog()).queryByText(/est archivée/)).not.toBeInTheDocument();
    expect(within(dialog()).getByText("Vous changez de client : les parties restent les mêmes.")).toBeInTheDocument();
  });

  it("leaves a deactivated area out and says so", async () => {
    source({ practice_area: { ...areaTag("old"), label: "Bail", active: false } });
    const { user } = await open();
    const line = "Le domaine « Bail » est désactivé : il n’est pas repris.";
    expect(area()).toHaveAccessibleDescription(line);
    expect(dialog()).toHaveAccessibleDescription(new RegExp(line));
    await pickArea(user, "Famille");
    expect(within(dialog()).queryByText(line)).not.toBeInTheDocument();
  });

  it("refuses a blank title on its field", async () => {
    const { user } = await open();
    await user.clear(title());
    await user.click(button("Dupliquer"));
    expect(await within(dialog()).findByText("Saisissez l’intitulé du dossier.")).toBeInTheDocument();
    expect(sent()).toEqual([]);
  });
});

describe("the parties", () => {
  it("are said absent, with no checkbox", async () => {
    source({}, 0);
    await open();
    expect(await within(dialog()).findByText("Aucune partie.")).toBeInTheDocument();
    expect(within(dialog()).queryByRole("checkbox")).not.toBeInTheDocument();
  });

  it("are offered without a number while they cannot be counted", async () => {
    const release = app.matters.hold("matter_party_list");
    await open();
    expect(checkbox("Copier les parties")).toBeChecked();
    await act(async () => release());
    expect(await within(dialog()).findByRole("checkbox", { name: "Copier les parties (3)" })).toBeChecked();
  });

  it("are counted in the singular", async () => {
    source({}, 1);
    await open();
    expect(await within(dialog()).findByRole("checkbox", { name: "Copier la partie (1)" })).toBeChecked();
  });

  it("are left behind once unticked, and the note of another client goes", async () => {
    const { user } = await open();
    await changeClient(user);
    const note = "Vous changez de client : les parties restent les mêmes.";
    expect(checkbox()).toHaveAccessibleDescription(`Avec les informations de procédure et les notes. ${note}`);
    await user.click(checkbox());
    expect(within(dialog()).queryByText(note)).not.toBeInTheDocument();
    await user.click(button("Dupliquer"));
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()[0]?.input).toMatchObject({ client_id: "k-b", copy_parties: false });
  });

  it("are locked while submitting, without losing the focus", async () => {
    const { user } = await open();
    await within(dialog()).findByRole("checkbox", { name: "Copier les parties (3)" });
    const release = app.matters.hold("matter_duplicate");
    checkbox().focus();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await waitFor(() => expect(checkbox()).toHaveAttribute("aria-disabled", "true"));
    await user.click(checkbox());
    expect(checkbox()).toBeChecked();
    expect(checkbox()).toHaveFocus();
    expect(button(/Duplication…/)).toBeInTheDocument();
    await user.keyboard("{Meta>}{Enter}{/Meta}");
    await act(async () => release());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(sent()).toHaveLength(1);
  });
});

describe("the duplication", () => {
  it("sends the prefill once, opens the new page at the top on its heading, and says so", async () => {
    const { user, router } = await open();
    await within(dialog()).findByText("2026-0002");
    const main = screen.getByRole("main", { hidden: true });
    main.scrollTop = 200;
    await user.keyboard("{Enter}");
    await waitFor(() => expect(router.state.location.pathname).toMatch(/^\/dossiers\/n/));
    expect(sent()).toEqual([
      {
        id: "m1",
        input: { title: "Divorce Aubry (copie)", client_id: "k-a", practice_area_id: "family", copy_parties: true },
      },
    ]);
    // Before it expires on a loaded machine.
    expect(toasts()).toContain("Dossier dupliqué");
    const heading = await screen.findByRole("heading", { level: 1, name: "Divorce Aubry (copie)" });
    await waitFor(() => expect(heading).toHaveFocus());
    expect(main.scrollTop).toBe(0);
  });

  it("gives the reference in the toast when it is not the one of the preview", async () => {
    app.matters.preview = () => preview("2026-0001");
    const { user } = await open();
    await within(dialog()).findByText("2026-0001");
    await user.click(button("Dupliquer"));
    await waitFor(() => expect(toasts()).toContain("Dossier dupliqué avec la référence 2026\u2060-\u20600002."));
  });

  it("follows the client and the area in its preview", async () => {
    const { user } = await open();
    await changeClient(user);
    await waitFor(() =>
      expect(app.matters.of("matter_reference_preview").at(-1)).toEqual({
        clientId: "k-b",
        practiceAreaId: "family",
      }),
    );
    await pickArea(user, "Droit rural");
    await waitFor(() =>
      expect(app.matters.of("matter_reference_preview").at(-1)).toEqual({ clientId: "k-b", practiceAreaId: "rural" }),
    );
  });

  it("offers « Nouveau client » when nothing matches", async () => {
    const { user } = await open();
    await user.click(button("Changer"));
    await user.type(clientSearch(), "zerbib");
    expect(await within(dialog()).findByRole("button", { name: "Nouveau client" })).toBeInTheDocument();
  });
});

describe("a missing code", () => {
  it("is said with its way out, each of them", async () => {
    app.matters.preview = () => preview(null, AREA_CODE, CLIENT_CODE);
    const { user, router } = await open();
    await waitFor(() =>
      expect(block()).toHaveTextContent(
        "Le domaine « Famille » n’a pas de code. Ajoutez-en un dans les listes de choix, ou choisissez un autre domaine.",
      ),
    );
    expect(block()).toHaveTextContent(
      "Hélène Aubry n’a pas de code court. Ajoutez-en un sur sa fiche avant de dupliquer.",
    );
    await user.click(button("Ouvrir les listes de choix"));
    expect(app.contacts.of("settings_window_open")).toEqual([{ section: "reference_lists" }]);
    await user.click(button("Ouvrir sa fiche"));
    // Nothing was changed: no question.
    await waitFor(() => expect(router.state.location.pathname).toBe("/clients/k-a"));
  });

  it("asks for an area when the source has none", async () => {
    source({ practice_area: null });
    app.matters.preview = () => preview(null, AREA_CODE);
    await open();
    await waitFor(() => expect(block()).toHaveTextContent("Choisissez un domaine : la référence en dépend."));
  });

  it.each([
    [AREA_CODE, /n’a pas de code\./, () => area()],
    [CLIENT_CODE, /n’a pas de code court/, () => button("Ouvrir sa fiche")],
  ])("refuses the duplication for %s on the block", async (key, text, focused) => {
    const { user } = await open();
    await within(dialog()).findByText("2026-0002");
    await retitle(user);
    app.matters.fail("matter_duplicate", { kind: "validation", key, field: "client.short_code" });
    await user.click(button("Dupliquer"));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent(text);
    await waitFor(() => expect(focused()).toHaveFocus());
    expect(title()).toHaveValue("Bornage");
    expect(within(dialog()).queryByText(/saisissez/i)).not.toBeInTheDocument();
  });
});

describe("a refusal", () => {
  async function refused(error: object) {
    const rendered = await open();
    await within(dialog()).findByText("2026-0002");
    await retitle(rendered.user);
    app.matters.fail("matter_duplicate", error);
    await rendered.user.click(button("Dupliquer"));
    return rendered;
  }

  it.each([
    ["matter.too_long", "title", "Ce texte est trop long.", () => title()],
    [
      "matter.client_archived",
      "client_id",
      "La fiche de ce client est archivée. Restaurez-la pour ouvrir un dossier.",
      () => button("Changer"),
    ],
    ["ref.inactive", "practice_area_id", "Cette valeur est désactivée. Choisissez-en une autre.", () => area()],
    ["ref.wrong_list", "practice_area_id", "Cette valeur n’est pas disponible pour ce champ.", () => area()],
  ])("puts %s on its field and keeps the input", async (key, field, message, focused) => {
    await refused({ kind: "validation", key, field });
    expect(await within(dialog()).findByText(message)).toBeInTheDocument();
    await waitFor(() => expect(focused()).toHaveFocus());
    expect(title()).toHaveValue("Bornage");
  });

  it("shows a storage failure in the banner, the focus on « Dupliquer »", async () => {
    await refused({ kind: "storage" });
    expect(await within(dialog()).findByRole("alert")).toBeInTheDocument();
    await waitFor(() => expect(button("Dupliquer")).toHaveFocus());
    expect(title()).toHaveValue("Bornage");
  });

  it("says in the banner that the source is gone", async () => {
    const rendered = await open();
    await within(dialog()).findByText("2026-0002");
    app.matters.matters.delete("m1");
    await rendered.user.click(button("Dupliquer"));
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Ce dossier a été supprimé ou n’existe pas.");
  });

  it("says on the client that it is gone", async () => {
    const rendered = await open();
    await within(dialog()).findByText("2026-0002");
    app.clients.records.delete("k-a");
    app.matters.fail("matter_duplicate", { kind: "not_found" });
    await rendered.user.click(button("Dupliquer"));
    expect(await within(dialog()).findByText("Élément introuvable.")).toBeInTheDocument();
    await waitFor(() => expect(button("Changer")).toHaveFocus());
  });

  it("says on the area that it is gone, and empties it", async () => {
    const rendered = await open();
    await within(dialog()).findByText("2026-0002");
    app.contacts.refs.practice_area = [];
    app.matters.refs.practice_area = [];
    app.matters.fail("matter_duplicate", { kind: "not_found" });
    await rendered.user.click(button("Dupliquer"));
    expect(await within(dialog()).findByText("Élément introuvable.")).toBeInTheDocument();
    await waitFor(() => expect(area()).toHaveFocus());
    expect(area()).not.toHaveTextContent("Famille");
  });

  it("keeps the banner for a not_found that names nothing", async () => {
    app.matters.refs.practice_area = [{ id: "family" } as never];
    await refused({ kind: "not_found" });
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent("Élément introuvable.");
  });
});
