/**
 * IME safety (spec §3.14, ADR-006 #52 rule): never replace the editor content while a composition is in progress.
 *
 * - A `value` that arrives mid-composition is deferred (the latest one wins).
 * - `onChange` is not emitted mid-composition; once the composition settles it is emitted once, if the document
 *   changed, **before** the deferred value is looked at.
 * - Then the deferred value is applied only if the composition left the document unchanged. If the user typed, their
 *   text wins (no character lost or duplicated) and the deferred value is dropped.
 *
 * The composition "settles" a little after `compositionend`, not on the event itself: ProseMirror reads the final DOM
 * of a composition on its own short timer after `compositionend` (and WebKit may start the next composition right
 * away, e.g. Japanese Kana), so the gate waits `settleDelayMs` and cancels the wait if a new composition starts.
 *
 * Framework-agnostic: the React component wires `apply`, `emit` and `snapshot` to the editor.
 */

export type CompositionGateOptions<T, S> = {
  /** Replaces the editor content with `value` (only ever called while no composition is in progress). */
  apply: (value: T) => void;
  /** Emits `onChange` with the current document. */
  emit: () => void;
  /** An immutable picture of the document (ProseMirror's `state.doc`), taken when a composition starts. */
  snapshot: () => S;
  /** Whether two snapshots are the same document. Default `Object.is`; pass `(a, b) => a.eq(b)` for ProseMirror. */
  same?: (a: S, b: S) => boolean;
  /** Delay between `compositionend` and settling. Default 30 ms, above ProseMirror's own 20 ms end timer. */
  settleDelayMs?: number;
};

export type CompositionGate<T> = {
  /** True from `compositionstart` until the composition has settled. */
  readonly composing: boolean;
  /** Applies `value` now, or defers it until the composition settles. */
  applyOrDefer: (value: T) => "applied" | "deferred";
  /** Call on every document change: emits now, or once when the composition settles. */
  notifyChange: () => void;
  /** Listens to `compositionstart` / `compositionend` on `target` (capture phase); returns the cleanup. */
  attach: (target: EventTarget) => () => void;
  /** Starts a composition (what `compositionstart` does), for callers that track it themselves. */
  start: () => void;
  /** Ends a composition (what `compositionend` does). */
  end: () => void;
  /**
   * Resolves at once when no composition is in progress, otherwise once it has settled (after its `onChange` was
   * emitted) or the gate was disposed.
   */
  whenSettled: () => Promise<void>;
  /**
   * Cancels a pending settle and forgets the deferred value. A change the composition made is emitted now (once), so
   * unmounting right after `compositionend` loses no text; the gate is then idle (not composing).
   */
  dispose: () => void;
};

const NOTHING = Symbol("nothing");

export function createCompositionGate<T, S>(options: CompositionGateOptions<T, S>): CompositionGate<T> {
  const same = options.same ?? Object.is;
  const settleDelayMs = options.settleDelayMs ?? 30;
  let composing = false;
  let changed = false;
  let start: S | undefined;
  let deferred: T | typeof NOTHING = NOTHING;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let waiters: (() => void)[] = [];

  const release = () => {
    const pending = waiters;
    waiters = [];
    for (const resolve of pending) resolve();
  };

  const cancelSettle = () => {
    if (timer !== undefined) clearTimeout(timer);
    timer = undefined;
  };

  const settle = () => {
    timer = undefined;
    composing = false;
    const before = start;
    start = undefined;
    if (changed) {
      changed = false;
      options.emit();
    }
    if (deferred !== NOTHING) {
      const value = deferred;
      deferred = NOTHING;
      // The user's text wins: a deferred value only replaces a document the composition did not change.
      if (before !== undefined && same(before, options.snapshot())) options.apply(value);
    }
    release();
  };

  const gate: CompositionGate<T> = {
    get composing() {
      return composing;
    },
    applyOrDefer(value) {
      if (composing) {
        deferred = value;
        return "deferred";
      }
      options.apply(value);
      return "applied";
    },
    notifyChange() {
      if (composing) changed = true;
      else options.emit();
    },
    start() {
      // A composition that starts before the previous one settled continues it: keep its start snapshot.
      if (timer !== undefined) {
        cancelSettle();
        return;
      }
      if (composing) return;
      composing = true;
      changed = false;
      start = options.snapshot();
    },
    end() {
      if (!composing) return;
      cancelSettle();
      timer = setTimeout(settle, settleDelayMs);
    },
    whenSettled() {
      if (!composing) return Promise.resolve();
      return new Promise<void>((resolve) => waiters.push(resolve));
    },
    attach(target) {
      const onStart = () => gate.start();
      const onEnd = () => gate.end();
      target.addEventListener("compositionstart", onStart, true);
      target.addEventListener("compositionend", onEnd, true);
      return () => {
        target.removeEventListener("compositionstart", onStart, true);
        target.removeEventListener("compositionend", onEnd, true);
      };
    },
    dispose() {
      cancelSettle();
      deferred = NOTHING;
      composing = false;
      start = undefined;
      // The text a composition typed must not be lost when the editor goes away before it settled.
      if (changed) {
        changed = false;
        options.emit();
      }
      release();
    },
  };
  return gate;
}
