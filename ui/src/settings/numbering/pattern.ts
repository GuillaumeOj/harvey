import { t, tn } from "@/i18n";

/**
 * A reading of a pattern for the chips, the width stepper, the disabled options and VoiceOver. It follows the scan of
 * the engine (`crates/harvey-core/src/numbering/pattern.rs`) but reports no error: `numbering_preview` does.
 */

export type TokenKind = "year" | "short_year" | "month" | "area" | "client";

export type Segment =
  | { kind: TokenKind }
  /** `from` and `to` are its place in the text. A width out of range is still a number. */
  | { kind: "seq"; width: number; from: number; to: number }
  /** Literal text, or braces that are no token, as typed. `{{` gives `{`. */
  | { kind: "text"; text: string };

export const MAX_PATTERN_CHARS = 100;
export const MIN_WIDTH = 1;
export const MAX_WIDTH = 8;
export const DEFAULT_WIDTH = 4;

/** The tokens without a parameter, as they are typed. */
export const TOKENS: Record<TokenKind, string> = {
  year: "{YYYY}",
  short_year: "{YY}",
  month: "{MM}",
  area: "{AREA}",
  client: "{CLIENT}",
};
const KIND_OF = new Map(Object.entries(TOKENS).map(([kind, token]) => [token, kind as TokenKind]));
const SEQ = /^\{SEQ:(\d+)\}$/;

export const seqToken = (width: number): string => `{SEQ:${width}}`;
export const clampWidth = (width: number): number => Math.min(Math.max(width, MIN_WIDTH), MAX_WIDTH);

/** A `{{`, a closed `{…}`, or a `{` that meets another one or the end before its `}`. */
const BRACES = /\{\{|\{[^{}]*\}|\{[^{}]*/g;

export function readPattern(text: string): Segment[] {
  const segments: Segment[] = [];
  const push = (literal: string) => {
    const last = segments.at(-1);
    if (last?.kind === "text") last.text += literal;
    else if (literal !== "") segments.push({ kind: "text", text: literal });
  };
  let at = 0;
  for (const match of text.matchAll(BRACES)) {
    const [token] = match;
    push(text.slice(at, match.index));
    at = match.index + token.length;
    const kind = KIND_OF.get(token);
    const digits = SEQ.exec(token)?.[1];
    if (kind) segments.push({ kind });
    else if (digits) segments.push({ kind: "seq", width: Number(digits), from: match.index, to: at });
    else push(token === "{{" ? "{" : token);
  }
  push(text.slice(at));
  return segments;
}

/** The number of a pattern that holds exactly one, else `null`: nothing to widen, or no telling which. */
export function onlySeq(segments: readonly Segment[]) {
  const found = segments.filter((segment) => segment.kind === "seq");
  return found.length === 1 ? (found[0] ?? null) : null;
}

const SPOKEN_CHARACTERS: Record<string, string> = {
  "-": t("numbering.spoken.hyphen"),
  "/": t("numbering.spoken.slash"),
  ".": t("numbering.spoken.dot"),
  " ": t("numbering.spoken.space"),
};

/** « Le modèle contient : année, tiret, numéro sur 4 chiffres. », or `undefined` for an empty pattern. */
export function spokenPattern(segments: readonly Segment[]): string | undefined {
  const parts = segments.flatMap((segment) => {
    if (segment.kind === "seq") return tn("numbering.spoken.seq", segment.width);
    if (segment.kind !== "text") return t(`numbering.spoken.${segment.kind}`);
    return (segment.text.match(/[-/. ]|[^-/. ]+/g) ?? []).map((part) => SPOKEN_CHARACTERS[part] ?? part);
  });
  return parts.length > 0 ? t("numbering.spoken.pattern", { parts: parts.join(", ") }) : undefined;
}
