import type { RefColor, RefList, RefSemantic, RefValue_Serialize as RefValue } from "@/bindings";
import { LIST_PALETTE } from "@/components/ui-kit/listPalette";
import { catalogs, type MessageKey, t } from "@/i18n";
import { appErrorOf } from "@/lib/errors";

/** What a list shows besides the common cells (spec decision 5). */
type CodeKind = "editable" | "readonly" | null;

interface ListDef {
  group: "status" | "other";
  /** `RefList::semantics()`: non-empty exactly on the five status lists. */
  semantics: readonly RefSemantic[];
  code: CodeKind;
}

/**
 * The 13 lists in `RefList` order. A `Record` so that a list added to the bindings fails to compile until it is
 * described here (spec decision 4). The semantics mirror `RefList::semantics()` in `harvey-core`.
 */
export const REF_LISTS: Record<RefList, ListDef> = {
  prospect_status: { group: "status", semantics: ["open", "converted", "lost"], code: null },
  client_status: { group: "status", semantics: ["active", "inactive", "former"], code: null },
  matter_status: { group: "status", semantics: ["open", "closed"], code: null },
  invoice_status: {
    group: "status",
    semantics: ["draft", "issued", "partially_paid", "paid", "cancelled"],
    code: null,
  },
  provision_status: { group: "status", semantics: ["requested", "partial", "received", "cancelled"], code: null },
  practice_area: { group: "other", semantics: [], code: "editable" },
  note_type: { group: "other", semantics: [], code: null },
  party_role: { group: "other", semantics: [], code: null },
  affiliation_role: { group: "other", semantics: [], code: null },
  event_type: { group: "other", semantics: [], code: null },
  prospect_source: { group: "other", semantics: [], code: null },
  activity: { group: "other", semantics: [], code: null },
  payment_method: { group: "other", semantics: [], code: "readonly" },
};

export const LIST_ORDER = Object.keys(REF_LISTS) as RefList[];

export const listName = (list: RefList): string => t(`ref.list.${list}` as MessageKey);
export const listDescription = (list: RefList): string => t(`ref.list.${list}.description` as MessageKey);
export const semanticName = (semantic: RefSemantic): string => t(`ref.semantic.${semantic}` as MessageKey);

/** The ten colours in palette order (ux §5.4): `LIST_PALETTE`'s keys, which are written in that order. */
export const PALETTE_ORDER = Object.keys(LIST_PALETTE) as RefColor[];

export const colorName = (color: RefColor): string => t(`ref.color.${color}` as MessageKey);

/** Statuses whose semantic only the app sets (FR-14, spec decision 11): they show « Statut calculé automatiquement ». */
export const COMPUTED_SEMANTICS: Readonly<Partial<Record<RefList, readonly RefSemantic[]>>> = {
  invoice_status: ["issued", "partially_paid", "paid", "cancelled"],
  provision_status: ["partial", "received", "cancelled"],
};

export const isComputed = (list: RefList, semantic: RefSemantic | null): boolean =>
  semantic !== null && (COMPUTED_SEMANTICS[list]?.includes(semantic) ?? false);

/** The add row's colour: the first palette colour no value of the list uses, else `bordeaux` (spec decision 10). */
export function firstFreeColor(values: readonly RefValue[]): RefColor {
  const used = new Set(values.map((v) => v.color));
  return PALETTE_ORDER.find((c) => !used.has(c)) ?? "bordeaux";
}

/** The add row's semantic: the one of the list's default value, else the list's first (spec decision 10). */
export function defaultSemantic(list: RefList, values: readonly RefValue[]): RefSemantic | null {
  const semantics = REF_LISTS[list].semantics;
  if (semantics.length === 0) return null;
  const fromDefault = values.find((v) => v.is_default)?.semantic;
  return fromDefault && semantics.includes(fromDefault) ? fromDefault : (semantics[0] ?? null);
}

export const LABEL_MAX = 100;
const CODE_MAX = 10;
const CODE_PATTERN = /^[A-Z0-9]{1,10}$/;

/** A typed or pasted code as the field keeps it: uppercased, `A–Z0–9` only, at most 10 characters (ux §5.1). */
export const cleanCode = (text: string): string =>
  text
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, "")
    .slice(0, CODE_MAX);

/** The client-side label check (affordance only, api-contract.md › Client-side mirrors): the catalog key, or null. */
export function labelProblem(label: string): MessageKey | null {
  const trimmed = label.trim();
  if (trimmed === "") return "validation.ref.label_required";
  if (trimmed.length > LABEL_MAX) return "validation.ref.label_too_long";
  return null;
}

/** The client-side code check: format, then unique within the loaded list (another value than `selfId`). */
export function codeProblem(code: string, values: readonly RefValue[], selfId: string | null): MessageKey | null {
  if (code === "") return null;
  if (!CODE_PATTERN.test(code)) return "validation.ref.code_invalid";
  if (values.some((v) => v.id !== selfId && v.code === code)) return "conflict.ref.code_taken";
  return null;
}

/** What leaving an inline field with `draft` does: nothing (unchanged), show a client-side problem, or save a patch. */
export type DraftCommit =
  | { kind: "unchanged" }
  | { kind: "problem"; key: MessageKey }
  | { kind: "save"; patch: { label: string } | { code: string } };

/** The commit rule of an inline label or code field (ux §7.2), shared by blur, ↩, Tab and leaving the section. */
export function draftCommit(
  field: "label" | "code",
  draft: string,
  value: RefValue,
  values: readonly RefValue[],
): DraftCommit {
  const text = field === "label" ? draft.trim() : draft;
  if (text === (field === "label" ? value.label : (value.code ?? ""))) return { kind: "unchanged" };
  const key = field === "label" ? labelProblem(text) : codeProblem(text, values, value.id);
  if (key) return { kind: "problem", key };
  return { kind: "save", patch: field === "label" ? { label: text } : { code: text } };
}

/** Why a value cannot be deleted, in the server's order (D16, ux §6.4); null when it can. Maintenance comes first. */
export function deleteReason(value: RefValue, maintenance: boolean): MessageKey | null {
  if (maintenance) return "ref.disabled.maintenance";
  if (value.semantic !== null) return "ref.delete.disabled_semantic";
  if (value.is_default) return "ref.delete.disabled_default";
  return null;
}

/** The active values of `value`'s semantic in the list, `value` included. */
const activeWithSemantic = (value: RefValue, values: readonly RefValue[]) =>
  values.filter((v) => v.active && v.semantic === value.semantic).length;

/**
 * Why a value cannot be deactivated (ux §6.4: maintenance › default › last active of its semantic); null when it can.
 * Reactivating is always allowed outside maintenance.
 */
export function deactivateReason(
  value: RefValue,
  values: readonly RefValue[],
  maintenance: boolean,
): { key: MessageKey; meaning?: string } | null {
  if (maintenance) return { key: "ref.disabled.maintenance" };
  if (!value.active) return null;
  if (value.is_default) return { key: "ref.active.disabled_default" };
  if (value.semantic !== null && activeWithSemantic(value, values) <= 1)
    return { key: "ref.active.disabled_last", meaning: semanticName(value.semantic) };
  return null;
}

/** Why the ★ of a value does nothing: maintenance, the current default, or a deactivated value. */
export function defaultReason(value: RefValue, maintenance: boolean): MessageKey | null {
  if (maintenance) return "ref.disabled.maintenance";
  if (value.is_default) return "ref.default.current";
  if (!value.active) return "ref.default.disabled_inactive";
  return null;
}

export const reasonText = (reason: { key: MessageKey; meaning?: string } | MessageKey | null): string | null => {
  if (reason === null) return null;
  return typeof reason === "string" ? t(reason) : t(reason.key, { meaning: reason.meaning ?? "" });
};

/** Where a failed write shows (api-contract.md › Errors). */
export type RefErrorTarget =
  | { place: "field"; field: "label" | "code" | "semantic"; message: string }
  | { place: "row"; message: string; inUse: boolean }
  | { place: "notice"; notice: "reorder_mismatch" | "not_found" }
  | { place: "maintenance" };

const FIELD_OF_KEY: Record<string, "label" | "code" | "semantic"> = {
  "ref.label_required": "label",
  "ref.label_too_long": "label",
  "ref.label_taken": "label",
  "ref.code_invalid": "code",
  "ref.code_taken": "code",
  "ref.semantic_required": "semantic",
  "ref.semantic_invalid": "semantic",
  "ref.semantic_not_allowed": "semantic",
};

/** The catalog message of a server key: `validation.<key>` / `conflict.<key>` when the catalog has it, else `error.<kind>`. */
export function refErrorMessage(kind: string, key: string | null): string {
  const candidate = key === null ? null : `${kind}.${key}`;
  if (candidate && Object.hasOwn(catalogs.fr, candidate)) return t(candidate as MessageKey);
  return t(`error.${kind}` as MessageKey);
}

/** Maps anything a `ref_*` command may throw to where and how it shows. */
export function refErrorTarget(err: unknown): RefErrorTarget {
  const error = appErrorOf(err) ?? { kind: "internal" as const };
  switch (error.kind) {
    case "maintenance":
      return { place: "maintenance" };
    case "not_found":
      return { place: "notice", notice: "not_found" };
    case "validation":
    case "conflict": {
      if (error.key === "ref.reorder_mismatch") return { place: "notice", notice: "reorder_mismatch" };
      const message = refErrorMessage(error.kind, error.key);
      const field = FIELD_OF_KEY[error.key];
      if (field) return { place: "field", field, message };
      return { place: "row", message, inUse: error.kind === "conflict" && error.key === "ref.in_use" };
    }
    default:
      return { place: "row", message: refErrorMessage(error.kind, null), inUse: false };
  }
}
