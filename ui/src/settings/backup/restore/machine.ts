import type {
  AppError,
  BackupFile,
  RestorePhase,
  RestorePreview_Serialize as RestorePreview,
  RestoreSource,
} from "@/bindings";
import { formatWhenDate } from "@/lib/backup/when";

/** The backup being restored. `label`: its date, or the name of the picked file. */
export interface Chosen {
  source: RestoreSource;
  label: string;
}

/** A backup of the list. */
export const chosenFile = ({ id, created_at }: BackupFile): Chosen => ({
  source: { kind: "listed", id },
  label: formatWhenDate(created_at),
});

/** Why the recovery key is asked for. */
export type KeyReason = "missing" | "other_mac";
/** What was wrong with the typed key. `id`: the call that said so, as the same error may come twice. */
export interface KeyError {
  kind: "required" | "invalid" | "wrong";
  id: number;
}

export interface ChooseStep {
  name: "choose";
  /** The open panel, by the id of its call. */
  picking: number | null;
  error: unknown;
}
export interface KeyStep {
  name: "key";
  chosen: Chosen;
  reason: KeyReason;
  /** The import that runs. The typed text is never here: it stays in the field's component. */
  importing: number | null;
  error: KeyError | null;
}
export interface PreviewStep {
  name: "preview";
  chosen: Chosen;
  preview: RestorePreview;
}
export interface ConfirmStep {
  name: "confirm";
  chosen: Chosen;
  preview: RestorePreview;
  /** When it appeared, on the clock of `commit`. */
  since: number;
}
/** A call failed. `preview`: of a failed commit, whose copy is still prepared. */
export type ErrorStep = { name: "error"; id: number; chosen: Chosen; error: AppError | null } & (
  | { call: "prepare"; afterKey: boolean }
  | { call: "import"; reason: KeyReason }
  | { call: "commit"; preview: RestorePreview }
);

export interface PrepareStep {
  name: "prepare";
  /** Its answers and progress carry it: those of another prepare change nothing. */
  id: number;
  chosen: Chosen;
  /** A key was typed for this backup: a refusal now means something else. */
  afterKey: boolean;
  /** The step it was started from, still on screen until `shown`. `null`: a button of the section. */
  from: ChooseStep | KeyStep | ErrorStep | null;
  shown: boolean;
  phase: RestorePhase | null;
  pct: number | null;
}
export interface RestoringStep {
  name: "restoring";
  id: number;
  chosen: Chosen;
  preview: RestorePreview;
  /** The maintenance of this commit began: it can no longer be refused. */
  locked: boolean;
  /** Only a restart can end the maintenance. */
  restart: boolean;
}

export type RestoreState =
  | { name: "closed" }
  | ChooseStep
  | PrepareStep
  | KeyStep
  | PreviewStep
  | ConfirmStep
  | RestoringStep
  | { name: "done"; preview: RestorePreview }
  | { name: "restart"; preview: RestorePreview; succeeded: boolean }
  | ErrorStep;

export type RestoreEvent =
  | { type: "open" }
  | { type: "close" }
  /** « Choisir une autre sauvegarde ». */
  | { type: "other" }
  | { type: "pick"; id: number }
  /** The panel was closed, or could not open. A picked file goes on with `prepare`. */
  | { type: "pick_ended"; id: number; error: unknown }
  | { type: "prepare"; id: number; chosen: Chosen; afterKey: boolean }
  /** It has lasted long enough to be shown. */
  | { type: "prepare_shown"; id: number }
  | { type: "progress"; id: number; phase: RestorePhase; pct: number | null }
  | { type: "prepared"; id: number; preview: RestorePreview }
  | { type: "prepare_failed"; id: number; error: AppError | null }
  | { type: "key_missing"; id: number }
  | { type: "key_edited" }
  | { type: "import"; id: number }
  | { type: "import_failed"; id: number; error: AppError | null }
  /** « Réessayer » after a failed import. */
  | { type: "ask_key" }
  | { type: "continue"; at: number }
  | { type: "back" }
  | { type: "commit"; id: number; at: number }
  /** A maintenance began after the commit was sent. */
  | { type: "locked"; id: number }
  | { type: "restart_required" }
  | { type: "committed"; id: number }
  | { type: "commit_failed"; id: number; error: AppError | null };

/**
 * A commit asked for sooner after the confirmation appeared is ignored: nobody has read it, and the second click of a
 * double-click on « Continuer » lands on « Restaurer ».
 */
export const READ_MS = 500;

export const CLOSED: RestoreState = { name: "closed" };
const CHOOSE: ChooseStep = { name: "choose", picking: null, error: null };
const PHASES: readonly RestorePhase[] = ["download", "decrypt", "check", "migrate"];

const isKey = (error: AppError | null, key: string) =>
  (error?.kind === "validation" || error?.kind === "conflict") && error.key === key;

/** The commit runs to its end, and what follows it has nothing left to prepare. */
const isFinal = (state: RestoreState) =>
  state.name === "restoring" || state.name === "done" || state.name === "restart";

function prepareFailed(state: PrepareStep, error: AppError | null): RestoreState {
  const { id, chosen, afterKey } = state;
  // Cancelled: whoever did it asked for it.
  if (isKey(error, "backup.restore_cancelled")) return CLOSED;
  const askKey = (reason: KeyReason): KeyStep => ({
    name: "key",
    chosen,
    reason,
    importing: null,
    error: afterKey ? { kind: "wrong", id } : null,
  });
  if (isKey(error, "backup.wrong_key_or_damaged")) return askKey("other_mac");
  // After a key, another one would not help: the Keychain itself refuses.
  if (error?.kind === "permission_denied" && !afterKey) return askKey("missing");
  return { name: "error", id, chosen, call: "prepare", afterKey, error };
}

function onPrepare(state: PrepareStep, event: RestoreEvent): RestoreState {
  if (!("id" in event) || event.id !== state.id) return state;
  switch (event.type) {
    case "prepare_shown":
      return { ...state, shown: true };
    case "progress": {
      if (state.phase === event.phase) {
        // Never back within a phase, nor to an unknown percentage.
        const pct = event.pct === null ? state.pct : Math.max(event.pct, state.pct ?? 0);
        return { ...state, pct };
      }
      if (state.phase && PHASES.indexOf(event.phase) < PHASES.indexOf(state.phase)) return state;
      return { ...state, phase: event.phase, pct: event.pct };
    }
    case "prepared":
      return { name: "preview", chosen: state.chosen, preview: event.preview };
    case "prepare_failed":
      return prepareFailed(state, event.error);
    default:
      return state;
  }
}

function onKey(state: KeyStep, event: RestoreEvent): RestoreState {
  switch (event.type) {
    case "key_missing":
      return { ...state, error: { kind: "required", id: event.id } };
    case "key_edited":
      return state.error ? { ...state, error: null } : state;
    case "import":
      return { ...state, importing: event.id, error: null };
    case "import_failed": {
      if (event.id !== state.importing) return state;
      const { id, error } = event;
      if (isKey(error, "backup.recovery_key_invalid")) {
        return { ...state, importing: null, error: { kind: "invalid", id } };
      }
      return { name: "error", id, chosen: state.chosen, call: "import", reason: state.reason, error };
    }
    default:
      return state;
  }
}

function onRestoring(state: RestoringStep, event: RestoreEvent): RestoreState {
  const { preview, chosen, restart } = state;
  switch (event.type) {
    case "locked":
      return event.id === state.id ? { ...state, locked: true } : state;
    case "restart_required":
      // What to say depends on the answer of the commit, which comes right after.
      return { ...state, restart: true };
    case "committed":
      if (event.id !== state.id) return state;
      return restart ? { name: "restart", preview, succeeded: true } : { name: "done", preview };
    case "commit_failed":
      if (event.id !== state.id) return state;
      if (restart) return { name: "restart", preview, succeeded: false };
      return { name: "error", id: event.id, chosen, call: "commit", preview, error: event.error };
    default:
      return state;
  }
}

/** What a new prepare leaves on screen for a moment. */
function origin(state: RestoreState): PrepareStep["from"] {
  if (state.name === "prepare") return state.from;
  return state.name === "choose" || state.name === "key" || state.name === "error" ? state : null;
}

/**
 * The restore wizard (backup-ux.md §8): choose → prepare → recovery key if asked → preview → confirm → restoring → done.
 * An event that does not fit the state changes nothing, so a late answer never does.
 */
export function restoreReducer(state: RestoreState, event: RestoreEvent): RestoreState {
  // What the user can do from several steps.
  switch (event.type) {
    case "open":
      return state.name === "closed" ? CHOOSE : state;
    case "close":
      return state.name === "restoring" ? state : CLOSED;
    case "other":
      return state.name === "closed" || isFinal(state) ? state : CHOOSE;
    case "prepare":
      if (isFinal(state)) return state;
      return {
        name: "prepare",
        id: event.id,
        chosen: event.chosen,
        afterKey: event.afterKey,
        from: origin(state),
        shown: false,
        phase: null,
        pct: null,
      };
  }
  switch (state.name) {
    case "choose":
      if (event.type === "pick") return { ...state, picking: event.id, error: null };
      if (event.type === "pick_ended" && event.id === state.picking) {
        return { ...state, picking: null, error: event.error };
      }
      return state;
    case "prepare":
      return onPrepare(state, event);
    case "key":
      return onKey(state, event);
    case "preview":
      return event.type === "continue" ? { ...state, name: "confirm", since: event.at } : state;
    case "confirm":
      if (event.type === "back") return { name: "preview", chosen: state.chosen, preview: state.preview };
      if (event.type === "commit" && event.at - state.since >= READ_MS) return commit(state, event.id);
      return state;
    case "restoring":
      return onRestoring(state, event);
    case "done":
      // The event may come after the answer of the commit.
      return event.type === "restart_required" ? { name: "restart", preview: state.preview, succeeded: true } : state;
    case "error":
      if (state.call === "commit") {
        if (event.type === "commit") return commit(state, event.id);
        if (event.type === "restart_required") return { name: "restart", preview: state.preview, succeeded: false };
      }
      if (state.call === "import" && event.type === "ask_key") {
        return { name: "key", chosen: state.chosen, reason: state.reason, importing: null, error: null };
      }
      return state;
    default:
      return state;
  }
}

function commit({ chosen, preview }: { chosen: Chosen; preview: RestorePreview }, id: number): RestoringStep {
  return { name: "restoring", id, chosen, preview, locked: false, restart: false };
}

/** The step to show: a prepare leaves the one before it on screen until it has lasted. `null`: no dialog. */
export function visibleStep(state: RestoreState): Exclude<RestoreState, { name: "closed" }> | null {
  if (state.name === "closed") return null;
  return state.name === "prepare" && !state.shown ? state.from : state;
}
