export type LatencySummary = { n: number; p50: number; p95: number; max: number };

/** Nearest-rank percentile of `sorted` (ascending). 0 for an empty list. */
export function percentile(sorted: readonly number[], p: number): number {
  if (sorted.length === 0) return 0;
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1] ?? 0;
}

const round = (ms: number) => Math.round(ms * 10) / 10;

/** p50 / p95 / max in milliseconds, rounded to 0.1 ms. */
export function summarise(samples: readonly number[]): LatencySummary {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    n: sorted.length,
    p50: round(percentile(sorted, 50)),
    p95: round(percentile(sorted, 95)),
    max: round(sorted.at(-1) ?? 0),
  };
}

/** A hidden window never paints (no animation frames): give up after this long rather than hang. */
export const PAINT_TIMEOUT_MS = 1000;

/**
 * Runs `callback` as a new task. A MessageChannel message is not clamped like a nested `setTimeout(0)` (4 ms) and is
 * not throttled with the frame rate; `setTimeout(0)` is the fallback where it is missing.
 */
export function nextTask(callback: () => void): void {
  if (typeof MessageChannel === "undefined") {
    setTimeout(callback, 0);
    return;
  }
  const channel = new MessageChannel();
  channel.port1.onmessage = () => {
    channel.port1.close();
    channel.port2.close();
    callback();
  };
  channel.port2.postMessage(null);
}

/**
 * Resolves just after the next frame is painted: an animation frame runs before that frame's style, layout and paint,
 * and the task queued from it runs after them. One frame, not two (the double requestAnimationFrame of schema 1 waited
 * for a second frame and so rounded every sample up to whole frames). If no frame arrives within `timeoutMs` (hidden
 * window, minimised), resolves anyway with `timedOut` set: such a sample measures nothing and must not be counted.
 */
export function afterPaint(timeoutMs = PAINT_TIMEOUT_MS): Promise<{ at: number; timedOut: boolean }> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ at: performance.now(), timedOut: true }), timeoutMs);
    requestAnimationFrame(() =>
      nextTask(() => {
        clearTimeout(timer);
        resolve({ at: performance.now(), timedOut: false });
      }),
    );
  });
}

/** Forces style and layout of `element` (the work the browser would otherwise defer to the frame), then reads the clock. */
export function afterLayout(element: Element): number {
  element.getBoundingClientRect();
  return performance.now();
}

/** Waits 0 to `maxMs` ms at random, so programmatic samples do not all start at the same point of the frame. */
export function randomDelay(maxMs = 16): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.random() * maxMs));
}

/** Time between animation frames while idle: shows a 30 fps throttle (Low Power Mode, thermal) or slow frames. */
export type FrameIntervals = { n: number; medianMs: number; p95Ms: number };

/** Above this median idle frame interval, the display runs below 50 fps: throttled, or each frame is slow. */
export const THROTTLED_MEDIAN_MS = 20;

export function looksThrottled(intervals: FrameIntervals | undefined): boolean {
  return Boolean(intervals && intervals.n > 0 && intervals.medianMs > THROTTLED_MEDIAN_MS);
}

/** Median and p95 of the deltas between consecutive frame timestamps (ascending). */
export function frameIntervalStats(timestamps: readonly number[]): FrameIntervals {
  const deltas = timestamps.slice(1).map((at, i) => at - (timestamps[i] ?? at));
  const sorted = deltas.sort((a, b) => a - b);
  return { n: sorted.length, medianMs: round(percentile(sorted, 50)), p95Ms: round(percentile(sorted, 95)) };
}

/**
 * Records `frames` frame intervals while nothing else runs. Gives up after `timeoutMs` (hidden window) with the
 * intervals seen so far, possibly none.
 */
export function measureFrameIntervals(frames = 60, timeoutMs = 3000): Promise<FrameIntervals> {
  return new Promise((resolve) => {
    const stamps: number[] = [];
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(frameIntervalStats(stamps));
    };
    const timer = setTimeout(finish, timeoutMs);
    const onFrame = (at: number) => {
      if (done) return;
      stamps.push(at);
      if (stamps.length > frames) finish();
      else requestAnimationFrame(onFrame);
    };
    requestAnimationFrame(onFrame);
  });
}
