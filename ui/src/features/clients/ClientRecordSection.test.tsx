// « Fiche client » on the pages of a person and a company, in the whole app.
import { act, screen, waitFor, within } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { ClientLink_Serialize } from "@/bindings";
import { events } from "@/lib/ipc";
import { tag } from "@/test/clients";
import { FakeApp, setUpClientsApp } from "@/test/clientsApp";
import { company, person } from "@/test/contacts";
import { renderContactsApp } from "@/test/contactsApp";

let app: FakeApp;
let tearDown: () => Promise<void>;

// The record pages load the editor on demand.
beforeAll(() => import("../contacts/detail/NotesSection"), 30_000);

beforeEach(() => {
  app = new FakeApp();
  app.contacts.settings["contacts.person_identity_fields_enabled"] = false;
  app.contacts.persons.set("p1", person({ first_name: "Hélène", last_name: "Aubry" }));
  app.contacts.companies.set("c1", company({ name: "Atelier Aubry" }));
  tearDown = setUpClientsApp();
});

afterEach(async () => {
  await tearDown();
  vi.restoreAllMocks();
});

const link = (fields: Partial<ClientLink_Serialize> = {}): ClientLink_Serialize => ({
  id: "k1",
  stage: "prospect",
  status: tag("met"),
  archived_at: null,
  ...fields,
});

const section = async () =>
  (await screen.findByRole("heading", { name: "Fiche client" })).closest("section, fieldset, div") as HTMLElement;
const headings = () => screen.getAllByRole("heading", { level: 2 }).map((heading) => heading.textContent);
const changed = (entity: "client" | "person" | "company" | "ref_value") =>
  act(() => events.entityChanged.emit({ entity, ids: ["x"], source: "mcp" }));

describe.each([
  ["a person", "/personnes/p1", "p1", "Hélène Aubry", "Rôles dans les dossiers", "person"],
  ["a company", "/societes/c1", "c1", "Atelier Aubry", "Notes", "company"],
] as const)("the page of %s", (_, path, id, name, after, entity) => {
  const set = (client: ClientLink_Serialize | null) => app.contacts.change(id, { client });

  it("shows the stage, the status and the way to the record", async () => {
    set(link());
    // Settled: the second read of a page just opened would land during the audit.
    const { client } = await renderContactsApp(path, { settled: true });
    const open = await screen.findByRole("link", { name: "Ouvrir la fiche prospect" });
    expect(open).toHaveAttribute("href", "/clients/k1");
    expect(screen.getByText("Prospect", { selector: "span" })).toBeInTheDocument();
    expect(screen.getByText("met")).toBeInTheDocument();
    expect(screen.queryByText("Archivée")).toBeNull();
    expect(screen.queryByRole("button", { name: /Faire de ce contact/ })).toBeNull();
    const titles = headings();
    expect(titles.indexOf("Fiche client")).toBe(titles.indexOf(after) - 1);
    // The audit also waits for the editor, which mounts late, and for what the dialogs read, which shows nowhere.
    await screen.findByRole("textbox", { name: "Notes" }, { timeout: 10_000 });
    await waitFor(() => expect(client.isFetching()).toBe(0));
    expect((await axe.run(await section(), { rules: { "color-contrast": { enabled: false } } })).violations).toEqual(
      [],
    );
  });

  it("says that an archived client record is archived", async () => {
    set(link({ stage: "client", archived_at: "2026-01-01T00:00:00.000Z" }));
    await renderContactsApp(path);
    expect(await screen.findByRole("link", { name: "Ouvrir la fiche client" })).toBeInTheDocument();
    expect(screen.getByText("Archivée")).toBeInTheDocument();
  });

  it.each([
    ["Faire de ce contact un prospect", "Nouveau prospect"],
    ["Faire de ce contact un client", "Nouveau client"],
  ])("without a record, « %s » opens the modal with the contact chosen", async (button, title) => {
    const { user } = await renderContactsApp(path);
    expect(await screen.findByText("Aucune fiche client.")).toBeInTheDocument();
    const opener = screen.getByRole("button", { name: button });
    await user.click(opener);
    const dialog = await screen.findByRole("dialog", { name: title });
    expect(within(dialog).getByText(name)).toBeInTheDocument();
    await user.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(opener).toHaveFocus();
  });

  it("follows entity_changed of the record, of the contact and of the list of statuses", async () => {
    await renderContactsApp(path);
    await screen.findByText("Aucune fiche client.");
    set(link());
    await changed("client");
    expect(await screen.findByText("met")).toBeInTheDocument();
    set(link({ status: { ...tag("met"), label: "Rencontré" } }));
    await changed("ref_value");
    expect(await screen.findByText("Rencontré")).toBeInTheDocument();
    set(link({ stage: "client" }));
    await changed(entity);
    expect(await screen.findByRole("link", { name: "Ouvrir la fiche client" })).toBeInTheDocument();
  });
});
