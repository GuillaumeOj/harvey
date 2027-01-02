import type { QueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createInvalidator } from "@/lib/query/entityEvents";
import { company, FakeContacts, person, wrapperOf } from "@/test/contacts";
import { teardownTauriMocks } from "@/test/tauri";
import { resetGone } from "./gone";
import { detailKey } from "./keys";
import { PAGE_SIZE, useCompany, useCompanyList, usePerson, usePersonCount, usePersonList } from "./queries";
import {
  archiveRecord,
  createRecord,
  deleteRecord,
  restoreRecord,
  useCreateRecord,
  useDeleteRecord,
  useRecordWrites,
} from "./writes";

let server: FakeContacts;
let client: QueryClient;

beforeEach(() => {
  server = new FakeContacts();
  server.persons.set("p1", person());
  server.companies.set("c1", company());
  client = server.client();
});

afterEach(async () => {
  resetGone();
  await teardownTauriMocks();
});

const many = (count: number) => {
  for (let i = 0; i < count; i += 1) server.persons.set(`m${i}`, person({ id: `m${i}`, last_name: `Nom ${i}` }));
};
const render = <T,>(hook: () => T) => renderHook(hook, { wrapper: wrapperOf(client) });

describe("lists", () => {
  it("loads every match beyond 500, the other pages together", async () => {
    many(1200);
    const view = render(() => usePersonList());
    await waitFor(() => expect(view.result.current.data).toHaveLength(1201));
    expect(server.of("person_list").map((a) => a.filter)).toEqual(
      [0, PAGE_SIZE, 2 * PAGE_SIZE].map((offset) => ({ query: "", archived: "exclude", offset, limit: PAGE_SIZE })),
    );
  });

  it("fails as a whole when one page fails", async () => {
    many(1200);
    server.before("person_list", () => undefined);
    server.fail("person_list");
    const view = render(() => usePersonList());
    await waitFor(() => expect(view.result.current.isError).toBe(true));
    expect(view.result.current.data).toBeUndefined();
  });

  it("keeps the previous rows while a new search runs", async () => {
    const view = renderHook(({ query }) => usePersonList({ query, archived: true }), {
      wrapper: wrapperOf(client),
      initialProps: { query: "" },
    });
    await waitFor(() => expect(view.result.current.data).toHaveLength(1));
    const release = server.hold("person_list");
    view.rerender({ query: " zzz " });
    expect(view.result.current.data).toHaveLength(1);
    expect(view.result.current.isPlaceholderData).toBe(true);
    release();
    await waitFor(() => expect(view.result.current.data).toHaveLength(0));
    expect(server.of("person_list").at(-1)?.filter).toMatchObject({ query: "zzz", archived: "include" });
  });

  it("counts the persons without reading their rows", async () => {
    many(3);
    const view = render(() => ({ live: usePersonCount(false), all: usePersonCount(true) }));
    await waitFor(() => expect(view.result.current.live.data).toBe(4));
    await waitFor(() => expect(view.result.current.all.data).toBe(4));
    expect(server.of("person_list").map((a) => a.filter)).toContainEqual({ query: "", archived: "include", limit: 1 });
  });

  it("sends the legal forms of a company search", async () => {
    const view = render(() => useCompanyList({ legal_forms: ["SARL"] }));
    await waitFor(() => expect(view.result.current.data).toHaveLength(1));
    expect(server.of("company_list")[0]?.filter).toMatchObject({ legal_forms: ["SARL"] });
    const all = render(() => useCompanyList());
    await waitFor(() => expect(all.result.current.data).toHaveLength(1));
    expect(server.of("company_list")[1]?.filter).toMatchObject({ legal_forms: [] });
  });

  it.each([
    ["person", ["person", "company"]],
    ["company", ["company", "person"]],
    ["contact_point", ["person", "company"]],
    ["person_company", ["person", "company"]],
  ])("is read again after a %s event", async (entity, lists) => {
    const view = render(() => ({ person: usePersonList(), company: useCompanyList() }));
    await waitFor(() => expect(view.result.current.company.data).toBeDefined());
    server.calls = [];
    const invalidator = createInvalidator(client, 0);
    invalidator.push({ entity, ids: ["x"], source: "mcp" });
    await waitFor(() => expect(server.calls).toHaveLength(2));
    expect(server.calls.map((c) => c.cmd).sort()).toEqual(lists.map((l) => `${l}_list`).sort());
  });
});

describe("records", () => {
  it("reads a person and a company", async () => {
    client.clear();
    const view = render(() => ({ person: usePerson("p1"), company: useCompany("c1") }));
    await waitFor(() => expect(view.result.current.company.data?.name).toBe("Atelier Durand"));
    await waitFor(() => expect(view.result.current.person.data?.last_name).toBe("Martin"));
  });

  it("reports a record that does not exist", async () => {
    const view = render(() => usePerson("nope"));
    await waitFor(() => expect(view.result.current.error?.error.kind).toBe("not_found"));
  });

  it("creates, archives and restores", async () => {
    const view = render(() => ({ create: useCreateRecord("company"), writes: useRecordWrites("person", "p1") }));
    let id = "";
    await act(async () => {
      id = (await view.result.current.create({ name: "Nouvelle" })).id;
    });
    expect(client.getQueryData(detailKey({ entity: "company", id }))).toMatchObject({ name: "Nouvelle" });
    await act(() => view.result.current.writes.archive());
    expect(client.getQueryData(detailKey({ entity: "person", id: "p1" }))).toMatchObject({
      archived_at: expect.any(String),
    });
    await act(() => view.result.current.writes.restore());
    expect(server.persons.get("p1")?.archived_at).toBeNull();
    await act(() => createRecord(client, "person", { last_name: "Petit" }));
    await act(() => archiveRecord(client, { entity: "company", id: "c1" }));
    await act(() => restoreRecord(client, { entity: "company", id: "c1" }));
    expect(server.companies.get("c1")?.archived_at).toBeNull();
  });

  it("does not turn the shown page into « deleted » before it goes, then reads not_found on return", async () => {
    const view = render(() => ({ record: usePerson("p1"), remove: useDeleteRecord("person", "p1") }));
    const release = server.hold("person_delete");
    let removed!: Promise<void>;
    act(() => {
      removed = view.result.current.remove();
    });
    await waitFor(() => expect(server.of("person_delete")).toHaveLength(1));
    // The `entity_changed` of the delete may come before its answer.
    await act(() => client.invalidateQueries({ queryKey: ["person"] }));
    release();
    await act(() => removed);
    await act(() => client.invalidateQueries({ queryKey: ["person"] }));
    expect(server.of("person_get")).toHaveLength(0);
    expect(view.result.current.record.data?.last_name).toBe("Martin");
    expect(view.result.current.record.error).toBeNull();

    view.unmount();
    expect(client.getQueryData(detailKey({ entity: "person", id: "p1" }))).toBeUndefined();
    const again = render(() => usePerson("p1"));
    await waitFor(() => expect(again.result.current.error?.error.kind).toBe("not_found"));
  });

  it("drops the cached record of a delete with no page on it", async () => {
    await deleteRecord(client, { entity: "company", id: "c1" });
    expect(client.getQueryData(detailKey({ entity: "company", id: "c1" }))).toBeUndefined();
  });

  it("changes nothing when the delete is refused", async () => {
    const spy = vi.spyOn(client, "cancelQueries");
    server.fail("person_delete", { kind: "conflict", key: "person.has_linked_data" });
    await expect(deleteRecord(client, { entity: "person", id: "p1" })).rejects.toMatchObject({
      error: { key: "person.has_linked_data" },
    });
    expect(spy).not.toHaveBeenCalled();
    const view = render(() => usePerson("p1"));
    await act(() => client.invalidateQueries({ queryKey: ["person"] }));
    expect(server.of("person_get")).toHaveLength(1);
    expect(view.result.current.data).toBeDefined();
  });
});
