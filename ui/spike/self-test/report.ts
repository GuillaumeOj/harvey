// Self-test report: exactly the shape of api-contract.md §3 (spike #29).
import type { FrameIntervals, LatencySummary } from "../perf/stats";

export const LATENCY_POSITIONS = ["start", "middle", "end", "table"] as const;

export type LatencyPosition = (typeof LATENCY_POSITIONS)[number];

/**
 * One position's typing latency. `processing`: start (keystroke or insert call) → the editor's work done and a forced
 * layout read. `paint`: start → just after the next frame is painted. The pass criterion is `paint.p95` < 50 ms.
 */
export type LatencyRow = { position: LatencyPosition; processing: LatencySummary; paint: LatencySummary };

export type CspViolation = { directive: string; blockedURI: string; sample: string };

export type PasteResult = {
  source: string;
  pass: boolean;
  imageBlocks: number;
  disallowedLinks: number;
  keptLinks: number;
  blockTypes: Record<string, number>;
  notes: string[];
};

export type SelfTestReport = {
  schema: 2;
  ranAt: string;
  userAgent: string;
  blocknote: Record<string, string>;
  mode: "spike:app" | "spike:dev";
  csp: { violations: CspViolation[] };
  paste: PasteResult[];
  fixture: {
    words: number;
    blocks: number;
    jsonBytes: number;
    jsonGzipBytes: number;
    textBytes: number;
    renderMs: number;
  };
  latency: LatencyRow[];
  /** Idle frame intervals, on the empty document and with the 50-page document loaded. */
  display: { empty: FrameIntervals; fixture: FrameIntervals };
  autosave: { runs: number; p95SerializeMs: number };
};
