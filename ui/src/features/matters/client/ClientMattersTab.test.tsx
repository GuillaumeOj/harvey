import { act, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { events } from "@/bindings";
import { namedRecord } from "@/test/clients";
import { press, renderContactsApp } from "@/test/contactsApp";
import { matter, refTag } from "@/test/matters";
import { FakeMattersApp, setUpMattersApp } from "@/test/mattersApp";
import { registerClientMattersTab } from "./register";

let app: FakeMattersApp;
let tearDown: () => Promise<void>;
let unregister: () => void;

beforeEach(() => {
  app = new FakeMattersApp();
  tearDown = setUpMattersApp();
  unregister = registerClientMattersTab();
  app.clients.add(namedRecord("k1", "Camille Martin", { stage: "client" }));
});

afterEach(async () => {
  unregister();
  await tearDown();
  vi.restoreAllMocks();
});

function addMatters() {
  app.matters.add(
    matter({ id: "old", reference: "2025-0044", title: "Pension", opened_date: "2025-04-02" }),
    matter({ id: "new", reference: "2027-0012", title: "Divorce", opened_date: "2027-01-04" }),
    matter({
      id: "done",
      reference: "2025-0031",
      title: "Succession",
      opened_date: "2025-03-12",
      status: { ...refTag("closed", "closed"), label: "Clos" },
    }),
    matter({
      id: "gone",
      reference: "2025-0052",
      title: "Voisinage",
      opened_date: "2025-05-06",
      archived_at: "2026-02-01T09:00:00.000Z",
    }),
    matter({
      id: "else",
      reference: "2027-0099",
      title: "Autre client",
      client: { id: "k2", stage: "client", kind: "person", display_name: "Paul", archived_at: null },
    }),
  );
}

const show = (options?: { settled: boolean }) => renderContactsApp("/clients/k1/dossiers", options);
const group = (name: string) => within(screen.getByRole("list", { name }));
const references = (name: string) =>
  group(name)
    .getAllByRole("link")
    .map((link) => link.getAttribute("aria-label")?.split(",")[0]);
const headings = () => screen.queryAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
const archivedSwitch = () => screen.getByRole("switch", { name: "Afficher les archivés" });
const header = () => within(screen.getByRole("heading", { level: 1 }).closest("header") as HTMLElement);
const modal = () => screen.findByRole("dialog", { name: "Nouveau dossier" });

describe("the « Dossiers » tab", () => {
  it("lists the open matters then the closed ones, the latest opened first", async () => {
    addMatters();
    const { router, user } = await show();
    await screen.findByRole("list", { name: "Ouverts" });
    expect(headings()).toEqual(["Ouverts", "Clos"]);
    expect(references("Ouverts")).toEqual(["2027-0012", "2025-0044"]);
    expect(references("Clos")).toEqual(["2025-0031"]);
    const row = group("Ouverts").getAllByRole("link")[0] as HTMLElement;
    expect(row).toHaveAccessibleName("2027-0012, Divorce, open, ouvert le 04/01/2027");
    const main = screen.getByRole("main");
    expect((await act(() => axe.run(main, { rules: { "color-contrast": { enabled: false } } }))).violations).toEqual(
      [],
    );
    await user.click(row);
    await waitFor(() => expect(router.state.location.pathname).toBe("/dossiers/new"));
  });

  it("shows the archived ones on demand, and is off again at the next visit", async () => {
    addMatters();
    const { user } = await show();
    await screen.findByRole("list", { name: "Ouverts" });
    expect(archivedSwitch()).not.toBeChecked();
    await user.click(archivedSwitch());
    expect(references("Ouverts")).toEqual(["2027-0012", "2025-0052", "2025-0044"]);
    expect(group("Ouverts").getByRole("link", { name: /^2025-0052, Voisinage, Archivé, / })).toBeInTheDocument();
    await user.click(screen.getByRole("tab", { name: "Aperçu" }));
    await user.click(screen.getByRole("tab", { name: "Dossiers" }));
    await screen.findByRole("list", { name: "Ouverts" });
    expect(archivedSwitch()).not.toBeChecked();
  });

  it("has no switch without an archived matter, and no heading for an empty group", async () => {
    app.matters.add(matter());
    await show();
    await screen.findByRole("list", { name: "Ouverts" });
    expect(screen.queryByRole("switch")).not.toBeInTheDocument();
    expect(headings()).toEqual(["Ouverts"]);
  });

  it("says when only archived matters exist, and shows them", async () => {
    app.matters.add(matter({ archived_at: "2026-02-01T09:00:00.000Z" }));
    const { user } = await show();
    await screen.findByText("Aucun élément actif");
    await user.click(screen.getByRole("button", { name: "Afficher les archivés" }));
    expect(references("Ouverts")).toEqual(["2026-0001"]);
    expect(archivedSwitch()).toHaveFocus();
  });

  it("is empty with its own « Nouveau dossier », which chooses the client", async () => {
    const { user } = await show();
    await screen.findByText("Aucun dossier pour ce client.");
    const [, own] = screen.getAllByRole("button", { name: "Nouveau dossier" });
    await user.click(own as HTMLElement);
    expect(within(await modal()).getByText("Camille Martin")).toBeInTheDocument();
  });

  it("opens the modal with this client from the header and with ⌘N", async () => {
    addMatters();
    const { user } = await show();
    await screen.findByRole("list", { name: "Ouverts" });
    await user.click(header().getByRole("button", { name: "Nouveau dossier" }));
    expect(within(await modal()).getByText("Camille Martin")).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    press("n");
    expect(within(await modal()).getByText("Camille Martin")).toBeInTheDocument();
  });

  it("opens « Nouveau client » with ⌘N on the other tabs", async () => {
    await renderContactsApp("/clients/k1");
    await screen.findByRole("heading", { level: 1, name: "Camille Martin" });
    press("n");
    expect(await screen.findByRole("dialog", { name: "Nouveau client" })).toBeInTheDocument();
  });

  it.each([
    ["client", "Ce client est archivé. Restaurez sa fiche pour ouvrir un dossier."],
    ["prospect", "Ce prospect est archivé. Restaurez sa fiche pour ouvrir un dossier."],
  ] as const)("opens no matter for an archived %s, and says why", async (stage, reason) => {
    app.clients.change("k1", { stage, archived_at: "2026-03-12T10:00:00.000Z" });
    await show();
    await screen.findByText("Aucun dossier pour ce client.");
    const buttons = screen.getAllByRole("button", { name: "Nouveau dossier" });
    expect(buttons).toHaveLength(2);
    for (const button of buttons) {
      expect(button).toHaveAttribute("aria-disabled", "true");
      expect(button).toHaveAccessibleDescription(reason);
      act(() => button.focus());
      expect(button).toHaveFocus();
    }
    press("n");
    await waitFor(() => expect(screen.getAllByRole("status").some((s) => s.textContent === reason)).toBe(true));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("says that the list cannot be read, and retries", async () => {
    addMatters();
    app.matters.fail("matter_list");
    const { user } = await show({ settled: true });
    expect(await screen.findByText("Impossible de charger la liste")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    expect(await screen.findByRole("list", { name: "Ouverts" })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole("group", { name: "Dossiers" })).toHaveFocus());
  });

  it("does not lose the focus when a retry fails again", async () => {
    app.matters.fail("matter_list");
    const { user } = await show({ settled: true });
    await screen.findByText("Impossible de charger la liste");
    app.matters.fail("matter_list");
    await user.click(screen.getByRole("button", { name: "Réessayer" }));
    await waitFor(() => expect(app.matters.of("matter_list")).toHaveLength(2));
    await waitFor(() => expect(screen.getByRole("button", { name: "Réessayer" })).toHaveFocus());
  });

  it("follows a matter changed elsewhere", async () => {
    app.matters.add(matter());
    await show();
    await screen.findByRole("list", { name: "Ouverts" });
    app.matters.change("m1", { title: "Nouveau titre" });
    await act(() => events.entityChanged.emit({ entity: "matter", ids: ["m1"], source: "mcp" }));
    expect(await screen.findByText("Nouveau titre")).toBeInTheDocument();
  });
});
