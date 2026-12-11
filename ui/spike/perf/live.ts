import type { EditorView } from "prosemirror-view";
import { LATENCY_POSITIONS, type LatencyPosition, type LatencyRow } from "../self-test/report";
import { cursorPosition } from "./positions";
import { afterLayout, afterPaint, summarise } from "./stats";

export type LiveLatencySnapshot = {
  rows: LatencyRow[];
  /** Keystrokes skipped because an IME composition was in progress (measured on its commit instead). */
  composing: number;
  /** Keystrokes whose paint never came (hidden window): left out of the percentiles. */
  timedOut: number;
};

export type LiveLatency = { reset(): void; detach(): void };

/** The panel is refreshed at most this often, so re-rendering it stays out of the keystrokes being measured. */
const REPORT_EVERY_MS = 250;

type Pending = { start: number; position: LatencyPosition; processedAt?: number; frame?: number };

/**
 * Typing latency (spec §2.9). `keydown` stamps the start, the `beforeinput` that follows confirms the keystroke edits
 * the document (input without a keydown, such as dictation, an IME commit or the emoji picker, starts at its
 * `beforeinput`). Two ends per sample:
 * - processing: the microtask after the `input` event, by which ProseMirror has read the DOM change (its
 *   MutationObserver callback was queued first) and dispatched, followed by a forced layout read. A keystroke whose
 *   `input` never fires (cancelled `beforeinput`) ends at the next animation frame instead, an upper bound;
 * - paint: just after the next frame is painted (one animation frame, then a task).
 */
export function attachLiveLatency(view: EditorView, onReport: (snapshot: LiveLatencySnapshot) => void): LiveLatency {
  const root = view.dom;
  const samples = new Map(LATENCY_POSITIONS.map((p) => [p, { processing: [] as number[], paint: [] as number[] }]));
  // Samples whose `input` has not fired yet, oldest first: under key repeat a second `beforeinput` can come before the
  // first `input`, and each `input` belongs to the oldest one.
  const awaitingInput: Pending[] = [];
  let keydownAt: number | undefined;
  let composingKeys = 0;
  let timedOutKeys = 0;
  let detached = false;
  let reportTimer: ReturnType<typeof setTimeout> | undefined;

  const report = () => {
    // Also called by `reset()` while a refresh is pending: cancel it, so no stale timer outlives `detach()`.
    clearTimeout(reportTimer);
    reportTimer = undefined;
    onReport({
      rows: LATENCY_POSITIONS.map((position) => ({
        position,
        processing: summarise(samples.get(position)?.processing ?? []),
        paint: summarise(samples.get(position)?.paint ?? []),
      })),
      composing: composingKeys,
      timedOut: timedOutKeys,
    });
  };
  const scheduleReport = () => {
    reportTimer ??= setTimeout(report, REPORT_EVERY_MS);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.key === "Process") {
      composingKeys++;
      keydownAt = undefined;
      scheduleReport();
      return;
    }
    keydownAt = event.timeStamp;
  };
  // A key that edits nothing (arrows, ⌘C, a shortcut handled on keydown) gets no beforeinput: forget its stamp on keyup
  // so a later input without a keydown (dictation, emoji picker, menu paste) is not timed from it.
  const onKeyUp = () => {
    keydownAt = undefined;
  };
  const processed = (sample: Pending) => {
    sample.processedAt ??= afterLayout(root);
  };
  // No `input` came for this sample (a cancelled `beforeinput`): its processing ends at its next frame, an upper bound.
  const processedAtFrame = (sample: Pending) => {
    const index = awaitingInput.indexOf(sample);
    if (index >= 0) awaitingInput.splice(index, 1);
    processed(sample);
  };
  const onBeforeInput = (event: InputEvent) => {
    if (event.isComposing) return;
    const sample: Pending = { start: keydownAt ?? event.timeStamp, position: cursorPosition(view) };
    keydownAt = undefined;
    awaitingInput.push(sample);
    sample.frame = requestAnimationFrame(() => processedAtFrame(sample));
    void afterPaint().then(({ at, timedOut }) => {
      // Detached while waiting for the paint: the panel is gone, record and report nothing.
      if (detached) return;
      if (timedOut) timedOutKeys++;
      else {
        const list = samples.get(sample.position);
        list?.processing.push((sample.processedAt ?? at) - sample.start);
        list?.paint.push(at - sample.start);
      }
      scheduleReport();
    });
  };
  const onInput = () => {
    const sample = awaitingInput.shift();
    if (!sample) return;
    if (sample.frame !== undefined) cancelAnimationFrame(sample.frame);
    queueMicrotask(() => processed(sample));
  };

  root.addEventListener("keydown", onKeyDown, true);
  root.addEventListener("keyup", onKeyUp, true);
  root.addEventListener("beforeinput", onBeforeInput, true);
  root.addEventListener("input", onInput, true);
  return {
    reset() {
      for (const list of samples.values()) {
        list.processing.length = 0;
        list.paint.length = 0;
      }
      composingKeys = 0;
      timedOutKeys = 0;
      report();
    },
    detach() {
      detached = true;
      clearTimeout(reportTimer);
      root.removeEventListener("keydown", onKeyDown, true);
      root.removeEventListener("keyup", onKeyUp, true);
      root.removeEventListener("beforeinput", onBeforeInput, true);
      root.removeEventListener("input", onInput, true);
    },
  };
}
