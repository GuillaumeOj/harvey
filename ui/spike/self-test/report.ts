// Self-test report: exactly the shape of api-contract.md §3 (spike #29).
export const LATENCY_POSITIONS = ["start", "middle", "end", "table"] as const;

export type LatencyPosition = (typeof LATENCY_POSITIONS)[number];

export type LatencyRow = { position: LatencyPosition; n: number; p50: number; p95: number; max: number };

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
  schema: 1;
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
  autosave: { runs: number; p95SerializeMs: number };
};
