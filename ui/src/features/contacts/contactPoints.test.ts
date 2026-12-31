import type { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IpcError } from "@/lib/ipc";
import { company, contactPoint, FakeContacts, person } from "@/test/contacts";
import { teardownTauriMocks } from "@/test/tauri";
import {
  add,
  addContactPoint,
  arrange,
  edit,
  editContactPoint,
  HEAD_OFFICE,
  headOfficeOf,
  move,
  moveContactPoint,
  pointErrorField,
  putBack,
  putBackContactPoint,
  remove,
  removeContactPoint,
  saveHeadOffice,
  setPrimary,
  setPrimaryContactPoint,
} from "./contactPoints";
import { ChangedElsewhere } from "./errors";

const mail = contactPoint("m1", { is_primary: true });
const other = contactPoint("m2");
const phone = contactPoint("t1", { kind: "phone", value: "0102030405", is_primary: true });
const list = [mail, other, phone];

const ids = (points: { id?: string | null }[] | null) => points?.map((p) => p.id ?? null);
const primaries = (points: { id?: string | null; is_primary?: boolean }[] | null) =>
  points?.filter((p) => p.is_primary).map((p) => p.id ?? null);

describe("operations", () => {
  it("adds at the end; a primary one takes the flag of its kind", () => {
    const next = add(list, { kind: "email", value: "n@exemple.fr", is_primary: true });
    expect(ids(next)).toEqual(["m1", "m2", "t1", null]);
    expect(primaries(next)).toEqual(["t1", null]);
    expect(primaries(add(list, { kind: "email", value: "n@exemple.fr" }))).toEqual(["m1", "t1"]);
  });

  it("edits in place", () => {
    const next = edit(list, "m2", { kind: "email", value: "n@exemple.fr", is_primary: true }, false);
    expect(next?.[1]).toMatchObject({ id: "m2", value: "n@exemple.fr" });
    expect(primaries(next)).toEqual(["m2", "t1"]);
    expect(edit(list, "zz", { kind: "email" }, false)).toBeNull();
  });

  it("removes", () => {
    expect(ids(remove(list, "m2"))).toEqual(["m1", "t1"]);
    expect(remove(list, "zz")).toBeNull();
  });

  it("puts a point back at its place, without its id", () => {
    const next = putBack([other, phone], { point: mail, index: 0, headOffice: false });
    expect(ids(next)).toEqual([null, "m2", "t1"]);
    expect(next[0]).toMatchObject({ value: mail.value, is_primary: true });
  });

  it("puts it back as not primary when another of its kind became primary", () => {
    const next = putBack([{ ...other, is_primary: true }, phone], { point: mail, index: 9, headOffice: false });
    expect(ids(next)).toEqual(["m2", "t1", null]);
    expect(primaries(next)).toEqual(["m2", "t1"]);
  });

  it("moves inside its kind, within bounds", () => {
    expect(ids(move(list, "m2", 0, false))).toEqual(["m2", "m1", "t1"]);
    expect(ids(move(list, "m1", 99, false))).toEqual(["m2", "m1", "t1"]);
    expect(move(list, "t1", 0, false)).toBeNull();
    expect(move(list, "m1", -1, false)).toBeNull();
    expect(move(list, "zz", 1, false)).toBeNull();
  });

  const address = (id: string, label: string | null = null) =>
    contactPoint(id, { kind: "address", value: null, city: "Nantes", label });
  const head = address("h1", HEAD_OFFICE);
  const second = address("h2", HEAD_OFFICE);
  const office = address("d1");

  it("sends the groups in the order of their kinds, a company's head office first among the addresses", () => {
    const mixed = [contactPoint("o1", { kind: "other" }), office, phone, head, mail, second];
    expect(ids(arrange(mixed, true))).toEqual(["m1", "t1", "h1", "d1", "h2", "o1"]);
    expect(ids(arrange(mixed, false))).toEqual(["m1", "t1", "d1", "h1", "h2", "o1"]);
  });

  it("keeps the head office out of the address group", () => {
    const addresses = [head, office, second];
    expect(headOfficeOf(addresses)).toBe(head);
    expect(move(addresses, "h1", 1, true)).toBeNull();
    expect(ids(move(addresses, "h2", 0, true))).toEqual(["h1", "h2", "d1"]);
    expect(ids(move(addresses, "h1", 1, false))).toEqual(["d1", "h1", "h2"]);
  });

  it("puts a removed head office back before a second one", () => {
    const next = putBack([second, office], { point: head, index: 2, headOffice: true });
    expect(ids(arrange(next, true))).toEqual([null, "h2", "d1"]);
  });

  it("keeps the head office through an edit that labels an address stored before it", () => {
    const addresses = [office, head];
    const labelled = { kind: "address" as const, city: "Paris", label: HEAD_OFFICE };
    expect(ids(arrange(edit(addresses, "d1", labelled, true) ?? [], true))).toEqual(["h1", "d1"]);
    // A person has no head office: the list is edited in place.
    expect(ids(edit(addresses, "d1", labelled, false))).toEqual(["d1", "h1"]);
  });

  it("hands the head office to the next labelled address when an edit takes its label off", () => {
    const next = edit([head, office, second], "h1", { kind: "address", city: "Nantes", label: null }, true);
    expect(ids(arrange(next ?? [], true))).toEqual(["h2", "h1", "d1"]);
  });

  it("sets the primary of one kind only", () => {
    expect(primaries(setPrimary(list, "m2"))).toEqual(["m2", "t1"]);
    expect(setPrimary(list, "m1")).toBeNull();
    expect(setPrimary(list, "zz")).toBeNull();
  });

  it("finds the field of the submitted point in a validation error", () => {
    const error = new IpcError({ kind: "validation", field: "contact_points.1.value", key: "x" });
    const sent = [{ kind: "email" as const, id: "m1" }, { kind: "email" as const }];
    expect(pointErrorField(error, sent, null)).toBe("value");
    expect(pointErrorField(error, sent, "m1")).toBeNull();
    expect(pointErrorField(new IpcError({ kind: "validation", field: "name", key: "x" }), sent, null)).toBeNull();
    expect(pointErrorField(new Error("x"), sent, null)).toBeNull();
  });
});

describe("writes", () => {
  let server: FakeContacts;
  let client: QueryClient;
  const ref = { entity: "person", id: "p1" } as const;
  const stored = () => server.persons.get("p1")?.contact_points ?? [];
  const values = { kind: "email" as const, value: "n@exemple.fr", is_primary: false };

  beforeEach(() => {
    server = new FakeContacts();
    server.persons.set("p1", person({ contact_points: list }));
    client = server.client();
  });

  afterEach(teardownTauriMocks);

  it("adds, moves, sets primary, removes and puts back", async () => {
    await addContactPoint(client, ref, values);
    expect(stored()).toHaveLength(4);
    await moveContactPoint(client, ref, "m2", 0);
    await setPrimaryContactPoint(client, ref, "m2");
    expect(primaries(stored())).toEqual(["m2", "t1"]);
    const removed = await removeContactPoint(client, ref, "m2");
    expect(removed).toMatchObject({ index: 0, point: { id: "m2", is_primary: true } });
    await putBackContactPoint(client, ref, removed as NonNullable<typeof removed>);
    expect(stored()[0]).toMatchObject({ value: other.value, is_primary: true });
    expect(server.of("person_get")).toHaveLength(0);
  });

  it("sends nothing when there is nothing to do", async () => {
    expect(await removeContactPoint(client, ref, "zz")).toBeNull();
    await moveContactPoint(client, ref, "m1", 0);
    await setPrimaryContactPoint(client, ref, "m1");
    expect(server.of("person_update")).toHaveLength(0);
  });

  it("applies the operation again to the latest list after a stale write", async () => {
    server.change("p1", { contact_points: [...list, contactPoint("m3")] });
    await removeContactPoint(client, ref, "m2");
    expect(ids(stored())).toEqual(["m1", "m3", "t1"]);
  });

  it("reports nothing removed when the point was removed elsewhere meanwhile", async () => {
    server.change("p1", { contact_points: [mail, phone] });
    expect(await removeContactPoint(client, ref, "m2")).toBeNull();
  });

  it("removes, then restores the point as stored when the removal ran", async () => {
    server.change("p1", { contact_points: [mail, { ...other, label: "Bureau" }, phone] });
    const removed = await removeContactPoint(client, ref, "m2");
    expect(removed?.point.label).toBe("Bureau");
  });

  it("saves the form over the point it opened, keeping a primary flag set meanwhile", async () => {
    await setPrimaryContactPoint(client, ref, "m2");
    await editContactPoint(client, ref, other, values);
    expect(stored()[1]).toMatchObject({ id: "m2", value: "n@exemple.fr", is_primary: true });
  });

  it.each([
    ["refetched before the save", true],
    ["found by a stale write", false],
  ])("refuses a form over a point changed elsewhere, %s", async (_, refetched) => {
    server.change("p1", { contact_points: [mail, { ...other, value: "autre@exemple.fr" }, phone] });
    if (refetched) client = server.client();
    await expect(editContactPoint(client, ref, other, values)).rejects.toBeInstanceOf(ChangedElsewhere);
    expect(stored()[1]?.value).toBe("autre@exemple.fr");
  });

  it("refuses a form whose point was removed", async () => {
    await removeContactPoint(client, ref, "m2");
    await expect(editContactPoint(client, ref, other, values)).rejects.toBeInstanceOf(ChangedElsewhere);
  });

  it("names the field of the submitted point in a refusal", async () => {
    const error = { kind: "validation", field: "contact_points.2.value", key: "contact_point.email_invalid" };
    server.fail("person_update", error);
    const failure = await addContactPoint(client, ref, values).catch((e: unknown) => e);
    expect(failure).toMatchObject({ error: { ...error, field: "value" } });
    server.fail("person_update", error);
    await expect(setPrimaryContactPoint(client, ref, "m2")).rejects.toMatchObject({ error });
  });
});

describe("the « Siège social » block", () => {
  let server: FakeContacts;
  let client: QueryClient;
  const values = { kind: "address" as const, city: "Lyon" };
  const stored = () => server.companies.get("c1")?.contact_points ?? [];
  const billing = contactPoint("b1", { kind: "address", value: null, city: "Paris", is_primary: true });

  beforeEach(() => {
    server = new FakeContacts();
    server.companies.set("c1", company({ contact_points: [mail] }));
    client = server.client();
  });

  afterEach(teardownTauriMocks);

  it("creates it as primary when no other address is, then saves over it", async () => {
    await saveHeadOffice(client, "c1", null, values);
    const head = headOfficeOf(stored());
    expect(head).toMatchObject({ label: HEAD_OFFICE, city: "Lyon", is_primary: true });
    await saveHeadOffice(client, "c1", head as NonNullable<typeof head>, { ...values, city: "Nantes" });
    expect(headOfficeOf(stored())).toMatchObject({ city: "Nantes", is_primary: true });
    expect(stored()).toHaveLength(2);
  });

  it("goes first among the addresses, not primary when another one is", async () => {
    server.change("c1", { contact_points: [billing] });
    client = server.client();
    await saveHeadOffice(client, "c1", null, values);
    expect(stored().map((p) => [p.city, p.is_primary])).toEqual([
      ["Lyon", false],
      ["Paris", true],
    ]);
  });

  it("is not created over one added elsewhere", async () => {
    server.change("c1", { contact_points: [{ ...billing, label: HEAD_OFFICE }] });
    await expect(saveHeadOffice(client, "c1", null, values)).rejects.toBeInstanceOf(ChangedElsewhere);
    expect(stored()).toHaveLength(1);
  });

  it("is not replaced by an address labelled so that was stored before it", async () => {
    const lyon = { ...billing, id: "b2", city: "Lyon", label: HEAD_OFFICE, is_primary: false };
    server.change("c1", { contact_points: [billing, lyon] });
    client = server.client();
    await editContactPoint(client, { entity: "company", id: "c1" }, billing, { ...billing, label: HEAD_OFFICE });
    expect(stored().map((p) => p.city)).toEqual(["Lyon", "Paris"]);
    expect(headOfficeOf(stored())?.id).toBe("b2");
  });

  it("comes back first after its removal", async () => {
    const second = { ...billing, id: "b2", label: HEAD_OFFICE, is_primary: false };
    server.change("c1", { contact_points: [{ ...billing, label: HEAD_OFFICE }, second] });
    client = server.client();
    const ref = { entity: "company", id: "c1" } as const;
    const removed = await removeContactPoint(client, ref, "b1");
    expect(removed?.headOffice).toBe(true);
    await putBackContactPoint(client, ref, removed as NonNullable<typeof removed>);
    expect(stored().map((p) => p.city)).toEqual(["Paris", "Paris"]);
    expect(stored()[1]?.id).toBe("b2");
  });
});
