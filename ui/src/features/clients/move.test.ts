import type { QueryClient } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { clientRecord, clientRow, FakeClients, tag } from "@/test/clients";
import { teardownTauriMocks } from "@/test/tauri";
import { acquireFieldAutosave, fieldAutosaveCount, resetFieldAutosaves } from "../contacts/autosave/fieldAutosave";
import { markGone, resetGone } from "../contacts/gone";
import { type Client, detailKey, listKey, scopeId } from "../contacts/keys";
import { clientFields } from "./detail/clientFields";
import { cardOfClient, cardOfRow, type MoveTarget, moveProspect, planMove } from "./move";
import type { ClientRow } from "./queries";
import { clientRef } from "./writes";

let server: FakeClients;
let client: QueryClient;
const LIST = listKey("client", { stage: "prospect" });
const COUNT = listKey("client", { stage: "prospect", limit: 1 });
const DETAIL = detailKey(clientRef("k1"));

beforeEach(() => {
  server = new FakeClients();
  server.add(clientRecord(), clientRecord({ id: "k2" }));
  client = server.client();
  client.setQueryData(
    LIST,
    [...server.records.values()].map((r) => clientRow(r)),
  );
  client.setQueryData(COUNT, 2);
});

afterEach(async () => {
  resetGone();
  resetFieldAutosaves();
  await teardownTauriMocks();
});

const to = {
  new: { id: "new", semantic: "open" },
  met: { id: "met", semantic: "open" },
  won: { id: "won", semantic: "converted" },
  signed: { id: "signed", semantic: "converted" },
  lost: { id: "lost", semantic: "lost" },
  dropped: { id: "dropped", semantic: "lost" },
  page: { id: null, semantic: "converted" },
} satisfies Record<string, MoveTarget>;

const card = (record: Client = server.records.get("k1") as Client) => cardOfClient(record);
const listed = () => client.getQueryData<ClientRow[]>(LIST)?.find((r) => r.id === "k1");
const writes = () => server.calls.filter((c) => c.cmd === "client_update" || c.cmd === "prospect_convert");
const error = (key: string, kind = "validation") => ({ kind, key, field: "billing_siren" });

describe("planMove", () => {
  it.each<[string, string, MoveTarget | null, string | undefined, object]>([
    ["its own column", "new", to.new, undefined, { kind: "none" }],
    ["« Autres statuts »", "new", null, undefined, { kind: "none" }],
    ["its own lost column", "lost", to.lost, undefined, { kind: "none" }],
    ["open to open", "new", to.met, undefined, { kind: "update", patch: { prospect_status_id: "met" } }],
    [
      "a deactivated status to open",
      "old",
      to.new,
      undefined,
      { kind: "update", patch: { prospect_status_id: "new" } },
    ],
    ["to lost without a reason", "new", to.lost, undefined, { kind: "reason_required" }],
    ["to lost with a blank reason", "new", to.lost, "  \n ", { kind: "reason_required" }],
    [
      "to lost with a reason",
      "new",
      to.lost,
      " Trop cher ",
      { kind: "update", patch: { prospect_status_id: "lost", lost_reason: "Trop cher" } },
    ],
    ["lost to lost", "lost", to.dropped, undefined, { kind: "update", patch: { prospect_status_id: "dropped" } }],
    [
      "a reason for a card lost by now",
      "lost",
      to.lost,
      "Motif",
      { kind: "update", patch: { prospect_status_id: "lost", lost_reason: "Motif" } },
    ],
    ["lost to open", "lost", to.new, undefined, { kind: "update", patch: { prospect_status_id: "new" } }],
    ["to a converted column", "new", to.signed, undefined, { kind: "convert", statusId: "signed" }],
    ["the page's button", "new", to.page, undefined, { kind: "convert", statusId: null }],
  ])("%s", (_, from, target, reason, plan) => {
    const current = { ...card(), statusId: from, semantic: tag(from).semantic };
    expect(planMove(current, target, reason)).toEqual(plan);
  });
});

describe("cards", () => {
  it("is the same from a row and from its record", () => {
    const record = clientRecord({ archived_at: "2026-12-01T00:00:00.000Z" });
    expect(cardOfRow(clientRow(record))).toEqual(cardOfClient(record));
  });

  it("takes the status of the stage a record has", () => {
    const converted = clientRecord({ stage: "client", prospect_status: tag("won"), client_status: tag("active") });
    expect(cardOfClient(converted).statusId).toBe("active");
    expect(cardOfClient({ ...converted, client_status: null })).toMatchObject({ statusId: "", semantic: null });
  });
});

describe("moveProspect", () => {
  it.each<[MoveTarget, string]>([
    [to.new, "unchanged"],
    [to.lost, "reason_required"],
  ])("sends nothing to %o", async (target, kind) => {
    await expect(moveProspect(client, card(), target)).resolves.toEqual({ kind });
    expect(server.calls).toEqual([]);
  });

  it("leaves alone a record this window deletes", async () => {
    markGone(clientRef("k1"));
    await expect(moveProspect(client, card(), to.met)).resolves.toEqual({ kind: "unchanged" });
    expect(server.calls).toEqual([]);
  });

  it("moves to an open status and patches the lists", async () => {
    const version = card().updatedAt;
    const outcome = await moveProspect(client, card(), to.met);
    expect(outcome).toMatchObject({ kind: "moved", record: { prospect_status: { id: "met" } } });
    expect(server.of("client_update")).toEqual([
      { id: "k1", patch: { prospect_status_id: "met" }, expectedUpdatedAt: version },
    ]);
    expect(listed()).toMatchObject({ status: { id: "met" }, updated_at: server.records.get("k1")?.updated_at });
    expect(client.getQueryData(COUNT)).toBe(2);
    // The write's `entity_changed` reads the lists again: not asked for twice.
    expect(client.getQueryState(LIST)?.isInvalidated).toBe(false);
    // No page has read the record: nothing to keep up to date.
    expect(client.getQueryData(DETAIL)).toBeUndefined();
  });

  it("starts again the list reads it cut short", async () => {
    const read = vi.fn(() => new Promise<ClientRow[]>(() => {}));
    void client.fetchQuery({ queryKey: LIST, queryFn: read, staleTime: 0 }).catch(() => {});
    await moveProspect(client, card(), to.met);
    expect(client.getQueryState(LIST)?.isInvalidated).toBe(true);
  });

  it("puts the answer in the cached record", async () => {
    client.setQueryData(DETAIL, server.records.get("k1"));
    await moveProspect(client, card(), to.lost, { reason: "Trop cher" });
    expect(client.getQueryData(DETAIL)).toMatchObject({ lost_reason: "Trop cher", prospect_status: { id: "lost" } });
  });

  it("drops the older reason that its closed page could not save, and keeps the other fields", async () => {
    const save = () => Promise.reject({ kind: "storage" });
    const record = server.records.get("k1") as Client;
    const page = acquireFieldAutosave(scopeId(clientRef("k1")), record, { fields: clientFields, save });
    page.change("lost_reason", "Trop cher pour lui");
    page.change("short_code", "ABC");
    await page.flush();
    await moveProspect(client, card(), to.lost, { reason: "Parti ailleurs" });
    const stored = server.records.get("k1") as Client;
    page.setRecord(stored);
    expect(page.field("lost_reason", stored)).toMatchObject({ value: "Parti ailleurs", error: undefined });
    expect(page.field("short_code", stored).value).toBe("ABC");
    page.revert("short_code");
    expect(fieldAutosaveCount()).toBe(0);
  });

  it.each<[MoveTarget, string]>([
    [to.signed, "signed"],
    [to.page, "won"],
  ])("converts to %o", async (target, status) => {
    const version = card().updatedAt;
    const outcome = await moveProspect(client, card(), target);
    expect(outcome).toMatchObject({ kind: "converted", record: { prospect_status: { id: status } } });
    expect(server.of("prospect_convert")).toEqual([
      { id: "k1", prospectStatusId: target.id, expectedUpdatedAt: version },
    ]);
    expect(listed()).toBeUndefined();
    expect(client.getQueryData<ClientRow[]>(LIST)).toHaveLength(1);
  });

  it("says a prospect is already a client, and reads the board again", async () => {
    const shown = card();
    server.change("k1", { stage: "client" });
    await expect(moveProspect(client, shown, to.won)).resolves.toEqual({ kind: "already_converted" });
    expect(client.getQueryState(LIST)?.isInvalidated).toBe(true);
    expect(writes()).toHaveLength(1);
  });

  it.each(["client.professional_requires_siren", "client.professional_requires_vat", "client.vat_siren_mismatch"])(
    "hands %s to the billing dialog, then converts the saved record",
    async (key) => {
      server.fail("prospect_convert", error(key));
      const outcome = await moveProspect(client, card(), to.won);
      expect(outcome).toMatchObject({ kind: "billing", error: { error: { key } } });
      expect(listed()?.status.id).toBe("new");
      const saved = server.change("k1", { billing_siren: "732829320" });
      await expect(moveProspect(client, cardOfClient(saved), to.won)).resolves.toMatchObject({ kind: "converted" });
    },
  );

  it.each<[string, object, MoveTarget]>([
    ["a storage error", { kind: "storage" }, to.met],
    ["another refusal of a conversion", error("ref.inactive"), to.won],
    ["a billing key on an update", error("client.vat_siren_mismatch"), to.met],
  ])("fails on %s", async (_, refusal, target) => {
    server.fail(target.semantic === "converted" ? "prospect_convert" : "client_update", refusal);
    await expect(moveProspect(client, card(), target)).resolves.toMatchObject({ kind: "failed" });
    expect(writes()).toHaveLength(1);
    expect(listed()?.status.id).toBe("new");
  });

  it("reads the board again when the record is gone", async () => {
    const shown = card();
    server.records.delete("k1");
    client.setQueryData(DETAIL, clientRecord());
    await expect(moveProspect(client, shown, to.met)).resolves.toMatchObject({
      kind: "failed",
      error: { error: { kind: "not_found" } },
    });
    expect(client.getQueryState(LIST)?.isInvalidated).toBe(true);
    expect(client.getQueryState(DETAIL)?.isInvalidated).toBe(true);
  });

  it.each<[MoveTarget, string]>([
    [to.met, "moved"],
    [to.won, "converted"],
  ])("sends %o once more when only another field changed", async (target, kind) => {
    const shown = card();
    const elsewhere = server.change("k1", { short_code: "ABC" });
    await expect(moveProspect(client, shown, target)).resolves.toMatchObject({ kind });
    expect(writes().map((c) => c.args.expectedUpdatedAt)).toEqual([shown.updatedAt, elsewhere.updated_at]);
  });

  it.each<[string, Partial<Client>]>([
    ["the status", { prospect_status: tag("met") }],
    ["the archived state", { archived_at: "2026-12-30T12:00:00.000Z" }],
    ["a status that is gone", { prospect_status: null }],
  ])("writes nothing when %s changed elsewhere", async (_, fields) => {
    const shown = card();
    const elsewhere = server.change("k1", fields);
    await expect(moveProspect(client, shown, to.won)).resolves.toEqual({ kind: "changed", record: elsewhere });
    expect(writes()).toHaveLength(1);
    expect(server.records.get("k1")?.stage).toBe("prospect");
    expect(client.getQueryState(LIST)?.isInvalidated).toBe(true);
  });

  it.each<[string, MoveTarget, string | undefined]>([
    ["records the loss", to.lost, "Trop cher"],
    ["converts", to.won, undefined],
  ])("%s when called again with the changed record", async (_, target, reason) => {
    const shown = card();
    server.change("k1", { prospect_status: tag("lost"), lost_reason: "Autre motif" });
    const first = await moveProspect(client, shown, target, { ...(reason && { reason }) });
    if (first.kind !== "changed") throw new Error(first.kind);
    const second = await moveProspect(client, cardOfClient(first.record), target, { ...(reason && { reason }) });
    expect(second.kind).toBe(target.semantic === "converted" ? "converted" : "moved");
    if (reason) expect(server.records.get("k1")?.lost_reason).toBe(reason);
  });

  it("finds it converted when reading a stale card again", async () => {
    const shown = card();
    // The update's own check of the version comes before anything about the stage.
    server.change("k1", { stage: "client" });
    await expect(moveProspect(client, shown, to.met)).resolves.toEqual({ kind: "already_converted" });
  });

  it("gives up after a second stale answer", async () => {
    server.fail("client_update", { kind: "conflict", key: "conflict.stale" });
    server.fail("client_update", { kind: "conflict", key: "conflict.stale" });
    await expect(moveProspect(client, card(), to.met)).resolves.toMatchObject({ kind: "failed" });
    expect(writes()).toHaveLength(2);
  });

  it("fails when the stale record cannot be read", async () => {
    server.fail("client_update", { kind: "conflict", key: "conflict.stale" });
    server.fail("client_get");
    await expect(moveProspect(client, card(), to.met)).resolves.toMatchObject({ kind: "failed" });
    expect(writes()).toHaveLength(1);
  });

  it("runs the moves of one record one after the other, and those of another meanwhile", async () => {
    const release = server.hold("client_update");
    const first = moveProspect(client, card(), to.met);
    const second = moveProspect(client, card(), to.lost, { reason: "Trop cher" });
    const other = moveProspect(client, card(server.records.get("k2") as Client), to.met);
    await expect(other).resolves.toMatchObject({ kind: "moved" });
    expect(server.of("client_update")).toHaveLength(2);
    release();
    await expect(first).resolves.toMatchObject({ kind: "moved" });
    // The second was made against the card as it was: the first changed its status.
    await expect(second).resolves.toMatchObject({ kind: "changed" });
  });
});
