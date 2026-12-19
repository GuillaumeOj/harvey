/**
 * The `@` menu's logic as pure functions (spec §3.9–3.11, ux-notes §1–4): which date entries a query offers, how the
 * groups and rows are built, and which row is active. No rendering, no logging.
 */
import { formatDate, type LocalDate } from "@/lib/format";
import { nextMonday, today, tomorrow } from "./dates";
import { normalise } from "./normalise";
import type { MentionCandidate, MentionEntity } from "./provider";

export const MAX_PER_GROUP = 8;
/** A prefix of a date keyword counts from 3 characters: `@de` must not offer a date over « Delphine ». */
export const MIN_DATE_PREFIX = 3;

const DATE_KEYWORDS = ["date", "aujourd", "demain", "lundi"] as const;

export type DateEntryId = "today" | "tomorrow" | "nextMonday" | "pick";

const KEYWORD_ENTRY: Record<(typeof DATE_KEYWORDS)[number], DateEntryId | "all"> = {
  date: "all",
  aujourd: "today",
  demain: "tomorrow",
  lundi: "nextMonday",
};

export const DATE_ENTRY_LABELS: Record<DateEntryId, string> = {
  today: "Aujourd'hui",
  tomorrow: "Demain",
  nextMonday: "Lundi prochain",
  pick: "Choisir une date…",
};

const ALL_DATE_ENTRIES: readonly DateEntryId[] = ["today", "tomorrow", "nextMonday", "pick"];

/**
 * The date entries a query offers, in menu order, « Choisir une date… » always last. An empty query offers all four;
 * a query that starts with a keyword (`aujourd'hui`, `demain`…) or is a 3+ character prefix of one offers the matching
 * entry (`date` and its prefixes: all four) plus « Choisir une date… »; any other query offers none.
 */
export function matchDateEntries(query: string): DateEntryId[] {
  const q = normalise(query).trim();
  if (q === "") return [...ALL_DATE_ENTRIES];
  for (const keyword of DATE_KEYWORDS) {
    if (q.startsWith(keyword) || (q.length >= MIN_DATE_PREFIX && keyword.startsWith(q))) {
      const entry = KEYWORD_ENTRY[keyword];
      return entry === "all" ? [...ALL_DATE_ENTRIES] : [entry, "pick"];
    }
  }
  return [];
}

/** The date a quick entry stands for, read from the system clock NOW (call it when the entry is chosen). */
export function dateOfEntry(entry: Exclude<DateEntryId, "pick">, now: Date = new Date()): LocalDate {
  if (entry === "today") return today(now);
  return entry === "tomorrow" ? tomorrow(now) : nextMonday(now);
}

// --- Model ------------------------------------------------------------------------------------------------------

export type GroupState =
  | { status: "loading" }
  | { status: "error" }
  | { status: "ready"; candidates: readonly MentionCandidate[] };

export type DateRow = { kind: "date"; key: string; entry: DateEntryId; label: string; hint?: string };
export type CandidateRow = { kind: "candidate"; key: string; candidate: MentionCandidate };
export type SelectableRow = DateRow | CandidateRow;

export type MenuGroupId = "date" | MentionEntity;
export type MenuGroup = {
  id: MenuGroupId;
  title: string;
  /** Selectable rows (a group still loading or failing has none). */
  rows: SelectableRow[];
  status: "ready" | "loading" | "error";
};

export type MenuModel = {
  groups: MenuGroup[];
  /** The `@`-alone hint row, shown only when something can be searched. */
  hint: boolean;
  /** « Aucun résultat »: a query nothing answers and nothing is pending or failed. */
  empty: boolean;
  /** The footer with the archived toggle: only when at least one source exists. */
  footer: boolean;
  /** Every selectable row, in display order: what the arrows walk. */
  selectable: SelectableRow[];
};

const GROUP_TITLES: Record<MentionEntity, string> = { person: "Personnes", company: "Sociétés", matter: "Dossiers" };
const ENTITY_ORDER: readonly MentionEntity[] = ["person", "company", "matter"];

export const candidateKey = (c: Pick<MentionCandidate, "entity" | "id">) => `${c.entity}:${c.id}`;

export type MenuInput = {
  query: string;
  /** The provider's types: a type not listed is hidden. */
  types: readonly MentionEntity[];
  groups: Partial<Record<MentionEntity, GroupState>>;
  now?: Date;
};

/** Groups in order Date, Personnes, Sociétés, Dossiers; at most 8 rows each, live candidates before archived ones. */
export function buildMenu({ query, types, groups, now = new Date() }: MenuInput): MenuModel {
  const out: MenuGroup[] = [];
  const entries = matchDateEntries(query);
  if (entries.length > 0) {
    const rows = entries.map<DateRow>((entry) => {
      const row: DateRow = { kind: "date", key: `date:${entry}`, entry, label: DATE_ENTRY_LABELS[entry] };
      return entry === "pick" ? row : { ...row, hint: formatDate(dateOfEntry(entry, now)) };
    });
    out.push({ id: "date", title: "Date", rows, status: "ready" });
  }
  const searching = query.trim() !== "";
  if (searching) {
    for (const entity of ENTITY_ORDER) {
      if (!types.includes(entity)) continue;
      const state = groups[entity] ?? { status: "loading" };
      if (state.status !== "ready") {
        out.push({ id: entity, title: GROUP_TITLES[entity], rows: [], status: state.status });
        continue;
      }
      const ordered = [...state.candidates.filter((c) => !c.archived), ...state.candidates.filter((c) => c.archived)];
      const rows = ordered
        .slice(0, MAX_PER_GROUP)
        .map<CandidateRow>((candidate) => ({ kind: "candidate", key: candidateKey(candidate), candidate }));
      // A type with no hit disappears with its header.
      if (rows.length > 0) out.push({ id: entity, title: GROUP_TITLES[entity], rows, status: "ready" });
    }
  }
  return {
    groups: out,
    hint: !searching && types.length > 0,
    empty: searching && out.length === 0,
    footer: types.length > 0,
    selectable: out.flatMap((g) => g.rows),
  };
}

/** The key of the active row. First row after every query change; once the user moved, it stays while the row exists. */
export function activeKey(model: MenuModel, previous: string | null, moved: boolean): string | null {
  if (moved && previous !== null && model.selectable.some((row) => row.key === previous)) return previous;
  return model.selectable[0]?.key ?? null;
}

/** The row `delta` steps from `current` (↑ = -1, ↓ = +1), no wrap-around; the first row when nothing is active. */
export function moveActive(model: MenuModel, current: string | null, delta: -1 | 1): string | null {
  const rows = model.selectable;
  if (rows.length === 0) return null;
  const index = rows.findIndex((row) => row.key === current);
  if (index < 0) return rows[0]?.key ?? null;
  return rows[Math.min(rows.length - 1, Math.max(0, index + delta))]?.key ?? null;
}
