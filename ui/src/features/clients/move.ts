/**
 * The move of a prospect (spec #59 decisions 14 and 15), by drag, by menu or by the page's « Convertir » button. It
 * opens no dialog: its outcome says what the caller has to do, and the caller calls again with what it asked for.
 */
import type { QueryClient } from "@tanstack/react-query";
import type { ClientPatch_Deserialize, RefSemantic } from "@/bindings";
import { unwrapRecord } from "@/lib/databaseReplaced";
import { appErrorOf } from "@/lib/errors";
import { commands } from "@/lib/ipc";
import { API } from "../contacts/api";
import { revertFields } from "../contacts/autosave/fieldAutosave";
import { retryStale } from "../contacts/errors";
import { isGone } from "../contacts/gone";
import { type Client, detailKey, scopeId } from "../contacts/keys";
import { explainMissing, inRecordScope, reload, store } from "../contacts/writes";
import { CLIENT_LISTS, type ClientRow } from "./queries";
import { clientRef } from "./writes";

/** A prospect as the caller shows it: what a move is checked against. */
export type MoveCard = {
  id: string;
  statusId: string;
  semantic: RefSemantic | null;
  archived: boolean;
  /** The version shown, sent with the write. */
  updatedAt: string;
};

export const cardOfRow = (row: ClientRow): MoveCard => ({
  id: row.id,
  statusId: row.status.id,
  semantic: row.status.semantic,
  archived: row.archived_at !== null,
  updatedAt: row.updated_at,
});

/** A converted client keeps the prospect status it was converted with: the stage says which one counts. */
export const statusOf = (record: Client) =>
  record.stage === "prospect" ? record.prospect_status : record.client_status;

export function cardOfClient(record: Client): MoveCard {
  const status = statusOf(record);
  return {
    id: record.id,
    statusId: status?.id ?? "",
    semantic: status?.semantic ?? null,
    archived: record.archived_at !== null,
    updatedAt: record.updated_at,
  };
}

/** A status a prospect can be moved to. `id: null` converts to the default `converted` status. */
export type MoveTarget = { id: string; semantic: "open" | "lost" | "converted" } | { id: null; semantic: "converted" };

export type MovePlan =
  | { kind: "none" }
  | { kind: "reason_required" }
  | { kind: "update"; patch: ClientPatch_Deserialize }
  | { kind: "convert"; statusId: string | null };

/** What to send for a move; `target` is `null` where nothing can be dropped. */
export function planMove(card: MoveCard, target: MoveTarget | null, reason = ""): MovePlan {
  if (target === null) return { kind: "none" };
  const lostReason = reason.trim();
  // A reason given is recorded even if the card is lost by now: the user typed it for this prospect.
  if (target.semantic === "lost" && lostReason !== "") {
    return { kind: "update", patch: { prospect_status_id: target.id, lost_reason: lostReason } };
  }
  if (target.id === card.statusId) return { kind: "none" };
  if (target.semantic === "converted") return { kind: "convert", statusId: target.id };
  // Between two `lost` statuses the stored reason is kept.
  if (target.semantic === "lost" && card.semantic !== "lost") return { kind: "reason_required" };
  return { kind: "update", patch: { prospect_status_id: target.id } };
}

export type MoveOutcome =
  /** Nothing was sent. */
  | { kind: "unchanged" }
  /** Call again with the reason, or not at all. */
  | { kind: "reason_required" }
  | { kind: "moved"; record: Client }
  | { kind: "converted"; record: Client }
  | { kind: "already_converted" }
  /** Complete the billing profile, then call again with the card of the saved record. */
  | { kind: "billing"; error: unknown }
  /** The status or the archived state changed elsewhere: nothing was written. `record` is the stored one. */
  | { kind: "changed"; record: Client }
  | { kind: "failed"; error: unknown };

const BILLING_KEYS = new Set([
  "client.professional_requires_siren",
  "client.professional_requires_vat",
  "client.vat_siren_mismatch",
]);

/** Reads the lists again: the board no longer shows what is stored. */
const rereadLists = (client: QueryClient) => client.invalidateQueries({ queryKey: CLIENT_LISTS });

/** Puts an accepted move in the cache, so that the card does not jump back before `entity_changed`. */
async function patchCache(client: QueryClient, record: Client): Promise<void> {
  const ref = clientRef(record.id);
  const reading = client.isFetching({ queryKey: CLIENT_LISTS }) > 0;
  await client.cancelQueries({ queryKey: CLIENT_LISTS });
  const status = record.prospect_status;
  client.setQueriesData<ClientRow[] | number>({ queryKey: CLIENT_LISTS }, (rows) => {
    // The counts share the root.
    if (!Array.isArray(rows)) return rows;
    if (record.stage !== "prospect" || status === null) return rows.filter((row) => row.id !== record.id);
    return rows.map((row) => (row.id === record.id ? { ...row, status, updated_at: record.updated_at } : row));
  });
  if (client.getQueryData(detailKey(ref)) !== undefined) await store(client, ref, record);
  // Restarts the reads just cancelled; else the write's `entity_changed` reads the lists again.
  if (reading) void rereadLists(client);
}

export function moveProspect(
  client: QueryClient,
  card: MoveCard,
  target: MoveTarget | null,
  { reason }: { reason?: string } = {},
): Promise<MoveOutcome> {
  const plan = planMove(card, target, reason);
  if (plan.kind === "none") return Promise.resolve({ kind: "unchanged" });
  if (plan.kind === "reason_required") return Promise.resolve({ kind: "reason_required" });
  const ref = clientRef(card.id);

  /** `reread` is the stored record after a stale write: sent again only if what the user saw of it still holds. */
  const attempt = async ({ version, reread }: { version: string; reread?: Client }): Promise<MoveOutcome> => {
    if (reread !== undefined) {
      if (reread.stage !== "prospect") {
        await rereadLists(client);
        return { kind: "already_converted" };
      }
      const now = cardOfClient(reread);
      if (now.statusId !== card.statusId || now.archived !== card.archived) {
        await rereadLists(client);
        return { kind: "changed", record: reread };
      }
    }
    const record =
      plan.kind === "update"
        ? await API.client.update(card.id, plan.patch, version)
        : await unwrapRecord(commands.prospectConvert(card.id, plan.statusId, version));
    await patchCache(client, record);
    // The record's page may still hold an older status or reason that could not be saved: it must not hide this one.
    if (plan.kind === "update") revertFields(scopeId(ref), Object.keys(plan.patch));
    return { kind: plan.kind === "update" ? "moved" : "converted", record };
  };

  const refused = async (error: unknown): Promise<MoveOutcome> => {
    const failure = appErrorOf(error);
    if (plan.kind === "convert" && failure?.kind === "validation" && BILLING_KEYS.has(failure.key)) {
      return { kind: "billing", error };
    }
    const converted = failure?.kind === "conflict" && failure.key === "client.already_converted";
    // `inRecordScope` has already read a record found deleted again.
    if (converted) void client.invalidateQueries({ queryKey: detailKey(ref), exact: true });
    if (converted || failure?.kind === "not_found") await rereadLists(client);
    if (converted) return { kind: "already_converted" };
    // The status may be what is gone; a conversion to the default one names none.
    return {
      kind: "failed",
      error: target?.id ? await explainMissing(client, clientRef(card.id), "prospect_status_id", error) : error,
    };
  };

  return inRecordScope(client, ref, async (): Promise<MoveOutcome> => {
    if (isGone(ref)) return { kind: "unchanged" };
    const reread = async () => {
      const record = await reload(client, ref);
      return { version: record.updated_at, reread: record };
    };
    return retryStale({ version: card.updatedAt }, reread, attempt);
  }).catch(refused);
}
