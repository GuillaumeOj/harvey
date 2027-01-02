import type { QueryClient } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createInvalidator } from "@/lib/query/entityEvents";
import { role, wrapperOf } from "@/test/contacts";
import { areaTag, FakeMatters, matter, party } from "@/test/matters";
import { teardownTauriMocks } from "@/test/tauri";
import { archiveClient, restoreClient } from "../clients/writes";
import { detailKey, listKey } from "../contacts/keys";
import { PAGE_SIZE } from "../contacts/queries";
import { deleteRecord, useDeleteRecord } from "../contacts/writes";
import { addParty, explainPartyMissing, removeParty, updateParty, usePartyWrites } from "./parties";
import {
  type MatterListParams,
  type MatterParty,
  partiesKey,
  previewKey,
  useMatter,
  useMatterCount,
  useMatterList,
  useMatterParties,
  useReferencePreview,
} from "./queries";
import { explainCreateMissing, matterRef, useCreateMatter, useMatterWrites } from "./writes";

let server: FakeMatters;
let client: QueryClient;

beforeEach(() => {
  server = new FakeMatters();
  server.add(matter(), matter({ id: "m2", reference: "2026-0002", title: "Bail", archived_at: "2026-12-02" }));
  client = server.client();
});
afterEach(teardownTauriMocks);

const render = <T,>(hook: () => T) => renderHook(hook, { wrapper: wrapperOf(client) });
const cached = (id: string) => client.getQueryData<ReturnType<typeof matter>>(detailKey(matterRef(id)));
const STALE = { error: { key: "conflict.stale" } };
const GONE = { kind: "not_found" } as const;

describe("reads", () => {
  it("loads every match beyond 500", async () => {
    for (let i = 0; i < 1200; i += 1) server.add(matter({ id: `x${i}` }));
    const view = render(() => useMatterList());
    await waitFor(() => expect(view.result.current.data).toHaveLength(1201));
    expect(server.of("matter_list").map((a) => (a.filter as { offset: number }).offset)).toEqual([
      0,
      PAGE_SIZE,
      2 * PAGE_SIZE,
    ]);
  });

  it("sends the search and every filter", async () => {
    server.change("m1", { status: { ...matter().status, id: "s" }, practice_area: areaTag("a") });
    const view = render(() =>
      useMatterList({
        query: " div ",
        clientId: "k1",
        semantics: ["open"],
        statusIds: ["s"],
        areaIds: ["a"],
        archived: true,
      }),
    );
    await waitFor(() => expect(view.result.current.data).toHaveLength(1));
    expect(server.of("matter_list")[0]?.filter).toEqual({
      query: "div",
      client_id: "k1",
      semantics: ["open"],
      status_ids: ["s"],
      practice_area_ids: ["a"],
      archived: "include",
      offset: 0,
      limit: PAGE_SIZE,
    });
  });

  it("keeps the previous rows of the same client only", async () => {
    const view = renderHook((params: MatterListParams) => useMatterList(params), {
      wrapper: wrapperOf(client),
      initialProps: { clientId: "k1" } as MatterListParams,
    });
    await waitFor(() => expect(view.result.current.data).toHaveLength(1));
    const release = server.hold("matter_list");
    view.rerender({ clientId: "k1", query: "x" });
    expect(view.result.current.isPlaceholderData).toBe(true);
    release();
    await waitFor(() => expect(view.result.current.isPlaceholderData).toBe(false));
    view.rerender({ clientId: "k2" });
    expect(view.result.current.data).toBeUndefined();
  });

  it("counts the open matters of a client without their rows", async () => {
    const view = render(() => useMatterCount({ clientId: "k1", semantics: ["open"] }));
    await waitFor(() => expect(view.result.current.data).toBe(1));
    expect(server.of("matter_list")[0]?.filter).toMatchObject({ client_id: "k1", semantics: ["open"], limit: 1 });
  });

  it("reads a matter, and says when there is none", async () => {
    client.clear();
    const view = render(() => ({ one: useMatter("m1"), none: useMatter("nope") }));
    await waitFor(() => expect(view.result.current.one.data?.title).toBe("Divorce Martin"));
    await waitFor(() => expect(view.result.current.none.error?.error.kind).toBe("not_found"));
  });
});

describe("the reference preview", () => {
  const renderPreview = (clientId: string | null) =>
    renderHook(({ id, area }) => useReferencePreview(id, area), {
      wrapper: wrapperOf(client),
      initialProps: { id: clientId, area: null as string | null },
    });

  it("is not asked for without a client", async () => {
    const view = renderPreview(null);
    await act(async () => {});
    expect(server.of("matter_reference_preview")).toHaveLength(0);
    view.rerender({ id: "k1", area: null });
    await waitFor(() => expect(view.result.current.data?.reference).toBe("2026-0002"));
  });

  it("never shows a late answer for another choice", async () => {
    server.preview = (_, area) => ({ reference: `REF-${area}`, next_value: 1, errors: [] });
    const view = renderPreview("k1");
    await waitFor(() => expect(view.result.current.data?.reference).toBe("REF-null"));
    const slow = server.hold("matter_reference_preview");
    view.rerender({ id: "k1", area: "A" });
    await waitFor(() => expect(server.of("matter_reference_preview")).toHaveLength(2));
    view.rerender({ id: "k1", area: "B" });
    await waitFor(() => expect(view.result.current.data?.reference).toBe("REF-B"));
    slow();
    await waitFor(() => expect(client.getQueryData(previewKey("k1", "A"))).toMatchObject({ reference: "REF-A" }));
    expect(view.result.current.data?.reference).toBe("REF-B");
  });
});

describe("writes", () => {
  it("creates, updates, archives and restores", async () => {
    const view = render(() => ({ create: useCreateMatter(), writes: useMatterWrites("m1") }));
    let id = "";
    await act(async () => {
      id = (await view.result.current.create({ client_id: "k1", title: "Succession" })).id;
    });
    expect(cached(id)?.title).toBe("Succession");
    const { writes } = view.result.current;
    await act(async () => void (await writes.update({ reference: "ABC" }, matter().updated_at)));
    expect(cached("m1")?.reference).toBe("ABC");
    await act(async () => void (await writes.archive()));
    expect(cached("m1")?.archived_at).not.toBeNull();
    await act(async () => void (await writes.restore()));
    expect(cached("m1")?.archived_at).toBeNull();
  });

  it("never writes a dialog over a change made elsewhere, and shows the stored values", async () => {
    const elsewhere = server.change("m1", { reference: "AUTRE" });
    const view = render(() => useMatterWrites("m1"));
    await expect(view.result.current.update({ reference: "ABC" }, matter().updated_at)).rejects.toMatchObject(STALE);
    expect(server.of("matter_update")).toHaveLength(1);
    expect(cached("m1")).toEqual(elsewhere);
  });

  it("has no delete, by type", () => {
    // Never called: only the compiler reads it.
    const never = () => {
      // @ts-expect-error A matter is never deleted.
      void deleteRecord(client, matterRef("m1"));
      // @ts-expect-error A matter is never deleted.
      useDeleteRecord("matter", "m1");
    };
    expect(never).toBeInstanceOf(Function);
  });

  describe("explains a creation that misses something", () => {
    const input = { client_id: "k1", title: "T", practice_area_id: "FAM", status_id: "open" };

    it.each([
      ["the client", { ...input, client_id: "gone" }, { field: "client_id", key: "affiliation.party_gone" }],
      ["the area", { ...input, practice_area_id: "x" }, { field: "practice_area_id", key: "reference_missing" }],
      ["the status", input, { field: "status_id", key: "reference_missing" }],
    ])("%s", async (_, sent, error) => {
      expect(await explainCreateMissing(client, sent, GONE)).toMatchObject({ error });
    });

    it("or leaves the error as it is", async () => {
      const storage = { kind: "storage" } as const;
      expect(await explainCreateMissing(client, input, storage)).toBe(storage);
      expect(await explainCreateMissing(client, { client_id: "k1", title: "T" }, GONE)).toBe(GONE);
      // The status is still there: something else is missing.
      server.refs.matter_status = [role("open", "Ouvert")];
      expect(await explainCreateMissing(client, input, GONE)).toBe(GONE);
      server.fail("client_get");
      expect(await explainCreateMissing(client, input, GONE)).toMatchObject({ error: storage });
    });
  });
});

describe("parties", () => {
  const parties = () => client.getQueryData<MatterParty[]>(partiesKey("m1"));
  const names = () => parties()?.map((p) => p.display_name);

  beforeEach(() => {
    server.parties.set("y1", party());
    server.parties.set("y2", party({ id: "y2", display_name: "Me Petit" }));
    client.setQueryData(partiesKey("m1"), [...server.parties.values()]);
  });

  it("reads them", async () => {
    client.clear();
    const view = render(() => useMatterParties("m1"));
    await waitFor(() => expect(view.result.current.data).toHaveLength(2));
  });

  it("adds, updates and removes in the cached list", async () => {
    const { result } = render(() => usePartyWrites("m1"));
    await act(async () => void (await result.current.add({ free_name: "Expert", role_id: "r" })));
    expect(names()).toEqual(["Tribunal judiciaire", "Me Petit", "Expert"]);
    await act(async () => void (await result.current.update(party(), { court: "Lyon" })));
    expect(parties()?.[0]).toMatchObject({ id: "y1", court: "Lyon" });
    await act(() => result.current.remove(party()));
    expect(names()).toEqual(["Me Petit", "Expert"]);
  });

  it("runs the writes of one matter one after the other", async () => {
    const release = server.hold("matter_party_update");
    const first = updateParty(client, party(), { court: "Lyon" });
    const second = addParty(client, "m1", { free_name: "Expert", role_id: "r" });
    await waitFor(() => expect(server.of("matter_party_update")).toHaveLength(1));
    expect(server.of("matter_party_add")).toHaveLength(0);
    release();
    await Promise.all([first, second]);
    expect(parties()?.map((p) => p.court ?? p.display_name)).toEqual(["Lyon", "Me Petit", "Expert"]);
  });

  it("never writes over a change made elsewhere, and reads the list again", async () => {
    server.changeParty("y1", { chamber: "2e" });
    await expect(updateParty(client, party(), { court: "Lyon" })).rejects.toMatchObject(STALE);
    expect(server.of("matter_party_update")).toHaveLength(1);
    expect(parties()?.[0]).toMatchObject({ chamber: "2e", court: null });
  });

  it("is content with a party already removed, not with another failure", async () => {
    server.parties.delete("y1");
    await removeParty(client, party());
    expect(names()).toEqual(["Me Petit"]);
    server.fail("matter_party_remove");
    await expect(removeParty(client, party({ id: "y2" }))).rejects.toMatchObject({ error: { kind: "storage" } });
    expect(names()).toEqual(["Me Petit"]);
  });

  it("reads again a first list that a write has overtaken", async () => {
    client.removeQueries({ queryKey: partiesKey("m1") });
    // This read never ends.
    server.hold("matter_party_list");
    const view = render(() => useMatterParties("m1"));
    await waitFor(() => expect(server.of("matter_party_list")).toHaveLength(1));
    await act(async () => void (await addParty(client, "m1", { free_name: "Expert", role_id: "r" })));
    await waitFor(() => expect(view.result.current.data).toHaveLength(3));
  });

  it("explains what a refused write misses", async () => {
    const sent = { matterId: "m1", person_id: "p1", role_id: "r" };
    const explain = (fields: object) => explainPartyMissing(client, { ...sent, ...fields }, GONE);
    expect(await explain({ partyId: "y9" })).toMatchObject({ error: { key: "party.deleted_elsewhere" } });
    expect(await explain({ partyId: "y1", person_id: "p9" })).toMatchObject({ error: { field: "person_id" } });
    expect(await explain({ person_id: null, company_id: "c9" })).toMatchObject({
      error: { field: "company_id", key: "affiliation.party_gone" },
    });
    expect(await explain({})).toMatchObject({ error: { field: "role_id", key: "reference_missing" } });
    expect(await explain({ role_id: null })).toBe(GONE);
    expect(await explain({ matterId: "gone" })).toMatchObject({ error: { kind: "not_found" } });
    server.fail("person_get");
    expect(await explain({})).toMatchObject({ error: { kind: "storage" } });
    expect(await explainPartyMissing(client, sent, STALE)).toBe(STALE);
  });
});

describe("the archive of a client", () => {
  it("with its open matters, then its undo: the cached matters follow without waiting for the events", async () => {
    const answer = await archiveClient(client, "k1", true);
    expect(server.of("client_archive")).toEqual([{ id: "k1", archiveOpenMatters: true }]);
    expect(answer.matter_ids).toEqual(["m1"]);
    expect(cached("m1")?.archived_at).toBe(answer.client.archived_at);

    await restoreClient(client, "k1", answer.matter_ids);
    expect(server.of("client_restore")).toEqual([{ id: "k1", matterIds: ["m1"] }]);
    expect(cached("m1")?.archived_at).toBeNull();
    // Archived before the client was: not touched.
    expect(cached("m2")?.archived_at).toBe("2026-12-02");
    expect(client.getQueryData(detailKey({ entity: "client", id: "k1" }))).toMatchObject({ archived_at: null });
  });

  it("reads the shown matter again, and leaves the lists to the events", async () => {
    const view = render(() => ({ one: useMatter("m1"), list: useMatterList() }));
    await waitFor(() => expect(view.result.current.list.data).toHaveLength(1));
    await act(async () => void (await archiveClient(client, "k1", true)));
    await waitFor(() => expect(view.result.current.one.data?.updated_at).toBe(server.matters.get("m1")?.updated_at));
    expect(server.of("matter_list")).toHaveLength(1);
  });

  it("alone: no matter moves nor is read again", async () => {
    const answer = await archiveClient(client, "k1", false);
    expect(answer.matter_ids).toEqual([]);
    await restoreClient(client, "k1", []);
    expect(cached("m1")).toEqual(matter());
    expect(client.getQueryState(detailKey(matterRef("m1")))?.isInvalidated).toBe(false);
  });
});

describe("entity_changed", () => {
  it.each([
    ["matter", ["detail", "list", "preview"]],
    ["matter_party", ["parties"]],
    ["person", ["detail", "list", "preview", "parties"]],
    ["company", ["detail", "list", "preview", "parties"]],
    ["client", ["detail", "list", "preview"]],
    ["ref_value", ["detail", "list", "preview", "parties"]],
    ["numbering_scheme", ["detail", "list", "preview"]],
    ["numbering_counter", ["detail", "list", "preview"]],
  ])("of %s reads %j again", async (entity, expected) => {
    const keys = {
      detail: detailKey(matterRef("m1")),
      list: listKey("matter", {}),
      preview: previewKey("k1", null),
      parties: partiesKey("m1"),
    };
    for (const key of Object.values(keys)) client.setQueryData<unknown>(key, []);
    createInvalidator(client, 0).push({ entity, ids: [], source: "app" });
    const invalidated = () =>
      Object.entries(keys).flatMap(([name, key]) => (client.getQueryState(key)?.isInvalidated ? [name] : []));
    await waitFor(() => expect(invalidated()).toEqual(expected));
  });
});
