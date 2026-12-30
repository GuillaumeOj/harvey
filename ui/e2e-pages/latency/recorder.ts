/**
 * Keystroke latency recorder (#53, spec decision 9), the measuring core of the spike's live panel (#29,
 * `ui/spike/perf/live.ts`). A sample is opened by `beforeinput`, which says the input edits the document. It starts
 * at the `keydown` before it when there is one (typing by hand), else at the `beforeinput` itself: an IME commit, and
 * the e2e spec's WebDriver keys, which the driver runs as `execCommand('insertText')`. Two ends per sample:
 * - processing: the microtask after the `input` event, by which ProseMirror has read the DOM change and dispatched,
 *   then a forced layout read. A keystroke whose `input` never fires (a cancelled `beforeinput`) ends at the next
 *   animation frame instead, an upper bound;
 * - paint: just after the next frame is painted (one animation frame, then a task).
 * Numbers only: no document content is read or kept.
 */
import { afterLayout, afterPaint, type LatencySummary, summarise } from "./stats";

export type PositionReport = {
  samples: number;
  processing: Omit<LatencySummary, "n">;
  paint: Omit<LatencySummary, "n">;
  /** Keystrokes skipped because an IME composition was in progress. */
  composing: number;
  /** Keystrokes whose paint never came (hidden window): left out of the percentiles. */
  timedOut: number;
  /** Recorded samples during which at least one later input arrived before their paint: the keys queued up. */
  overlapping: number;
};

export type Recorder = {
  /** Forgets every sample and starts recording. */
  start(): void;
  /** Stops recording and summarises what was recorded. */
  stop(): PositionReport;
  /** Samples still waiting for their paint. */
  pending(): number;
  /** Records one programmatic sample (fallback when WebDriver keys miss the editor or the caret): `edit` is timed. */
  measure(edit: () => void): Promise<void>;
  detach(): void;
};

type Pending = { start: number; processedAt?: number; frame?: number; overlapped?: boolean };

const strip = ({ n: _n, ...rest }: LatencySummary) => rest;

export function createRecorder(root: HTMLElement): Recorder {
  const processing: number[] = [];
  const paint: number[] = [];
  const awaitingInput: Pending[] = [];
  let keydownAt: number | undefined;
  let composing = 0;
  let timedOut = 0;
  let overlapping = 0;
  const unpainted = new Set<Pending>();
  let recording = false;

  /** A new input: every sample still waiting for its paint now shares it with a later one. */
  const open = (sample: Pending) => {
    for (const earlier of unpainted) earlier.overlapped = true;
    unpainted.add(sample);
  };
  const record = (sample: Pending, painted: { at: number; timedOut: boolean }) => {
    // Not in the set: a sample that `start()` forgot.
    if (!unpainted.delete(sample) || !recording) return;
    if (painted.timedOut) timedOut++;
    else {
      processing.push((sample.processedAt ?? painted.at) - sample.start);
      paint.push(painted.at - sample.start);
      if (sample.overlapped) overlapping++;
    }
  };
  const processed = (sample: Pending) => {
    sample.processedAt ??= afterLayout(root);
  };
  const processedAtFrame = (sample: Pending) => {
    const index = awaitingInput.indexOf(sample);
    if (index >= 0) awaitingInput.splice(index, 1);
    processed(sample);
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.key === "Process") {
      if (recording) composing++;
      keydownAt = undefined;
      return;
    }
    keydownAt = event.timeStamp;
  };
  // A key that edits nothing gets no beforeinput: forget its stamp, so a later input is not timed from it.
  const onKeyUp = () => {
    keydownAt = undefined;
  };
  const onBeforeInput = (event: InputEvent) => {
    if (!recording || event.isComposing) return;
    const sample: Pending = { start: keydownAt ?? event.timeStamp };
    keydownAt = undefined;
    awaitingInput.push(sample);
    sample.frame = requestAnimationFrame(() => processedAtFrame(sample));
    open(sample);
    void afterPaint().then((painted) => record(sample, painted));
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
    start() {
      processing.length = 0;
      paint.length = 0;
      awaitingInput.length = 0;
      unpainted.clear();
      composing = 0;
      timedOut = 0;
      overlapping = 0;
      recording = true;
    },
    stop() {
      recording = false;
      return {
        samples: paint.length,
        processing: strip(summarise(processing)),
        paint: strip(summarise(paint)),
        composing,
        timedOut,
        overlapping,
      };
    },
    pending: () => unpainted.size,
    async measure(edit) {
      const start = performance.now();
      edit();
      const sample: Pending = { start, processedAt: afterLayout(root) };
      open(sample);
      record(sample, await afterPaint());
    },
    detach() {
      recording = false;
      root.removeEventListener("keydown", onKeyDown, true);
      root.removeEventListener("keyup", onKeyUp, true);
      root.removeEventListener("beforeinput", onBeforeInput, true);
      root.removeEventListener("input", onInput, true);
    },
  };
}
