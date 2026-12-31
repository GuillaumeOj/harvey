import { type QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createInvalidator } from "@/lib/query/entityEvents";
import { refValueKeys } from "@/lib/reference/useRefList";
import { clientRecord, FakeClients, tag } from "@/test/clients";
import { teardownTauriMocks } from "@/test/tauri";
import { resetGone } from "../contacts/gone";
import { detailKey, listKey } from "../contacts/keys";
import { PAGE_SIZE } from "../contacts/queries";
import { type ClientListParams, useClient, useClientCount, useClientList } from "./queries";
import { clientRef, updateClient, useClientWrites, useCreateClient } from "./writes";

let server: FakeClients;
let client: QueryClient;

beforeEach(() => {
  server = new FakeClients();
  server.add(clientRecord(), clientRecord({ id: "k2", stage: "client", client_status: tag("active") }));
  client = server.client();
});

afterEach(async () => {
  resetGone();
  await teardownTauriMocks();
});

const wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={client}>{children}</QueryClientProvider>
);
const render = <T,>(hook: () => T) => renderHook(hook, { wrapper });
const DETAIL = detailKey(clientRef("k1"));

describe("reads", () => {
  it("reads one client", async () => {
    const view = render(() => useClient("k1"));
    await waitFor(() => expect(view.result.current.data?.id).toBe("k1"));
  });

  it("loads every match beyond 500", async () => {
    for (let i = 0; i < 1200; i += 1) server.add(clientRecord({ id: `m${i}` }));
    const view = render(() => useClientList({ stage: "prospect" }));
    await waitFor(() => expect(view.result.current.data).toHaveLength(1201));
    expect(server.of("client_list").map((a) => (a.filter as { offset: number }).offset)).toEqual([
      0,
      PAGE_SIZE,
      2 * PAGE_SIZE,
    ]);
  });

  it("sends the search and the filters", async () => {
    const view = render(() =>
      useClientList({ stage: "client", query: " mar ", statusIds: ["active"], areaIds: ["a1"], archived: true }),
    );
    await waitFor(() => expect(view.result.current.data).toHaveLength(1));
    expect(server.of("client_list")[0]?.filter).toEqual({
      stage: "client",
      query: "mar",
      status_ids: ["active"],
      expected_area_ids: ["a1"],
      archived: "include",
      offset: 0,
      limit: PAGE_SIZE,
    });
  });

  it("keeps the previous rows of the same stage only", async () => {
    const view = renderHook((params: ClientListParams) => useClientList(params), {
      wrapper,
      initialProps: { stage: "prospect" },
    });
    await waitFor(() => expect(view.result.current.data).toHaveLength(1));
    const search = server.hold("client_list");
    view.rerender({ stage: "prospect", query: "x" });
    expect(view.result.current.isPlaceholderData).toBe(true);
    search();
    await waitFor(() => expect(view.result.current.isPlaceholderData).toBe(false));
    const other = server.hold("client_list");
    view.rerender({ stage: "client" });
    expect(view.result.current.data).toBeUndefined();
    other();
    await waitFor(() => expect(view.result.current.data).toHaveLength(1));
  });

  it("counts a stage without its rows", async () => {
    const view = render(() => ({ live: useClientCount("prospect"), all: useClientCount("client", true) }));
    await waitFor(() => expect(view.result.current.live.data).toBe(1));
    await waitFor(() => expect(view.result.current.all.data).toBe(1));
    expect(server.of("client_list").map((a) => (a.filter as { limit: number }).limit)).toEqual([1, 1]);
  });
});

describe("writes", () => {
  it("creates, updates, archives, restores and deletes", async () => {
    const view = render(() => ({ create: useCreateClient(), writes: useClientWrites("k1") }));
    let id = "";
    await act(async () => {
      id = (await view.result.current.create({ stage: "prospect", person_id: "p9" })).id;
    });
    expect(client.getQueryData(detailKey(clientRef(id)))).toMatchObject({ stage: "prospect" });
    const version = server.records.get("k1")?.updated_at as string;
    await act(async () => void (await view.result.current.writes.update({ prospect_status_id: "met" }, version)));
    expect(client.getQueryData(DETAIL)).toMatchObject({ prospect_status: { id: "met" } });
    await act(async () => void (await view.result.current.writes.archive()));
    expect(client.getQueryData(DETAIL)).toMatchObject({ archived_at: expect.any(String) });
    await act(async () => void (await view.result.current.writes.restore()));
    expect(server.records.get("k1")?.archived_at).toBeNull();
    await act(() => view.result.current.writes.remove());
    expect(server.records.has("k1")).toBe(false);
    expect(client.getQueryData(DETAIL)).toBeUndefined();
    await expect(updateClient(client, "k1", {}, "any")).resolves.toBeNull();
    expect(server.of("client_update")).toHaveLength(1);
  });

  it("never writes a form over a change made elsewhere", async () => {
    const version = server.records.get("k1")?.updated_at as string;
    const elsewhere = server.change("k1", { short_code: "ABC" });
    await expect(updateClient(client, "k1", { short_code: "XYZ" }, version)).rejects.toMatchObject({
      error: { key: "conflict.stale" },
    });
    expect(server.of("client_update")).toHaveLength(1);
    expect(client.getQueryData(DETAIL)).toEqual(elsewhere);
  });

  it("leaves the record unread after another refusal", async () => {
    server.fail("client_update", { kind: "conflict", key: "client.short_code_taken" });
    await expect(updateClient(client, "k1", {}, "v")).rejects.toMatchObject({
      error: { key: "client.short_code_taken" },
    });
    expect(server.of("client_get")).toHaveLength(0);
  });

  it("keeps a record whose delete is refused", async () => {
    server.fail("client_delete", { kind: "conflict", key: "client.has_linked_data" });
    const view = render(() => useClientWrites("k1"));
    await expect(view.result.current.remove()).rejects.toMatchObject({ error: { key: "client.has_linked_data" } });
    expect(server.records.has("k1")).toBe(true);
  });
});

describe("entity_changed", () => {
  const invalidated = async (entity: string, key: readonly unknown[]) => {
    client.setQueryData(key, []);
    const invalidator = createInvalidator(client, 0);
    invalidator.push({ entity, ids: [], source: "app" });
    await waitFor(() => expect(client.getQueryState(key)?.isInvalidated).toBe(true));
  };

  it.each(["client", "person", "company", "contact_point", "person_company", "ref_value"])(
    "of %s reads the clients again",
    async (entity) => {
      await invalidated(entity, listKey("client", {}));
      await invalidated(entity, DETAIL);
    },
  );

  it.each<[string, readonly unknown[]]>([
    ["persons", detailKey({ entity: "person", id: "p1" })],
    ["companies", detailKey({ entity: "company", id: "c1" })],
    ["reference lists", refValueKeys.list("prospect_status")],
  ])("of client reads the %s again", async (_, key) => {
    await invalidated("client", key);
  });
});
