import { act, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { events } from "@/bindings";
import { getToasts } from "@/components/ui-kit";
import { namedRecord } from "@/test/clients";
import { renderContactsApp } from "@/test/contactsApp";
import { matter, refTag } from "@/test/matters";
import { FakeMattersApp, setUpMattersApp } from "@/test/mattersApp";

let app: FakeMattersApp;
let tearDown: () => Promise<void>;

beforeEach(() => {
  app = new FakeMattersApp();
  tearDown = setUpMattersApp();
  app.clients.add(namedRecord("k1", "Camille Martin", { stage: "client" }));
});

afterEach(() => tearDown());

/** `count` open matters of the client, beside a closed one. */
function addMatters(count: number) {
  for (let n = 1; n <= count; n++) app.matters.add(matter({ id: `m${n}`, reference: `2026-000${n}` }));
  app.matters.add(matter({ id: "done", reference: "2025-0001", status: refTag("closed", "closed") }));
}

const messages = () => getToasts().map((toast) => toast.message);
const archivedClient = () => app.clients.records.get("k1")?.archived_at ?? null;
const archivedMatters = () => [...app.matters.matters.values()].filter((m) => m.archived_at !== null).map((m) => m.id);
const sent = () => app.clients.of("client_archive").map((args) => args.archiveOpenMatters);
const dialog = (name = "Archiver ce client\u00a0?") => screen.findByRole("alertdialog", { name });
const checkbox = () => screen.getByRole("checkbox");
const confirm = async () => within(await dialog()).getByRole("button", { name: "Archiver" });
const gone = () => waitFor(() => expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument());

type User = Awaited<ReturnType<typeof renderContactsApp>>["user"];

async function show() {
  const rendered = await renderContactsApp("/clients/k1");
  await screen.findByRole("heading", { level: 1, name: "Camille Martin" });
  return rendered;
}

async function menu(user: User, item: string, name = "Actions sur le client") {
  await user.click(screen.getByRole("button", { name }));
  await user.click(await screen.findByRole("menuitem", { name: item }));
}

describe("« Archiver » on a client", () => {
  it("archives at once without an open matter", async () => {
    addMatters(0);
    const { user } = await show();
    await menu(user, "Archiver");
    await waitFor(() => expect(messages()).toEqual(["Client archivé"]));
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(sent()).toEqual([false]);
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(messages()).toEqual(["Archivage annulé"]));
    expect(app.clients.of("client_restore")).toEqual([{ id: "k1", matterIds: [] }]);
  });

  it("asks about one open matter, not ticked, and keeps it by default", async () => {
    addMatters(1);
    const { user } = await show();
    await menu(user, "Archiver");
    const box = await dialog();
    expect(box).toHaveAccessibleDescription(
      "La fiche de Camille Martin sera masquée dans les listes. Vous pourrez la restaurer.",
    );
    expect(checkbox()).toHaveAccessibleName("Archiver aussi le dossier ouvert (1)");
    expect(checkbox()).toHaveAccessibleDescription("Les dossiers clos restent visibles.");
    expect(checkbox()).not.toBeChecked();
    expect(within(box).getByRole("button", { name: "Annuler" })).toHaveFocus();
    await user.tab({ shift: true });
    expect(checkbox()).toHaveFocus();
    expect((await axe.run(box, { rules: { "color-contrast": { enabled: false } } })).violations).toEqual([]);
    await user.click(await confirm());
    await waitFor(() => expect(messages()).toEqual(["Client archivé"]));
    expect(sent()).toEqual([false]);
    expect(archivedMatters()).toEqual([]);
    await gone();
    await waitFor(() => expect(screen.getByRole("button", { name: "Actions sur le client" })).toHaveFocus());
  });

  it.each([
    [1, "Client archivé avec 1 dossier", "Archivage annulé\u00a0: le client et son dossier sont restaurés"],
    [3, "Client archivé avec 3 dossiers", "Archivage annulé\u00a0: le client et ses 3 dossiers sont restaurés"],
  ])("archives %i open matters when ticked, and « Annuler » restores them", async (count, done, undone) => {
    addMatters(count);
    const ids = Array.from({ length: count }, (_, n) => `m${n + 1}`);
    const { user } = await show();
    await menu(user, "Archiver");
    await dialog();
    await user.click(checkbox());
    await user.click(await confirm());
    await waitFor(() => expect(messages()).toEqual([done]));
    expect(sent()).toEqual([true]);
    expect(archivedMatters()).toEqual(ids);
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(messages()).toEqual([undone]));
    expect(app.clients.of("client_restore")).toEqual([{ id: "k1", matterIds: ids }]);
    expect(archivedClient()).toBeNull();
    expect(archivedMatters()).toEqual([]);
  });

  it("words the toast from what was archived, not from the count of the dialog", async () => {
    addMatters(2);
    const { user } = await show();
    await menu(user, "Archiver");
    await dialog();
    app.matters.change("m2", { status: refTag("closed", "closed") });
    await user.click(checkbox());
    await user.click(await confirm());
    await waitFor(() => expect(messages()).toEqual(["Client archivé avec 1 dossier"]));
  });

  it("words a prospect's dialog and toasts", async () => {
    app.clients.change("k1", { stage: "prospect" });
    addMatters(2);
    const { user } = await show();
    await menu(user, "Archiver", "Actions sur le prospect");
    const box = await dialog("Archiver ce prospect\u00a0?");
    await user.click(checkbox());
    await user.click(within(box).getByRole("button", { name: "Archiver" }));
    await waitFor(() => expect(messages()).toEqual(["Prospect archivé avec 2 dossiers"]));
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() =>
      expect(messages()).toEqual(["Archivage annulé\u00a0: le prospect et ses 2 dossiers sont restaurés"]),
    );
  });

  it("archives nothing when the count cannot be read", async () => {
    addMatters(1);
    app.matters.fail("matter_list");
    const { user } = await show();
    await menu(user, "Archiver");
    await waitFor(() => expect(messages()).toHaveLength(1));
    expect(getToasts()[0]?.kind).toBe("error");
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(sent()).toEqual([]);
  });

  it("shows a refusal in the dialog, which keeps the box as it was", async () => {
    addMatters(1);
    app.clients.fail("client_archive");
    const { user } = await show();
    await menu(user, "Archiver");
    await dialog();
    await user.click(checkbox());
    await user.click(await confirm());
    expect(await within(await dialog()).findByRole("alert")).toBeInTheDocument();
    expect(checkbox()).toBeChecked();
    expect(archivedClient()).toBeNull();
    expect(messages()).toEqual([]);
  });

  it("does not change the box while it archives", async () => {
    addMatters(1);
    const release = app.clients.hold("client_archive");
    const { user } = await show();
    await menu(user, "Archiver");
    await dialog();
    await user.click(await confirm());
    await waitFor(() => expect(checkbox()).toHaveAttribute("aria-disabled", "true"));
    await user.click(checkbox());
    expect(checkbox()).not.toBeChecked();
    act(release);
    await gone();
  });

  it("restores nothing when the undo is refused", async () => {
    addMatters(1);
    const { user } = await show();
    await menu(user, "Archiver");
    await dialog();
    await user.click(checkbox());
    await user.click(await confirm());
    await waitFor(() => expect(messages()).toHaveLength(1));
    app.clients.fail("client_restore");
    await user.click(screen.getByRole("button", { name: "Annuler" }));
    await waitFor(() => expect(messages()[0]).toMatch(/^L’annulation a échoué/));
    expect(archivedClient()).not.toBeNull();
    expect(archivedMatters()).toEqual(["m1"]);
  });

  it("restores the client alone from the page afterwards", async () => {
    addMatters(1);
    const { user } = await show();
    await menu(user, "Archiver");
    await dialog();
    await user.click(checkbox());
    await user.click(await confirm());
    await user.click(await screen.findByRole("button", { name: "Restaurer" }));
    await waitFor(() => expect(archivedClient()).toBeNull());
    expect(app.clients.of("client_restore")).toEqual([{ id: "k1", matterIds: [] }]);
    expect(archivedMatters()).toEqual(["m1"]);
  });

  const archivedElsewhere = async () => {
    app.clients.change("k1", { archived_at: "2027-01-12T09:30:00.000Z" });
    await act(() => events.entityChanged.emit({ entity: "client", ids: ["k1"], source: "mcp" }));
  };

  it("closes the dialog when the client is archived elsewhere", async () => {
    addMatters(1);
    const { user } = await show();
    await menu(user, "Archiver");
    await dialog();
    await archivedElsewhere();
    await gone();
    expect(sent()).toEqual([]);
  });

  it("opens no dialog for a client archived elsewhere while the matters are counted", async () => {
    addMatters(1);
    const release = app.matters.hold("matter_list");
    const { user } = await show();
    await menu(user, "Archiver");
    await archivedElsewhere();
    await screen.findByText("Archivé");
    await act(async () => release());
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();
    expect(sent()).toEqual([]);
  });
});

describe("« Archiver à la place » of a refused deletion", () => {
  async function refuse(user: User) {
    app.clients.fail("client_delete", { kind: "conflict", key: "client.has_linked_data" });
    await menu(user, "Supprimer définitivement…");
    await user.click(await screen.findByRole("button", { name: "Supprimer définitivement" }));
    return dialog("Suppression impossible");
  }

  it("asks about the open matters instead of archiving", async () => {
    addMatters(2);
    const { user } = await show();
    const refused = await refuse(user);
    await user.click(within(refused).getByRole("button", { name: "Archiver à la place" }));
    const box = await dialog();
    expect(screen.getAllByRole("alertdialog")).toHaveLength(1);
    await waitFor(() => expect(within(box).getByRole("button", { name: "Annuler" })).toHaveFocus());
    expect(sent()).toEqual([]);
    await user.click(checkbox());
    await user.click(await confirm());
    await waitFor(() => expect(messages()).toEqual(["Client archivé avec 2 dossiers"]));
  });

  it("archives at once without an open matter", async () => {
    const { user } = await show();
    const refused = await refuse(user);
    await user.click(within(refused).getByRole("button", { name: "Archiver à la place" }));
    await waitFor(() => expect(archivedClient()).not.toBeNull());
    expect(messages()).toEqual(["Client archivé"]);
    await gone();
  });

  it("archives nothing when the count cannot be read", async () => {
    app.matters.fail("matter_list");
    const { user } = await show();
    const refused = await refuse(user);
    await user.click(within(refused).getByRole("button", { name: "Archiver à la place" }));
    await gone();
    expect(getToasts().map((toast) => toast.kind)).toEqual(["error"]);
    expect(sent()).toEqual([]);
  });
});
