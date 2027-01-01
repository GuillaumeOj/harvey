import { z } from "zod";
import { type MessageKey, type Params, t } from "@/i18n";
import { keyMessage } from "@/lib/errors";
import type {
  NumberingIssue,
  NumberingPreset,
  NumberingPresetId,
  NumberingPreview_Serialize as NumberingPreview,
  NumberingPreviewInput_Serialize as NumberingPreviewInput,
  NumberingReset,
  NumberingScope,
  RefValue_Serialize as RefValue,
} from "@/lib/ipc";
import { MAX_PATTERN_CHARS, type Segment } from "./pattern";

export const RESETS = ["never", "yearly", "monthly"] as const satisfies readonly NumberingReset[];
export const SCOPES = ["global", "practice_area"] as const satisfies readonly NumberingScope[];

/** The client code of a preview, for `{CLIENT}`. */
export const SAMPLE_CLIENT_CODE = "DUPONT";

export type FormatChoice = NumberingPresetId | "custom";

/** What is saved. The rules between the three are the server's. */
export interface Scheme {
  pattern: string;
  reset: NumberingReset;
  scope: NumberingScope;
}

/** The length as the server counts it: characters of the trimmed text. */
export const patternLength = (pattern: string): number => [...pattern.trim()].length;

/** The shape only: every rule of a scheme is the server's, and shows through the preview. */
export const schemeFormSchema = z.object({
  choice: z.enum(["year", "short_year", "area_year", "custom"]),
  pattern: z.string().refine((pattern) => patternLength(pattern) <= MAX_PATTERN_CHARS, {
    error: "validation.numbering.pattern.too_long" satisfies MessageKey,
  }),
  reset: z.enum(RESETS),
  scope: z.enum(SCOPES),
});
export type SchemeForm = z.infer<typeof schemeFormSchema>;

export const sameScheme = (a: Scheme, b: Scheme): boolean =>
  a.pattern.trim() === b.pattern.trim() && a.reset === b.reset && a.scope === b.scope;

/** The form of a stored scheme: a preset when all three values match it, else « Personnalisé ». */
export function formOf({ pattern, reset, scope }: Scheme, presets: readonly NumberingPreset[]): SchemeForm {
  const scheme = { pattern, reset, scope };
  return { choice: presets.find((preset) => sameScheme(preset, scheme))?.id ?? "custom", ...scheme };
}

/** Why an option cannot be chosen with this pattern, as a message, or `undefined` when it can. */
export function resetNeeds(reset: NumberingReset, segments: readonly Segment[]): string | undefined {
  if (reset === "never") return undefined;
  const year = has(segments, "year") || has(segments, "short_year");
  const month = reset === "yearly" || has(segments, "month");
  if (year && month) return undefined;
  return t(`settings.numbering.need.${year ? "month" : month ? "year" : "month_year"}`);
}

export function scopeNeeds(scope: NumberingScope, segments: readonly Segment[]): string | undefined {
  return scope === "global" || has(segments, "area") ? undefined : t("settings.numbering.need.area");
}

export const has = (segments: readonly Segment[], kind: Segment["kind"]): boolean =>
  segments.some((segment) => segment.kind === kind);

/** The fields of the scheme. An error on any other is about the sample of the preview: it does not block the save. */
type SchemeField = keyof Scheme;
const SCHEME_FIELDS: readonly string[] = ["pattern", "reset", "scope"] satisfies SchemeField[];

export const issueMessage = ({ key }: NumberingIssue, params?: Params): string =>
  keyMessage("validation", key, params) ?? t("error.validation");

/** The messages of one field, in the server's order. */
export const fieldErrors = (preview: NumberingPreview | undefined, field: SchemeField): string[] =>
  (preview?.errors ?? []).filter((issue) => issue.field === field).map((issue) => issueMessage(issue));

const schemeIssues = ({ errors }: NumberingPreview) => errors.filter(({ field }) => SCHEME_FIELDS.includes(field));

/** Every message that blocks the save, in the server's order. */
export const schemeMessages = (preview: NumberingPreview): string[] =>
  schemeIssues(preview).map((issue) => issueMessage(issue));

export const isSchemeValid = (preview: NumberingPreview): boolean => schemeIssues(preview).length === 0;

/** How the last preview ended, with the values it was asked for. */
export type PreviewOutcome =
  | { kind: "answered"; input: NumberingPreviewInput; preview: NumberingPreview }
  | { kind: "failed" };

/** What the preview block shows, and what VoiceOver is told. */
export type PreviewView =
  | { kind: "reference"; reference: string; clientSample: boolean }
  | { kind: "invalid"; messages: string[] }
  /** The practice area of the sample gives no reference: a warning, the scheme can be saved. */
  | { kind: "area"; message: string }
  | { kind: "failed" };

export function viewOf(outcome: PreviewOutcome, areas: readonly RefValue[]): PreviewView {
  if (outcome.kind === "failed") return outcome;
  const { input, preview } = outcome;
  if (!isSchemeValid(preview)) return { kind: "invalid", messages: schemeMessages(preview) };
  if (preview.reference !== null) {
    return { kind: "reference", reference: preview.reference, clientSample: input.client_short_code !== null };
  }
  const area = areas.find(({ id }) => id === input.practice_area_id);
  return {
    kind: "area",
    message: area
      ? t("settings.numbering.preview.area_no_code", { area: area.label })
      : t("settings.numbering.preview.no_area"),
  };
}
