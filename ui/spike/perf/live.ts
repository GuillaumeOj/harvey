import type { EditorView } from "prosemirror-view";
import { LATENCY_POSITIONS, type LatencyPosition, type LatencyRow } from "../self-test/report";
import { cursorPosition } from "./positions";
import { afterNextPaint, summarise } from "./stats";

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

/**
 * Typing latency, keystroke → next paint (spec §2.9): `keydown` stamps the start, the `beforeinput` that follows
 * confirms the keystroke edits the document (input without a keydown, such as dictation, an IME commit or the emoji
 * picker, starts at its `beforeinput`), and the sample ends after the next paint (double requestAnimationFrame).
 */
export function attachLiveLatency(view: EditorView, onReport: (snapshot: LiveLatencySnapshot) => void): LiveLatency {
  const root = view.dom;
  const samples = new Map<LatencyPosition, number[]>(LATENCY_POSITIONS.map((p) => [p, []]));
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
      rows: LATENCY_POSITIONS.map((position) => ({ position, ...summarise(samples.get(position) ?? []) })),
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
  const onBeforeInput = (event: InputEvent) => {
    if (event.isComposing) return;
    const start = keydownAt ?? event.timeStamp;
    keydownAt = undefined;
    const position = cursorPosition(view);
    void afterNextPaint().then(({ at, timedOut }) => {
      // Detached while waiting for the paint: the panel is gone, record and report nothing.
      if (detached) return;
      if (timedOut) timedOutKeys++;
      else samples.get(position)?.push(at - start);
      scheduleReport();
    });
  };

  root.addEventListener("keydown", onKeyDown, true);
  root.addEventListener("keyup", onKeyUp, true);
  root.addEventListener("beforeinput", onBeforeInput, true);
  return {
    reset() {
      for (const list of samples.values()) list.length = 0;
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
    },
  };
}
