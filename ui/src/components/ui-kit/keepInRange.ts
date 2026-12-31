import { defaultRangeExtractor, type Range } from "@tanstack/react-virtual";

/** The rows to draw, plus the one at `kept` (`-1`: none) wherever it is: the focus must not leave with a scrolled row. */
export function keepInRange(range: Range, kept: number): number[] {
  const shown = defaultRangeExtractor(range);
  if (kept < 0 || kept >= range.count || shown.includes(kept)) return shown;
  return [...shown, kept].sort((a, b) => a - b);
}
