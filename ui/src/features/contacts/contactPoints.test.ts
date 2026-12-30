import type { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { IpcError } from "@/lib/ipc";
import { contactPoint, FakeContacts, person } from "@/test/contacts";
import { teardownTauriMocks } from "@/test/tauri";
import {
  add,
  addContactPoint,
  edit,
  editContactPoint,
  move,
  moveContactPoint,
  PointFieldError,
  pointErrorField,
  putBack,
  putBackContactPoint,
  remove,
  removeContactPoint,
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
    const next = edit(list, "m2", { kind: "email", value: "n@exemple.fr", is_primary: true });
    expect(next?.[1]).toMatchObject({ id: "m2", value: "n@exemple.fr" });
    expect(primaries(next)).toEqual(["m2", "t1"]);
    expect(edit(list, "zz", { kind: "email" })).toBeNull();
  });

  it("removes", () => {
    expect(ids(remove(list, "m2"))).toEqual(["m1", "t1"]);
    expect(remove(list, "zz")).toBeNull();
  });

  it("puts a point back at its place, without its id", () => {
    const next = putBack([other, phone], { point: mail, index: 0 });
    expect(ids(next)).toEqual([null, "m2", "t1"]);
    expect(next[0]).toMatchObject({ value: mail.value, is_primary: true });
  });

  it("puts it back as not primary when another of its kind became primary", () => {
    const next = putBack([{ ...other, is_primary: true }, phone], { point: mail, index: 9 });
    expect(ids(next)).toEqual(["m2", "t1", null]);
    expect(primaries(next)).toEqual(["m2", "t1"]);
  });

  it("moves within bounds", () => {
    expect(ids(move(list, "t1", 0))).toEqual(["t1", "m1", "m2"]);
    expect(ids(move(list, "m1", 99))).toEqual(["m2", "t1", "m1"]);
    expect(move(list, "m1", -1)).toBeNull();
    expect(move(list, "zz", 1)).toBeNull();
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
    await moveContactPoint(client, ref, "t1", 0);
    await setPrimaryContactPoint(client, ref, "m2");
    expect(primaries(stored())).toEqual(["t1", "m2"]);
    const removed = await removeContactPoint(client, ref, "m2");
    expect(removed).toMatchObject({ index: 2, point: { id: "m2", is_primary: true } });
    await putBackContactPoint(client, ref, removed as NonNullable<typeof removed>);
    expect(stored()[2]).toMatchObject({ value: other.value, is_primary: true });
    expect(server.of("person_get")).toHaveLength(0);
  });

  it("sends nothing when there is nothing to do", async () => {
    expect(await removeContactPoint(client, ref, "zz")).toBeNull();
    await moveContactPoint(client, ref, "m1", 0);
    expect(server.of("person_update")).toHaveLength(0);
  });

  it("applies the operation again to the latest list after a stale write", async () => {
    server.change("p1", { contact_points: [...list, contactPoint("m3")] });
    await removeContactPoint(client, ref, "m2");
    expect(ids(stored())).toEqual(["m1", "t1", "m3"]);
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
    const error = { kind: "validation", field: "contact_points.3.value", key: "contact_point.email_invalid" };
    server.fail("person_update", error);
    const failure = await addContactPoint(client, ref, values).catch((e: unknown) => e);
    expect(failure).toBeInstanceOf(PointFieldError);
    expect(failure).toMatchObject({ field: "value" });
    server.fail("person_update", error);
    await expect(setPrimaryContactPoint(client, ref, "m2")).rejects.not.toBeInstanceOf(PointFieldError);
  });
});
