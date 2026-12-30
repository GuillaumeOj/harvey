// Editor typing latency in the real WKWebView (#53, NFR-04, spec decision 9). Loads the e2e host page with the
// product FocusMode on the 50-page fixture, enters focus mode by its button, waits for the native full-screen
// transition to settle, then types 200 French characters at the middle and at the end of the note, one every 100 ms.
// Per character the page times beforeinput → processing and beforeinput → next painted frame (ui/e2e-pages/latency):
// the driver runs send keys as `execCommand('insertText')`, so there is no keydown, and WebKit's native key path is not
// measured. Each position is typed twice (fix-e2e-tests-editor-latency/spec.md, decision 7): with the native spell
// check off, where paint p95 must be under 50 ms × PERF_BUDGET_FACTOR, then with it on as in the app, reported only
// (WebKit's check at the end of a word is macOS's cost, not ours). Writes e2e/artifacts/editor-latency/results.json.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/editor-latency.e2e.ts

import { execFileSync } from "node:child_process";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { $, browser, expect } from "@wdio/globals";
import { createPacer } from "../../ui/e2e-pages/latency/pace.ts";
import { byRole } from "../support/selectors.ts";

const ARTIFACTS = join(dirname(fileURLToPath(import.meta.url)), "..", "artifacts", "editor-latency");
const PAGE = "tauri://localhost/e2e-pages/long-note.html";
const FIXTURE = "ui/tests/fixtures/long-note-50p.json";
const BUDGET_MS = 50;
const FACTOR = Number(process.env.PERF_BUDGET_FACTOR) || 1;
const SAMPLES = 200;
/** Time between two characters: a fast typist. Faster than the screen refreshes, the queue is measured as latency. */
const CADENCE_MS = 100;
/**
 * 200 characters take 20 s per pass, much more on a slow runner. The programmatic fallback is one script (the
 * plugin's default is 30 s): its timeout stays under WebdriverIO's 120 s request timeout.
 */
const INSERT_TIMEOUT_MS = 110_000;
const TYPING_TIMEOUT_MS = 150_000;
/** The native full-screen animation is ~0.5 s; Rust emits the settled event after it. Refused → no event. */
const SETTLE_TIMEOUT_MS = 5_000;

// 200 characters of French, accents included; no character that opens a menu or triggers an input rule (`/`, `#`, `-`).
const SENTENCE = "Le juge a renvoyé l’affaire à une audience ultérieure, après l’échange des conclusions où çà et là ";
const TEXT = [...SENTENCE.repeat(3)].slice(0, SAMPLES).join("");
const PROBE = "Ainsi";

type Position = "middle" | "end";
type Summary = { p50: number; p95: number; max: number };
type PositionReport = {
  samples: number;
  processing: Summary;
  paint: Summary;
  composing: number;
  timedOut: number;
  overlapping: number;
};
/** How the characters reached the editor: WebDriver « send keys » (`insertText`), or the programmatic fallback. */
type InputMethod = "webdriver-keys" | "programmatic";

/** `window.__harveyLatency` of the page (ui/e2e-pages/latency/api.ts), as the browser scripts below use it. */
declare global {
  interface Window {
    __harveyLatency?: {
      ready(): Promise<{ blocks: number }>;
      start(position: Position, options?: { spellcheck?: boolean }): void;
      stop(): PositionReport;
      frameInterval(): Promise<{ p50: number; p95: number }>;
      finish(timeoutMs?: number): Promise<{ report: PositionReport; caret: number }>;
      insert(text: string, cadenceMs: number): Promise<void>;
      fullscreen(): { events: number; fullscreen: boolean | null };
      settled(since: number, timeoutMs?: number): Promise<boolean>;
    };
  }
}

/** Send keys may move the caret (to the end, as W3C does for an unfocused editable): it must stay at `position`. */
const caretStayedAt = (position: Position, ratio: number) =>
  position === "middle" ? ratio > 0.3 && ratio < 0.7 : ratio > 0.9;

function machineModel(): string | null {
  try {
    return execFileSync("sysctl", ["-n", "hw.model"], { encoding: "utf8" }).trim() || null;
  } catch {
    return null;
  }
}

/** `spellcheck` true is the app's state; false turns the native spell check off on the e2e page's editor. */
async function startAt(position: Position, spellcheck: boolean): Promise<void> {
  await browser.execute((p, s) => window.__harveyLatency?.start(p, { spellcheck: s }), position, spellcheck);
}

/** Waits in the page for the last paints, then stops recording: one round trip. */
async function finish(): Promise<{ report: PositionReport; caret: number }> {
  const done = await browser.execute(async () => window.__harveyLatency?.finish());
  if (!done) throw new Error("the latency instrument is gone");
  return done;
}

const editor = () => $(byRole("textbox", "Note longue"));

/** Types `text` one character per command (it answers before any frame), on the schedule of `createPacer`. */
async function sendKeys(text: string): Promise<void> {
  const box = editor();
  const nextSlot = createPacer(CADENCE_MS);
  for (const char of text) {
    await nextSlot();
    await box.addValue(char);
  }
}

/** The fallback, in the page: one script for the whole text, so the script timeout is raised for this call only. */
async function insertProgrammatically(text: string): Promise<void> {
  const { script } = await browser.getTimeouts();
  await browser.setTimeout({ script: INSERT_TIMEOUT_MS });
  try {
    await browser.execute(async (t, cadence) => window.__harveyLatency?.insert(t, cadence), text, CADENCE_MS);
  } finally {
    await browser.setTimeout({ script: script ?? 30_000 });
  }
}

/**
 * Types TEXT at `position` with the chosen method. `programmatic` is the fallback of spec decision 9: the spike's
 * programmatic insertion, one timed ProseMirror insertion per character.
 */
async function typeAt(
  position: Position,
  method: InputMethod,
  spellcheck: boolean,
): Promise<{ report: PositionReport; caret: number }> {
  await startAt(position, spellcheck);
  if (method === "webdriver-keys") await sendKeys(TEXT);
  else await insertProgrammatically(TEXT);
  return finish();
}

/**
 * Whether WebDriver keys reach the editor as inputs at the caret: a few probe keys at the middle, before the measure,
 * so a driver whose keys edit nothing (or that moves the caret) costs 5 characters, not 400.
 */
async function probeKeys(): Promise<InputMethod> {
  await startAt("middle", true);
  await sendKeys(PROBE);
  const { report, caret } = await finish();
  const real = report.samples >= PROBE.length - 1 && caretStayedAt("middle", caret);
  if (!real)
    console.warn(
      `[editor-latency] WebDriver keys: ${report.samples} samples of ${PROBE.length}, caret at ${caret.toFixed(2)} of the document: programmatic fallback`,
    );
  return real ? "webdriver-keys" : "programmatic";
}

describe("editor latency (50-page note, focus mode)", () => {
  /** Spell check off: what the budget applies to. */
  const positions: Partial<Record<Position, PositionReport>> = {};
  /** Spell check on, as in the app: reported only. */
  const withSpellcheck: Partial<Record<Position, PositionReport>> = {};
  const inputs: Partial<Record<Position, InputMethod>> = {};
  let blocks = 0;
  let productSpellcheck: unknown;
  let frameInterval = { p50: 0, p95: 0 };
  let fullscreenSettled = false;
  let method: InputMethod = "webdriver-keys";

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
    // Waits for the settled event only while a transition was requested (api-contract §1); refused (2 s rule) or
    // already in full screen: the layout is measured as it is.
    fullscreenSettled = await browser.execute(
      async (n, timeout) => (await window.__harveyLatency?.settled(n, timeout)) ?? false,
      seen,
      SETTLE_TIMEOUT_MS,
    );
    frameInterval = await browser.execute(async () =>
      window.__harveyLatency ? window.__harveyLatency.frameInterval() : { p50: 0, p95: 0 },
    );
    // Read before the first `start`, which sets or removes the attribute: this is the product editor as rendered.
    productSpellcheck = await editor().getProperty("spellcheck");
    method = await probeKeys();
  });

  const summaries = (reports: Partial<Record<Position, PositionReport>>) =>
    Object.fromEntries(
      Object.entries(reports).map(([position, r]) => [
        position,
        { samples: r.samples, processing: r.processing, paint: r.paint, overlapping: r.overlapping },
      ]),
    );

  after(async () => {
    const results = {
      schema: 1,
      fixture: FIXTURE,
      blocks,
      machine: { platform: "macOS", model: machineModel(), ci: Boolean(process.env.CI) },
      budgetMs: BUDGET_MS,
      budgetFactor: FACTOR,
      cadenceMs: CADENCE_MS,
      frameIntervalMs: frameInterval,
      fullscreenSettled,
      input: inputs,
      positions: summaries(positions),
      withSpellcheck: summaries(withSpellcheck),
    };
    await mkdir(ARTIFACTS, { recursive: true });
    await writeFile(join(ARTIFACTS, "results.json"), `${JSON.stringify(results, null, 2)}\n`);
    console.log(`[editor-latency] ${JSON.stringify(results)}`);
  });

  it("renders the whole fixture", () => {
    expect(blocks).toBeGreaterThan(2_000);
  });

  it("has the native spell check on in the product editor", () => {
    expect(productSpellcheck).toBe(true);
  });

  /** One pass of 200 characters, stored in `into` before the checks that it typed them at `position`. */
  async function measure(
    position: Position,
    spellcheck: boolean,
    into: Partial<Record<Position, PositionReport>>,
  ): Promise<PositionReport> {
    const { report, caret } = await typeAt(position, method, spellcheck);
    into[position] = report;
    inputs[position] = method;
    expect(caretStayedAt(position, caret)).toBe(true);
    expect(report.samples).toBeGreaterThanOrEqual(SAMPLES * 0.9);
    return report;
  }

  for (const position of ["middle", "end"] as const) {
    it(`budget, spell check off: types 200 characters at the ${position} with paint p95 under ${BUDGET_MS} ms × ${FACTOR}`, async function () {
      this.timeout(TYPING_TIMEOUT_MS);
      const report = await measure(position, false, positions);
      expect(report.paint.p95).toBeLessThan(BUDGET_MS * FACTOR);
    });

    it(`reported only, spell check on as in the app: types 200 characters at the ${position}`, async function () {
      this.timeout(TYPING_TIMEOUT_MS);
      await measure(position, true, withSpellcheck);
    });
  }
});
