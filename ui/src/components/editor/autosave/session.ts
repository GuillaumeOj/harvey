/**
 * The save loop of one record (spec #52 decision 8), without React: `useRichTextAutosave` drives one session per
 * `recordKey`, and the process-wide registry (`registry.ts`) keeps a session with something pending alive after its
 * editor unmounted, until it lands.
 *
 * Invariants:
 * - at most one save (or one conflict resolution) at a time; edits meanwhile only mark the document dirty, and a
 *   dirty document is saved once more when the current one ends (coalescing);
 * - every save sends `version`, the last `updated_at` the server returned (from a save or `fetchLatest`), or the
 *   snapshot's; there is no other path;
 * - `base` is the document the server last confirmed at `version`;
 * - the session logs nothing and stores nothing outside memory (NFR-02).
 */
import type { AppError, RebaseOutcome } from "@/bindings";
import { IpcError, unwrap } from "@/lib/ipc";
import type { RichTextEditorHandle } from "../RichTextEditor";
import type { EditorDocument } from "../schema";

export type Doc = EditorDocument | null;
export type SaveResult = { updatedAt: string };
export type Latest = { document: Doc; updatedAt: string };

type Result<T> = { status: "ok"; data: T } | { status: "error"; error: AppError };

/** `commands.richTextRebase`: positional, as the binding. */
export type RebaseCommand = (base: Doc, unconfirmed: Doc, local: Doc, latest: Doc) => Promise<Result<RebaseOutcome>>;
/** `commands.richTextToMarkdown`. */
export type ToMarkdownCommand = (document: Doc) => Promise<Result<string>>;

export type SessionOptions = {
  save: (document: Doc, expectedUpdatedAt: string) => Promise<SaveResult>;
  fetchLatest: () => Promise<Latest>;
  rebase: RebaseCommand;
  toMarkdown: ToMarkdownCommand;
  debounceMs: number;
};

export type AutosaveStatus = "idle" | "saving" | "saved" | "offline" | "conflict_resolved" | "failed";
export type AutosaveNoticeKind = "rebased" | "reloaded" | "deleted";
/** A new object per arrival: the same kind twice in a row is still a new notice (announced, timers restarted). */
export type AutosaveNoticeState = { kind: AutosaveNoticeKind } | null;

/** What the server last confirmed to a session, for the next session of the same record (`registry.ts`). */
export type Confirmed = { document: Doc; updatedAt: string };

export type SessionSnapshot = {
  /**
   * The document the editor is to show: the initial one, or one the session put in place (reload, rebase). It does
   * not follow the user's typing, which the editor already shows: no render per keystroke.
   */
  shown: Doc;
  status: AutosaveStatus;
  notice: AutosaveNoticeState;
  readOnly: boolean;
};

/** Default debounce (NFR-08: ≤ 1 s). */
export const DEFAULT_DEBOUNCE_MS = 800;
export const MAX_DEBOUNCE_MS = 1000;
/** Retry delays while storage is busy; the last one repeats. */
export const BACKOFF_MS = [1000, 2000, 4000, 8000, 16000, 30000] as const;
/** Consecutive rebases before the session reloads instead. */
export const MAX_REBASES = 3;
/** Unconfirmed saves kept for a conflict (newest last): only the last ones can have landed. */
export const MAX_UNCONFIRMED = 5;
/** Between the recoverable versions in « Copier ma version ». */
export const VERSION_SEPARATOR = "\n\n---\n\n";

const NOTICE_RANK: Record<AutosaveNoticeKind, number> = { rebased: 1, reloaded: 2, deleted: 3 };

/** The `AppError` kind of a save / fetch / rebase rejection; anything that is not an `IpcError` is `internal`. */
export function errorKind(error: unknown): string {
  return error instanceof IpcError ? error.error.kind : "internal";
}

/** The kinds after which the save may still have landed (its answer is unknown). */
const MAYBE_LANDED = new Set(["storage", "maintenance", "internal"]);
const RETRYABLE = new Set(["storage", "maintenance"]);

/** `null` (empty) as the binding's `unconfirmed` must be `[]`: a JSON `null` there means « none ». */
const asUnconfirmed = (doc: Doc): Doc => doc ?? [];

export class AutosaveSession {
  readonly recordKey: string;
  options: SessionOptions;

  private working: Doc;
  private shown: Doc;
  private base: Doc;
  private version: string;
  private dirty = false;
  private busy = false;
  private deleted = false;
  /** A restore is running: nothing is saved until `setHeld(false)` (#66). */
  private held: boolean;
  /** The database was replaced under this session: it never saves again (#66). */
  private discarded = false;
  private status: AutosaveStatus = "idle";
  private notice: AutosaveNoticeState = null;
  /** Documents of saves whose outcome is unknown, oldest first (cleared once the server confirms a version). */
  private unconfirmed: Doc[] = [];
  /** Local versions displaced by a reload or a deletion, newest first. */
  private recoverable: Doc[] = [];
  private rebases = 0;
  /** A rebase that added blocks elsewhere: the save that lands it shows « Conflit résolu ». */
  private resolvedPending = false;
  private attempt = 0;
  private debounceTimer: ReturnType<typeof setTimeout> | undefined;
  private retryTimer: ReturnType<typeof setTimeout> | undefined;
  /** True while the session itself writes into the editor (its `onChange` is not a user edit). */
  private applying = false;
  private editor: RichTextEditorHandle | null = null;
  private listeners = new Set<() => void>();
  private waiters: (() => void)[] = [];
  private snapshot: SessionSnapshot;
  /** Called whenever the session may have become idle (the registry releases a detached, idle session). */
  onSettled: (() => void) | undefined;

  constructor(recordKey: string, value: Doc, baseUpdatedAt: string, options: SessionOptions, held = false) {
    this.recordKey = recordKey;
    this.held = held;
    this.working = value;
    this.shown = value;
    this.base = value;
    this.version = baseUpdatedAt;
    this.options = options;
    this.snapshot = this.makeSnapshot();
  }

  // ---- Reading -----------------------------------------------------------------------------------------------

  getSnapshot = (): SessionSnapshot => this.snapshot;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  /**
   * Nothing to save, nothing running, no notice to show: the registry may forget this session. A dirty document
   * (offline, failed) keeps it: the retry goes on, and the next mount shows the unsaved text.
   */
  get disposable(): boolean {
    return !this.busy && !this.dirty && this.notice === null && this.recoverable.length === 0;
  }

  /** The database was replaced under this session: it must not be registered again. */
  get isDiscarded(): boolean {
    return this.discarded;
  }

  /** The working document, the user's typing included. */
  get document(): Doc {
    return this.working;
  }

  /** The server-confirmed state, `null` once the record or its database is gone. */
  get confirmed(): Confirmed | null {
    return this.deleted || this.discarded ? null : { document: this.base, updatedAt: this.version };
  }

  /** A new editor mounts on this session: it starts from the working document. */
  showWorking(): void {
    this.shown = this.working;
    this.emit();
  }

  /** Not running, and either clean or waiting (offline retry timer, failed, held). */
  private isIdle(): boolean {
    if (this.held || this.discarded) return true;
    return !this.busy && (!this.dirty || this.status === "offline" || this.status === "failed");
  }

  /**
   * While held, no save is sent: edits, timers and flushes only keep the text, and a flush resolves at once. Letting
   * go sends what is pending.
   */
  setHeld(held: boolean): void {
    if (this.held === held) return;
    this.held = held;
    if (held) this.settle();
    else void this.run();
  }

  /**
   * Forgets the pending text without saving it, for good: the database it was typed for was replaced by a restore, so
   * no later edit, timer, flush, unmount or answer still on its way may send it.
   */
  discard(): void {
    this.discarded = true;
    this.dirty = false;
    this.unconfirmed = [];
    this.recoverable = [];
    this.notice = null;
    this.clearTimers();
    this.settle();
  }

  setEditor(editor: RichTextEditorHandle | null): void {
    this.editor = editor;
  }

  // ---- Inputs ------------------------------------------------------------------------------------------------

  /** The editor's `onChange`. */
  edit(document: Doc): void {
    if (this.deleted || this.discarded) return;
    this.working = document;
    if (this.applying) {
      // The editor's own echo of a document the session put in place.
      this.showWorking();
      return;
    }
    this.dirty = true;
    if (this.status === "offline" && !this.busy) {
      // Storage busy: a new edit retries at once (still one in flight).
      void this.run();
    } else {
      this.clearDebounce();
      this.debounceTimer = setTimeout(() => {
        this.debounceTimer = undefined;
        void this.run();
      }, this.options.debounceMs);
    }
  }

  /** Saves now what is pending; resolves when nothing is pending or running, or the session waits (offline, failed). */
  flush(): Promise<void> {
    void this.run();
    if (this.isIdle()) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  /**
   * Closes the notice and forgets the recoverable versions. The focus goes back to the editor (the user closed it),
   * unless `focus` is false: a notice that goes by itself never takes the focus (ux-notes #52 §4).
   */
  dismissNotice({ focus = true }: { focus?: boolean } = {}): void {
    this.notice = null;
    this.recoverable = [];
    this.emit();
    if (focus) this.editor?.focus();
    this.settle();
  }

  /** Gives up what is unsaved: nothing more is sent, and a save still running raises no notice. */
  discard(): void {
    this.deleted = true;
    this.dirty = false;
    this.notice = null;
    this.recoverable = [];
    this.clearTimers();
    this.emit();
    this.settle();
  }

  /**
   * Every recoverable version as Markdown, newest first, `---`-separated, to the clipboard. True when copied. Call it
   * from the click itself: WebKit only lets a user gesture write the clipboard, and the Markdown export is an IPC
   * round-trip, so the clipboard is handed the pending text at once (`ClipboardItem`) rather than after the await.
   */
  async copyLocalVersion(): Promise<boolean> {
    const versions = this.recoverable;
    if (versions.length === 0) return false;
    const markdown = Promise.all(versions.map((doc) => unwrap(this.options.toMarkdown(doc)))).then((parts) =>
      parts.join(VERSION_SEPARATOR),
    );
    // Seen by the clipboard path below either way: never an unhandled rejection.
    markdown.catch(() => {});
    try {
      const clipboard = navigator.clipboard;
      if (typeof ClipboardItem !== "undefined" && typeof clipboard.write === "function") {
        const blob = markdown.then((text) => new Blob([text], { type: "text/plain" }));
        await clipboard.write([new ClipboardItem({ "text/plain": blob })]);
      } else {
        await clipboard.writeText(await markdown);
      }
      return true;
    } catch {
      return false;
    }
  }

  // ---- The loop ----------------------------------------------------------------------------------------------

  private async run(): Promise<void> {
    if (this.busy || this.deleted || this.discarded || this.held || !this.dirty) return this.settle();
    this.clearTimers();
    this.busy = true;
    const document = this.working;
    const expected = this.version;
    this.dirty = false;
    if (this.status !== "offline" && this.status !== "failed") this.status = "saving";
    this.emit();

    let result: SaveResult;
    try {
      result = await this.options.save(document, expected);
    } catch (error) {
      if (this.discarded) return;
      const kind = errorKind(error);
      if (kind === "conflict") {
        this.dirty = true;
        return this.resolveConflict();
      }
      // A retry of the same document is the same candidate: one entry, not one per retry (a long outage).
      if (MAYBE_LANDED.has(kind) && this.unconfirmed.at(-1) !== document) {
        this.unconfirmed = [...this.unconfirmed, document].slice(-MAX_UNCONFIRMED);
      }
      return this.fail(error);
    }

    if (this.discarded) return;
    this.confirm({ document, updatedAt: result.updatedAt });
    this.resetCounters();
    this.busy = false;
    // Coalescing: one follow-up save with the version just returned, whatever the number of edits.
    if (this.dirty) {
      this.status = "saving";
      return this.run();
    }
    this.finishLanded();
  }

  private goOffline(): void {
    const delay = BACKOFF_MS[Math.min(this.attempt, BACKOFF_MS.length - 1)];
    this.attempt += 1;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = undefined;
      void this.run();
    }, delay);
    this.finish("offline");
  }

  /** `Conflict` → `fetchLatest` → `rich_text_rebase`, then same / rebased / reload (spec decision 8). */
  private async resolveConflict(): Promise<void> {
    let latest: Latest;
    let unconfirmed: Doc;
    try {
      latest = await this.options.fetchLatest();
      unconfirmed = await this.pickUnconfirmed(latest);
    } catch (error) {
      return this.fail(error);
    }

    for (;;) {
      if (this.discarded) return;
      const local = this.working;
      let outcome: RebaseOutcome;
      try {
        outcome = await unwrap(this.options.rebase(this.base, unconfirmed, local, latest.document));
        await this.editor?.whenSettled();
      } catch (error) {
        return this.fail(error);
      }
      if (this.discarded) return;
      if (this.working !== local) {
        // Typed during the awaits: decide again on the fresh document (it counts as a rebase).
        this.rebases += 1;
        if (this.rebases > MAX_REBASES) return this.reload(latest);
        continue;
      }
      if (outcome.kind === "same") return this.adopt(latest);
      if (outcome.kind === "reload" || this.rebases >= MAX_REBASES) return this.reload(latest);
      return this.applyRebase(latest, outcome.document as Doc, outcome.appended);
    }
  }

  /**
   * The unconfirmed save to pass to the rebase. With several candidates (a retry chain whose answers never came
   * back), only one can have landed: the newest whose document `latest` equals or extends, which the rebase itself
   * tells (`rebase(c, none, c, latest)` is `same` or a `rebased` append, never `reload`). When none matches, the
   * newest is passed anyway: an append-shaped save that may have landed makes rule 4 reload, where passing none would
   * rebase `latest` − `base`, which may hold the user's own blocks (twice).
   */
  private async pickUnconfirmed(latest: Latest): Promise<Doc> {
    const candidates = this.unconfirmed;
    if (candidates.length === 0) return null;
    if (candidates.length === 1) return asUnconfirmed(candidates[0] ?? null);
    for (let i = candidates.length - 1; i >= 0; i -= 1) {
      const candidate = candidates[i] ?? null;
      const probe = await unwrap(this.options.rebase(candidate, null, candidate, latest.document));
      if (probe.kind !== "reload") return asUnconfirmed(candidate);
    }
    return asUnconfirmed(candidates.at(-1) ?? null);
  }

  /** The server confirmed `latest`: the new base and version. */
  private confirm(latest: Latest): void {
    this.base = latest.document;
    this.version = latest.updatedAt;
    this.unconfirmed = [];
  }

  private resetCounters(): void {
    this.rebases = 0;
    this.attempt = 0;
  }

  /** `same`: our own save landed; nothing to send. */
  private adopt(latest: Latest): void {
    this.confirm(latest);
    this.dirty = false;
    this.resetCounters();
    this.finishLanded();
  }

  private applyRebase(latest: Latest, document: Doc, appended: number): Promise<void> {
    this.confirm(latest);
    this.rebases += 1;
    this.dirty = true;
    this.busy = false;
    if (appended > 0) {
      this.resolvedPending = true;
      this.working = document;
      // Without an editor the next mount shows it; with one, its `onChange` echo of the append does (`applying`).
      if (!this.editor) this.shown = document;
      this.applying = true;
      try {
        this.editor?.appendBlocks((document ?? []).slice(-appended));
      } finally {
        this.applying = false;
      }
      this.showNotice("rebased");
    }
    // With nothing appended (another field changed) the local document is saved as is, silently.
    return this.run();
  }

  /** `reload`: the stored version wins; the local one stays copyable. */
  private reload(latest: Latest): void {
    this.recoverable = [this.working, ...this.recoverable];
    this.confirm(latest);
    this.working = latest.document;
    this.shown = latest.document;
    this.dirty = false;
    this.resetCounters();
    this.resolvedPending = false;
    this.showNotice("reloaded");
    this.finish("idle");
  }

  private markDeleted(): void {
    this.recoverable = [this.working, ...this.recoverable];
    this.deleted = true;
    this.dirty = false;
    this.clearTimers();
    this.showNotice("deleted");
    this.finish("idle");
  }

  /**
   * A save, fetch or rebase failed; the document is still to be sent. `not_found` → deleted; storage busy → offline
   * (the save is retried as it was, and meets a conflict again if there was one); anything else → failed.
   */
  private fail(error: unknown): void {
    if (this.discarded) return;
    // Given up while the save ran.
    if (this.deleted) {
      this.finish("idle");
      return;
    }
    const kind = errorKind(error);
    this.dirty = true;
    if (kind === "not_found") this.markDeleted();
    else if (RETRYABLE.has(kind)) this.goOffline();
    else this.finish("failed");
  }

  /** A save landed (or proved to have): « Conflit résolu » when it carried a rebase that added blocks. */
  private finishLanded(): void {
    const status = this.resolvedPending ? "conflict_resolved" : "saved";
    this.resolvedPending = false;
    this.finish(status);
  }

  private finish(status: AutosaveStatus): void {
    this.busy = false;
    this.status = status;
    this.emit();
    this.settle();
  }

  private showNotice(kind: AutosaveNoticeKind): void {
    const current = this.notice;
    // Priority deleted > reloaded > rebased: a lower one arriving is dropped.
    if (current && NOTICE_RANK[current.kind] > NOTICE_RANK[kind]) return;
    this.notice = { kind };
  }

  // ---- Plumbing ----------------------------------------------------------------------------------------------

  private clearDebounce(): void {
    if (this.debounceTimer !== undefined) clearTimeout(this.debounceTimer);
    this.debounceTimer = undefined;
  }

  private clearTimers(): void {
    this.clearDebounce();
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  private settle(): void {
    if (!this.isIdle()) return;
    const waiters = this.waiters;
    this.waiters = [];
    for (const resolve of waiters) resolve();
    this.onSettled?.();
  }

  private makeSnapshot(): SessionSnapshot {
    return { shown: this.shown, status: this.status, notice: this.notice, readOnly: this.deleted };
  }

  private emit(): void {
    const prev = this.snapshot;
    if (
      prev.shown === this.shown &&
      prev.status === this.status &&
      prev.notice === this.notice &&
      prev.readOnly === this.deleted
    )
      return;
    this.snapshot = this.makeSnapshot();
    for (const listener of this.listeners) listener();
  }
}
