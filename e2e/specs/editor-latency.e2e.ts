// Editor typing latency in the real WKWebView (#53, NFR-04, spec decision 9). Loads the e2e host page with the
// product FocusMode on the 50-page fixture, enters focus mode by its button, waits for the native full-screen
// transition to settle, then types 200 French characters at the middle and at the end of the note. Per keystroke the
// page times keydown → processing and keydown → next painted frame (ui/e2e-pages/latency). Writes
// e2e/artifacts/editor-latency/results.json (api-contract §3) and asserts paint p95 < 50 ms × PERF_BUDGET_FACTOR.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/editor-latency.e2e.ts

import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { $, browser, expect } from "@wdio/globals";
import { byRole } from "../support/selectors.ts";

const ARTIFACTS = join(dirname(fileURLToPath(import.meta.url)), "..", "artifacts", "editor-latency");
const PAGE = "tauri://localhost/e2e-pages/long-note.html";
const FIXTURE = "ui/tests/fixtures/long-note-50p.json";
const BUDGET_MS = 50;
const FACTOR = Number(process.env.PERF_BUDGET_FACTOR) || 1;
const SAMPLES = 200;
/** The native full-screen animation is ~0.5 s; Rust emits the settled event after it. Refused → no event. */
const SETTLE_TIMEOUT_MS = 5_000;

// 200 characters of French, accents included; no character that opens a menu or triggers an input rule (`/`, `#`, `-`).
const SENTENCE = "Le juge a renvoyé l’affaire à une audience ultérieure, après l’échange des conclusions où çà et là ";
const TEXT = [...SENTENCE.repeat(3)].slice(0, SAMPLES).join("");

type Position = "middle" | "end";
type Summary = { p50: number; p95: number; max: number };
type PositionReport = { samples: number; processing: Summary; paint: Summary; composing: number; timedOut: number };
/** How the characters reached the editor: native WebDriver key input, or the programmatic fallback. */
type InputMethod = "webdriver-keys" | "programmatic";

/** `window.__harveyLatency` of the page (ui/e2e-pages/latency/api.ts), as the browser scripts below use it. */
declare global {
  interface Window {
    __harveyLatency?: {
      ready(): Promise<{ blocks: number }>;
      start(position: Position): void;
      stop(): PositionReport;
      frameInterval(): Promise<{ p50: number; p95: number }>;
      pending(): number;
      caret(): number;
      insert(text: string): Promise<void>;
      fullscreen(): { events: number; fullscreen: boolean | null };
    };
  }
}

/** The caret must have stayed where `start` put it (send keys may move it): middle third, or the very end. */
const CARET_OK: Record<Position, (ratio: number) => boolean> = {
  middle: (ratio) => ratio > 0.3 && ratio < 0.7,
  end: (ratio) => ratio > 0.9,
};

function machineModel(): string | null {
  try {
    return execFileSync("sysctl", ["-n", "hw.model"], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

async function waitForPaints(): Promise<void> {
  await browser.waitUntil(() => browser.execute(() => window.__harveyLatency?.pending() === 0), {
    timeout: 10_000,
    interval: 50,
    timeoutMsg: "keystroke paints still pending after 10 s",
  });
}

async function startAt(position: Position): Promise<void> {
  await browser.execute((p) => window.__harveyLatency?.start(p), position);
}

/** Types TEXT one key per command (so keystrokes are paced like typing, not queued) and returns the summary. */
async function typeWithKeys(position: Position): Promise<{ report: PositionReport; caretOk: boolean }> {
  await startAt(position);
  const box = $(byRole("textbox", "Note longue"));
  for (const char of TEXT) await box.addValue(char);
  await waitForPaints();
  const caret = await browser.execute(() => window.__harveyLatency?.caret() ?? -1);
  const report = (await browser.execute(() => window.__harveyLatency?.stop())) as PositionReport;
  return { report, caretOk: CARET_OK[position](caret) };
}

/** Fallback (spec decision 9): the spike's programmatic insertion, one timed ProseMirror insertion per character. */
async function typeProgrammatically(position: Position): Promise<PositionReport> {
  await startAt(position);
  await browser.execute(async (text) => window.__harveyLatency?.insert(text), TEXT);
  await waitForPaints();
  return (await browser.execute(() => window.__harveyLatency?.stop())) as PositionReport;
}

describe("editor latency (50-page note, focus mode)", () => {
  const positions: Partial<Record<Position, PositionReport>> = {};
  const inputs: Partial<Record<Position, InputMethod>> = {};
  let blocks = 0;
  let frameInterval = { p50: 0, p95: 0 };
  let fullscreenSettled = false;

  before(async () => {
    // Same app origin, allowed by the navigation lock-down; a script navigation needs no W3C « navigate to ».
    await browser.execute((url) => window.location.assign(url), PAGE);
    await browser.waitUntil(
      () => browser.execute(() => document.readyState === "complete" && window.__harveyLatency !== undefined),
      { timeout: 30_000, interval: 100, timeoutMsg: "the long-note page did not load within 30 s" },
    );
    ({ blocks } = await browser.execute(async () => (await window.__harveyLatency?.ready()) ?? { blocks: 0 }));

    const seen = await browser.execute(() => window.__harveyLatency?.fullscreen().events ?? 0);
    await $(byRole("button", "Mode concentration")).click();
    await expect($(byRole("region", "Mode concentration"))).toBeExisting();
    fullscreenSettled = await browser
      .waitUntil(() => browser.execute((n) => (window.__harveyLatency?.fullscreen().events ?? 0) > n, seen), {
        timeout: SETTLE_TIMEOUT_MS,
        interval: 50,
      })
      .then(
        () => true,
        // Full screen refused (or the window already was): the fallback layout is measured as it is.
        () => false,
      );
    frameInterval = await browser.execute(async () =>
      window.__harveyLatency ? window.__harveyLatency.frameInterval() : { p50: 0, p95: 0 },
    );
  });

  after(async () => {
    const results = {
      schema: 1,
      fixture: FIXTURE,
      blocks,
      machine: { platform: "macOS", model: machineModel(), ci: Boolean(process.env.CI) },
      budgetMs: BUDGET_MS,
      budgetFactor: FACTOR,
      frameIntervalMs: frameInterval,
      fullscreenSettled,
      input: inputs,
      positions: Object.fromEntries(
        Object.entries(positions).map(([position, r]) => [
          position,
          { samples: r.samples, processing: r.processing, paint: r.paint },
        ]),
      ),
    };
    await mkdir(ARTIFACTS, { recursive: true });
    await writeFile(join(ARTIFACTS, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
    console.log(`[editor-latency] ${JSON.stringify(results)}`);
  });

  it("renders the whole fixture", () => {
    expect(blocks).toBeGreaterThan(2_000);
  });

  for (const position of ["middle", "end"] as const) {
    it(`types 200 characters at the ${position} with paint p95 under ${BUDGET_MS} ms × ${FACTOR}`, async () => {
      const typed = await typeWithKeys(position);
      // WebDriver keys did not arrive as real keystrokes (no beforeinput), or landed elsewhere: measure the
      // programmatic way instead, as the spike's self-test did, and say so in results.json (`input`).
      if (typed.report.samples < SAMPLES * 0.9 || !typed.caretOk) {
        console.warn(
          `[editor-latency] ${position}: ${typed.report.samples} keystroke samples, caret ${typed.caretOk ? "ok" : "moved"}: programmatic fallback`,
        );
        positions[position] = await typeProgrammatically(position);
        inputs[position] = "programmatic";
      } else {
        positions[position] = typed.report;
        inputs[position] = "webdriver-keys";
      }
      const report = positions[position];
      expect(report?.samples).toBeGreaterThanOrEqual(SAMPLES * 0.9);
      expect(report?.paint.p95).toBeLessThan(BUDGET_MS * FACTOR);
    });
  }
});
