import { act, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { events, type MatterRole_Serialize } from "@/bindings";
import { company, person } from "@/test/contacts";
import { renderContactsApp } from "@/test/contactsApp";
import { refTag } from "@/test/matters";
import { FakeMattersApp, setUpMattersApp } from "@/test/mattersApp";

let app: FakeMattersApp;
let tearDown: () => Promise<void>;

const line = (party_id: string, fields: Partial<MatterRole_Serialize> = {}): MatterRole_Serialize => ({
  party_id,
  matter_id: "m1",
  reference: "2027-0012",
  title: "Divorce Aubry",
  role: { ...refTag("defendant", null), label: "Défendeur" },
  archived: false,
  ...fields,
});

const ROLES = [
  line("y1"),
  line("y2", { role: { ...refTag("witness", null), label: "Témoin", active: false } }),
  line("y3", { matter_id: "m2", reference: "2025-0027", title: "Succession Castel", archived: true }),
];

beforeEach(() => {
  app = new FakeMattersApp();
  tearDown = setUpMattersApp();
});

afterEach(() => tearDown());

const names = () =>
  within(screen.getByRole("list", { name: "Rôles dans les dossiers" }))
    .getAllByRole("link")
    .map((link) => link.getAttribute("aria-label"));

describe.each([
  ["a person", "/personnes/p9", "person"],
  ["a company", "/societes/c9", "company"],
] as const)("the roles of %s", (_, path, entity) => {
  const add = (matter_roles: MatterRole_Serialize[]) => {
    if (entity === "person") app.contacts.persons.set("p9", person({ id: "p9", matter_roles }));
    else app.contacts.companies.set("c9", company({ id: "c9", matter_roles }));
  };

  it("has one line per party, in the server's order, the same matter twice included", async () => {
    add(ROLES);
    const { router, user } = await renderContactsApp(path);
    await screen.findByRole("list", { name: "Rôles dans les dossiers" });
    expect(names()).toEqual([
      "2027-0012, Divorce Aubry, Défendeur",
      "2027-0012, Divorce Aubry, Témoin, désactivé",
      "2025-0027, Succession Castel, Archivé, Défendeur",
    ]);
    await user.click(screen.getByRole("link", { name: /^2025-0027/ }));
    await waitFor(() => expect(router.state.location.pathname).toBe("/dossiers/m2"));
  });

  it("has its empty line, and follows a party added elsewhere", async () => {
    add([]);
    await renderContactsApp(path);
    expect(await screen.findByText("Aucun rôle dans un dossier.")).toBeInTheDocument();
    add([line("y1")]);
    await act(() => events.entityChanged.emit({ entity, ids: [entity === "person" ? "p9" : "c9"], source: "mcp" }));
    await waitFor(() => expect(names()).toHaveLength(1));
  });
});
