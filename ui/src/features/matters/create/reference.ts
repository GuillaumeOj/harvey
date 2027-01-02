/** The reference of « Nouveau dossier » (spec #73 decisions 12 and 13, matters-ux.md §3), without React. */
import type { NumberingIssue, NumberingPreview_Serialize } from "@/bindings";
import { appErrorOf } from "@/lib/errors";

/** What the user made of it. `text: null`: the field is open and not edited yet, it follows the preview. */
export type ReferenceDraft = { mode: "automatic" } | { mode: "manual"; text: string | null };

/** What the automatic reference lacks. */
export type Missing =
  | { kind: "area_required" }
  | { kind: "area_without_code"; label: string }
  | { kind: "client_without_code"; clientId: string; name: string };

export type Automatic =
  | { kind: "waiting_client" }
  | { kind: "loading" }
  /** `refreshing`: the reference of the previous choice, until that of this one comes. */
  | { kind: "preview"; reference: string; refreshing: boolean }
  /** The area first. `refused`: the server has just refused the creation for it. */
  | { kind: "missing"; missing: Missing[]; refused: boolean }
  | { kind: "failed" };

export type ReferenceState = {
  automatic: Automatic;
  /** The text field; `null` for the read-only line. */
  field: { text: string; edited: boolean } | null;
  /** Whether the hint is about what was typed or about the automatic reference. */
  hint: "automatic" | "manual";
};

/** A creation refused for its automatic reference: what it was about, and when (`Date.now()`). */
export type Refusal = { clientId: string; areaId: string | null; key: string; at: number };

export type ReferenceInput = {
  client: { id: string; name: string } | null;
  area: { id: string; label: string } | null;
  /** The `useReferencePreview` of these two. */
  preview: {
    data: NumberingPreview_Serialize | undefined;
    dataUpdatedAt: number;
    isError: boolean;
    isPlaceholderData: boolean;
  };
  draft: ReferenceDraft;
  refusal: Refusal | null;
};

const AREA_CODE = "numbering.area_code_missing";
const CLIENT_CODE = "numbering.client_short_code_missing";

/** The refusal of a creation with these choices, `null` for an error about anything else. */
export function refusalOf(error: unknown, clientId: string, areaId: string | null): Refusal | null {
  const appError = appErrorOf(error);
  if (appError?.kind !== "validation" || (appError.key !== AREA_CODE && appError.key !== CLIENT_CODE)) return null;
  return { clientId, areaId, key: appError.key, at: Date.now() };
}

function automatic({ client, area, preview, refusal }: ReferenceInput): Automatic {
  if (!client) return { kind: "waiting_client" };
  const refused = refusal !== null && refusal.clientId === client.id && refusal.areaId === (area?.id ?? null);

  const missing = (issues: readonly Pick<NumberingIssue, "key">[]): Automatic => {
    const keys = issues.map(({ key }) => key);
    // Another error is nothing that the user can fill in.
    if (!keys.every((key) => key === AREA_CODE || key === CLIENT_CODE)) return { kind: "failed" };
    const found: Missing[] = [];
    if (keys.includes(AREA_CODE)) {
      found.push(area ? { kind: "area_without_code", label: area.label } : { kind: "area_required" });
    }
    if (keys.includes(CLIENT_CODE)) {
      found.push({ kind: "client_without_code", clientId: client.id, name: client.name });
    }
    return { kind: "missing", missing: found, refused };
  };

  const { data, isPlaceholderData } = preview;
  // What the previous choice got or lacked says nothing of this one, but its reference stays shown meanwhile.
  const current = isPlaceholderData ? undefined : data;
  // The server knew better than a preview from before its refusal; a newer one knows what was filled in since.
  if (refused && (!current || preview.dataUpdatedAt <= refusal.at)) {
    // A refusal names the first lack only; a preview of this choice that already had it names them all.
    const known = current?.errors ?? [];
    return missing(known.some(({ key }) => key === refusal.key) ? known : [refusal]);
  }
  if (preview.isError) return { kind: "failed" };
  if (data && data.reference !== null) {
    return { kind: "preview", reference: data.reference, refreshing: isPlaceholderData };
  }
  if (!current) return { kind: "loading" };
  return current.errors.length > 0 ? missing(current.errors) : { kind: "failed" };
}

/** What the reference block shows. */
export function referenceState(input: ReferenceInput): ReferenceState {
  const { draft } = input;
  const state = automatic(input);
  const followed = state.kind === "preview" ? state.reference : "";
  return {
    automatic: state,
    field: draft.mode === "manual" ? { text: draft.text ?? followed, edited: draft.text !== null } : null,
    hint: sentReference(draft) === undefined ? "automatic" : "manual",
  };
}

/** The reference to send: only one that was typed. Without it the server allocates. */
export function sentReference(draft: ReferenceDraft): string | undefined {
  return (draft.mode === "manual" && draft.text?.trim()) || undefined;
}

/** The reference that the server allocated, when it is not the one the preview announced. */
export function otherReference(draft: ReferenceDraft, state: Automatic, created: string): string | null {
  if (sentReference(draft) !== undefined || state.kind !== "preview") return null;
  return state.reference === created ? null : created;
}
