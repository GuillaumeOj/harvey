import type { QueryClient } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { affiliation, company, FakeContacts, person, wrapperOf } from "@/test/contacts";
import { teardownTauriMocks } from "@/test/tauri";
import { createAffiliation, deleteAffiliation, updateAffiliation, useAffiliationWrites } from "./affiliations";
import { ChangedElsewhere } from "./errors";
import { detailKey, type Person } from "./keys";

let server: FakeContacts;
let client: QueryClient;
const base = affiliation();

beforeEach(() => {
  server = new FakeContacts();
  server.persons.set("p1", person({ affiliations: [base] }));
  server.companies.set("c1", company({ affiliations: [base] }));
  client = server.client();
});

afterEach(teardownTauriMocks);

const stored = () => server.persons.get("p1")?.affiliations[0];
/** Another window changes the affiliation; `refetched` puts it in this window's cache too. */
const elsewhere = (fields: Partial<typeof base>, refetched: boolean) => {
  server.setAffiliation("a1", affiliation({ ...fields, updated_at: server.stamp() }));
  if (refetched) client = server.client();
};

describe("updateAffiliation", () => {
  it("sends the cached version and replaces both cached entries", async () => {
    await updateAffiliation(client, base, { start_date: "2026-01-01" });
    expect(server.of("affiliation_update")[0]?.expectedUpdatedAt).toBe(base.updated_at);
    for (const [entity, id] of [
      ["person", "p1"],
      ["company", "c1"],
    ] as const) {
      const record = client.getQueryData<Person>(detailKey({ entity, id }));
      expect(record?.affiliations[0]?.start_date).toBe("2026-01-01");
    }
    await updateAffiliation(client, stored() as typeof base, { start_date: "" });
    expect(stored()?.start_date).toBeNull();
  });

  it.each([true, false])("refuses to overwrite a patched field changed elsewhere (refetched: %s)", async (seen) => {
    elsewhere({ end_date: "2026-06-30" }, seen);
    await expect(updateAffiliation(client, base, { end_date: "2026-12-31" })).rejects.toBeInstanceOf(ChangedElsewhere);
    expect(stored()?.end_date).toBe("2026-06-30");
  });

  it.each([true, false])("sends over a change of another field (refetched: %s)", async (seen) => {
    elsewhere({ is_primary_contact: true }, seen);
    await updateAffiliation(client, base, { end_date: "2026-12-31", role_id: "r2" });
    expect(stored()).toMatchObject({ end_date: "2026-12-31", is_primary_contact: true, role: { id: "r2" } });
  });

  it("accepts a change that already says the same", async () => {
    elsewhere({ end_date: "2026-12-31" }, true);
    await expect(updateAffiliation(client, base, { end_date: "2026-12-31" })).resolves.toBeDefined();
  });

  it("reads the affiliation when nothing caches it, and reports one that is gone", async () => {
    client.clear();
    await updateAffiliation(client, base, { is_primary_contact: true });
    expect(stored()?.is_primary_contact).toBe(true);
    client.clear();
    server.setAffiliation("a1", null);
    await expect(updateAffiliation(client, base, {})).rejects.toMatchObject({ error: { kind: "not_found" } });
  });

  it("does not retry another refusal", async () => {
    server.fail("affiliation_update", { kind: "conflict", key: "affiliation.overlap" });
    await expect(updateAffiliation(client, base, {})).rejects.toMatchObject({ error: { key: "affiliation.overlap" } });
    expect(server.of("affiliation_update")).toHaveLength(1);
  });
});

it("creates and removes", async () => {
  const view = renderHook(() => useAffiliationWrites(), { wrapper: wrapperOf(client) });
  await view.result.current.create({ person_id: "p1", company_id: "c1", role_id: "r1" });
  await createAffiliation(client, { person_id: "p1", company_id: "c1", role_id: "r1" });
  await view.result.current.update(base, { is_primary_contact: true });
  await view.result.current.remove(stored() as typeof base);
  expect(server.persons.get("p1")?.affiliations.map((a) => a.id)).not.toContain("a1");
  expect(client.getQueryData<Person>(detailKey({ entity: "person", id: "p1" }))?.affiliations).toEqual([]);
  client.removeQueries();
  server.setAffiliation("a1", null);
  // Removed elsewhere already: no error, and the cached links go.
  client = server.client();
  client.setQueryData(detailKey({ entity: "person", id: "p1" }), person({ affiliations: [base] }));
  await expect(deleteAffiliation(client, base)).resolves.toBeUndefined();
  expect(client.getQueryData<Person>(detailKey({ entity: "person", id: "p1" }))?.affiliations).toEqual([]);
});
