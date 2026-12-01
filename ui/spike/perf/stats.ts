type LatencySummary = { n: number; p50: number; p95: number; max: number };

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
 * Resolves after the next paint: the second animation frame starts after the first one's frame was painted. If no
 * frame arrives within `timeoutMs` (hidden window, minimised), resolves anyway with `timedOut` set: such a sample
 * measures nothing and must not enter the latency statistics.
 */
export function afterNextPaint(timeoutMs = PAINT_TIMEOUT_MS): Promise<{ at: number; timedOut: boolean }> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ at: performance.now(), timedOut: true }), timeoutMs);
    requestAnimationFrame(() =>
      requestAnimationFrame(() => {
        clearTimeout(timer);
        resolve({ at: performance.now(), timedOut: false });
      }),
    );
  });
}
