import { mockIPC } from "@tauri-apps/api/mocks";
import {
  type AppError,
  events,
  type NumberingIssue,
  type NumberingPreset,
  type NumberingPreview_Serialize as NumberingPreview,
  type NumberingPreviewInput_Serialize as NumberingPreviewInput,
  type NumberingSetNext_Serialize as NumberingSetNext,
  type NumberingState_Serialize as NumberingState,
  type NumberingUpdate,
  type RefValue_Serialize as RefValue,
} from "@/bindings";
import { deferred } from "./autosave";
import { DEFAULT_SETTINGS, defaultAnswer } from "./defaults";
import { seedLists } from "./reference";

export const PRESETS: NumberingPreset[] = [
  { id: "year", pattern: "{YYYY}-{SEQ:4}", reset: "yearly", scope: "global", example: "2027-0042" },
  { id: "short_year", pattern: "{YY}/{SEQ:3}", reset: "yearly", scope: "global", example: "27/042" },
  {
    id: "area_year",
    pattern: "{AREA}-{YYYY}-{SEQ:3}",
    reset: "yearly",
    scope: "practice_area",
    example: "FAM-2027-001",
  },
];

/** `practice_area` of `seedLists`: « Droit de la famille » (FAM), « Droit pénal » (PEN), « Droit social » (no code). */
export const seedAreas = (): RefValue[] => seedLists().practice_area ?? [];

export const scheme = (input: Omit<NumberingUpdate, "target">): NumberingState["scheme"] => ({
  id: "0190-scheme",
  target: "matter",
  pattern: input.pattern,
  reset: input.reset,
  scope: input.scope,
});

export const refused = (...errors: [field: string, key: string][]): NumberingPreview => ({
  reference: null,
  next_value: null,
  errors: errors.map(([field, key]): NumberingIssue => ({ field, key })),
});

/** The fake reference of a pattern: the tests say what the engine answers, they do not copy its rules. */
export const referenceOf = (pattern: string) => `REF ${pattern}`;

/** The numbering commands over one stored scheme. Each answer of the engine is `preview`'s, which a test replaces. */
export function mockNumberingBackend() {
  const gates = new Map<string, Promise<void>[]>();
  const failures = new Map<string, AppError[]>();
  const backend = {
    stored: scheme(PRESETS[0] as NumberingPreset),
    areas: seedAreas(),
    /** While set, every read of the state is refused with it. */
    readError: null as AppError | null,
    previews: [] as NumberingPreviewInput[],
    updates: [] as NumberingUpdate[],
    nexts: [] as NumberingSetNext[],
    /** What `settings_get` answers for the section. */
    storedSection: "numbering",
    /** The sections stored by the window, in order. */
    sections: [] as string[],
    closes: 0,
    reads: 0,
    preview: (input: NumberingPreviewInput): NumberingPreview => ({
      reference: referenceOf(input.pattern),
      next_value: 42,
      errors: [],
    }),
    /** The next call of `cmd` is refused. */
    fail(cmd: string, error: AppError) {
      failures.set(cmd, [...(failures.get(cmd) ?? []), error]);
    },
    /** The next call of `cmd` waits; call the returned function to let it answer. */
    hold(cmd: string): () => void {
      const gate = deferred<void>();
      gates.set(cmd, [...(gates.get(cmd) ?? []), gate.promise]);
      return gate.resolve;
    },
    changed: (entity: string) => events.entityChanged.emit({ entity, ids: [], source: "app" }),
  };
  const state = (): NumberingState => ({
    scheme: { ...backend.stored },
    next_value: 42,
    practice_area_id: backend.areas.find(({ active }) => active)?.id ?? null,
    presets: PRESETS,
  });
  const answer = (cmd: string, args: Record<string, unknown>): unknown => {
    switch (cmd) {
      case "numbering_get":
        if (backend.readError) throw backend.readError;
        return state();
      case "numbering_preview":
        return backend.preview(args.input as NumberingPreviewInput);
      case "numbering_update":
        backend.stored = scheme(args.input as NumberingUpdate);
        return state();
      case "numbering_set_next":
      case "settings_window_close":
        return null;
      case "ref_list":
        return args.list === "practice_area" ? structuredClone(backend.areas) : [];
      case "settings_get":
        return { ...DEFAULT_SETTINGS, "ui.settings_section": backend.storedSection };
      case "settings_update":
        return null;
      // The other sections, when a test goes there.
      default:
        return defaultAnswer(cmd);
    }
  };
  mockIPC(
    async (cmd, payload) => {
      const args = (payload ?? {}) as Record<string, unknown>;
      if (cmd === "numbering_get") backend.reads += 1;
      if (cmd === "numbering_preview") backend.previews.push(args.input as NumberingPreviewInput);
      if (cmd === "numbering_update") backend.updates.push(args.input as NumberingUpdate);
      if (cmd === "numbering_set_next") backend.nexts.push(args.input as NumberingSetNext);
      if (cmd === "settings_update") backend.sections.push(args.value as string);
      if (cmd === "settings_window_close") backend.closes += 1;
      await gates.get(cmd)?.shift();
      const failure = failures.get(cmd)?.shift();
      if (failure) throw failure;
      return answer(cmd, args);
    },
    { shouldMockEvents: true },
  );
  return backend;
}
