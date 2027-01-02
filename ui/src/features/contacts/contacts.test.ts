import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushAll, registerFlushable, resetRegistry } from "@/components/editor/autosave/registry";
import { company, FakeContacts, person } from "@/test/contacts";
import { teardownTauriMocks } from "@/test/tauri";
import { resetListViewState, useListViewState } from "./listViewState";
import { personMentionSource } from "./mentions";
import { richTextAdapter } from "./richText";

let server: FakeContacts;

beforeEach(() => {
  server = new FakeContacts();
  server.persons.set("p1", person({ profession: "Architecte" }));
  server.persons.set("p2", person({ id: "p2", first_name: null, last_name: "Martinet", archived_at: "2026-01-01" }));
  server.companies.set("c1", company({ name: "Martin SARL" }));
  server.companies.set("c2", company({ id: "c2", name: "Martin & fils", legal_form: null, archived_at: "2026-01-01" }));
});

afterEach(async () => {
  resetListViewState();
  resetRegistry();
  await teardownTauriMocks();
});

describe("mention sources", () => {
  it("are registered by the feature: live records only, unless archived ones are asked", async () => {
    vi.resetModules();
    const { defaultMentionProvider: provider } = await import("@/components/editor/mentions/provider");
    await import(".");
    expect(provider.types).toEqual(["person", "company"]);

    const options = { limit: 5, signal: new AbortController().signal };
    expect(await provider.search("martin", ["person", "company"], { ...options, includeArchived: false })).toEqual([
      { entity: "person", id: "p1", label: "Camille Martin", subtitle: "Architecte", archived: false },
      { entity: "company", id: "c1", label: "Martin SARL", subtitle: "SARL", archived: false },
    ]);
    const all = await provider.search("martin", ["person", "company"], { ...options, includeArchived: true });
    expect(all.map((c) => [c.id, c.archived])).toEqual([
      ["p1", false],
      ["p2", true],
      ["c1", false],
      ["c2", true],
    ]);
    expect(all[1]).toEqual({ entity: "person", id: "p2", label: "Martinet", archived: true });
  });

  it("does not ask for archived records past the limit or once aborted", async () => {
    await personMentionSource.search("martin", {
      includeArchived: true,
      limit: 1,
      signal: new AbortController().signal,
    });
    const aborted = new AbortController();
    aborted.abort();
    await personMentionSource.search("martin", { includeArchived: true, limit: 5, signal: aborted.signal });
    expect(server.of("person_list")).toHaveLength(2);
  });
});

it("keeps the view state of each list in memory", () => {
  const first = renderHook(() => useListViewState("contacts.persons"));
  act(() => first.result.current[1]({ search: "mar" }));
  act(() => first.result.current[1]({ showArchived: true }));
  first.unmount();
  const again = renderHook(() => useListViewState("contacts.persons"));
  expect(again.result.current[0]).toEqual({ search: "mar", filters: {}, showArchived: true });
  const companies = renderHook(() => useListViewState("contacts.companies"));
  expect(companies.result.current[0]).toEqual({ search: "", filters: {}, showArchived: false });
});

it("reads the latest notes for a session", async () => {
  const client = server.client();
  const adapter = richTextAdapter(client, { entity: "company", id: "c1" });
  expect(adapter.recordKey).toBe("company:c1");
  expect(await adapter.fetchLatest()).toEqual({ document: null, updatedAt: company().updated_at });
});

it("flushes what registers itself, until it leaves", async () => {
  const flush = vi.fn(async () => {});
  const leave = registerFlushable({ flush, setHeld: vi.fn(), discard: vi.fn() });
  await flushAll();
  leave();
  await flushAll();
  expect(flush).toHaveBeenCalledTimes(1);
});
