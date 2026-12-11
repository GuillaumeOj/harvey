/**
 * In-app self-test (spec §2.10): runs in the real WKWebView and returns the report of api-contract.md §3.
 * Pastes go through the editor's real paste path: a `paste` event with a `DataTransfer` dispatched on the editor.
 */
import type { Autosave } from "../editor/autosave";
import { toEditorBlocks } from "../editor/options";
import { isAllowedHref } from "../editor/paste-filter";
import type { HarveyEditor } from "../editor/schema";
import { toJson, toPlainText } from "../editor/serialise";
import { countBlocks, generateFixture } from "../fixtures/generate";
import { clipboardData, type PasteFixture, pasteFixtures } from "../fixtures/paste";
import { placeCursor } from "../perf/positions";
import { afterLayout, afterPaint, measureFrameIntervals, randomDelay, summarise } from "../perf/stats";
import { analyse, mediaBlocks, pasteFailures } from "./analyse";
import { cspViolations } from "./csp";
import {
  LATENCY_POSITIONS,
  type LatencyPosition,
  type LatencyRow,
  type PasteResult,
  type SelfTestReport,
} from "./report";

export const LATENCY_SAMPLES = 200;
const encoder = new TextEncoder();

type Progress = (step: string) => void;

/** A paste event carrying `data`, as WebKit delivers one from ⌘V. Falls back when `clipboardData` can't be set. */
function pasteEvent(data: Record<string, string>, withFiles: boolean): { event: ClipboardEvent; synthetic: boolean } {
  const transfer = new DataTransfer();
  for (const [type, value] of Object.entries(data)) transfer.setData(type, value);
  // The image a spreadsheet puts next to its HTML: `types` then lists "Files".
  if (withFiles) transfer.items.add(new File([new Uint8Array(8)], "cellules.png", { type: "image/png" }));
  const event = new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true });
  if (event.clipboardData?.getData("text/plain") === data["text/plain"]) return { event, synthetic: false };
  Object.defineProperty(event, "clipboardData", { value: transfer });
  return { event, synthetic: true };
}

function remoteRequestsSince(start: number): string[] {
  return performance
    .getEntriesByType("resource")
    .filter((entry) => entry.startTime >= start)
    .map((entry) => entry.name)
    .filter((url) => !url.startsWith(location.origin) && !/^(data|blob|asset|ipc):/.test(url));
}

async function pasteFixture(editor: HarveyEditor, fixture: PasteFixture): Promise<PasteResult> {
  const view = editor.prosemirrorView;
  const notes: string[] = [];
  const [first] = editor.replaceBlocks(editor.document, [{ type: "paragraph" }]).insertedBlocks;
  if (first) editor.setTextCursorPosition(first, "start");
  view?.focus();
  // The resource timing buffer holds 250 entries and then drops new ones (a dev run loads hundreds of modules): empty
  // it so a request made by this paste is recorded.
  performance.clearResourceTimings();
  (window as { __harveyPwned?: boolean }).__harveyPwned = false;
  const started = performance.now();
  const { event, synthetic } = pasteEvent(clipboardData(fixture), Boolean(fixture.withFiles));
  if (synthetic) notes.push("clipboardData posé à la main sur l'événement (ClipboardEventInit ignoré)");
  view?.dom.dispatchEvent(event);
  if (!event.defaultPrevented) notes.push("le collage n'a pas été intercepté par l'éditeur");
  await afterPaint();

  const stats = analyse(editor.document);
  const imageBlocks =
    mediaBlocks(stats) + (editor.domElement?.querySelectorAll("img, video, audio, iframe, object").length ?? 0);
  const domBadLinks = Array.from(editor.domElement?.querySelectorAll("a[href]") ?? []).filter(
    (a) => !isAllowedHref(a.getAttribute("href")),
  ).length;
  const remote = remoteRequestsSince(started);
  for (const url of remote) notes.push(`requête hors origine : ${url}`);

  const failures = [
    ...pasteFailures(stats, fixture.expect),
    imageBlocks > mediaBlocks(stats) && "image présente dans le DOM",
    domBadLinks > 0 && "lien non autorisé présent dans le DOM",
    remote.length > 0 && "requête réseau hors origine",
    (window as { __harveyPwned?: boolean }).__harveyPwned && "un script du collage s'est exécuté",
  ].filter((failure): failure is string => typeof failure === "string");
  notes.push(...failures);
  return {
    source: fixture.source,
    pass: failures.length === 0,
    imageBlocks,
    disallowedLinks: stats.disallowedLinks + domBadLinks,
    keptLinks: stats.keptLinks,
    blockTypes: stats.blockTypes,
    notes,
  };
}

async function gzipSize(text: string): Promise<number> {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream("gzip"));
  return (await new Response(stream).arrayBuffer()).byteLength;
}

export async function loadFixture(editor: HarveyEditor): Promise<SelfTestReport["fixture"]> {
  const { blocks, words } = generateFixture();
  const start = performance.now();
  editor.replaceBlocks(editor.document, toEditorBlocks(blocks));
  const renderMs = (await afterPaint()).at - start;
  const document = editor.document;
  const json = toJson(document);
  return {
    words,
    blocks: countBlocks(document),
    jsonBytes: encoder.encode(json).byteLength,
    jsonGzipBytes: await gzipSize(json),
    textBytes: encoder.encode(toPlainText(document)).byteLength,
    renderMs: Math.round(renderMs),
  };
}

const EMPTY_ROW = { n: 0, p50: 0, p95: 0, max: 0 };

/**
 * N single-character insertions through the editor API at a position. Each starts after a random 0–16 ms wait, so the
 * samples are spread over the frame instead of all starting just after one; each is timed from the call to the end
 * of a forced layout (`processing`) and to just after the next paint (`paint`).
 */
async function programmaticLatency(editor: HarveyEditor, position: LatencyPosition): Promise<LatencyRow> {
  const view = editor.prosemirrorView;
  if (!view || !placeCursor(view, position)) return { position, processing: EMPTY_ROW, paint: EMPTY_ROW };
  const processing: number[] = [];
  const paint: number[] = [];
  for (let i = 0; i < LATENCY_SAMPLES; i++) {
    await randomDelay();
    const start = performance.now();
    editor.insertInlineContent("x");
    const laidOut = afterLayout(view.dom);
    // A timed-out sample (hidden window) measures nothing: it is left out, so `n` falls below LATENCY_SAMPLES.
    const painted = await afterPaint();
    if (painted.timedOut) continue;
    processing.push(laidOut - start);
    paint.push(painted.at - start);
  }
  return { position, processing: summarise(processing), paint: summarise(paint) };
}

/**
 * Idle frame intervals. The autosave the last document change scheduled is run first (and its panel update painted):
 * left pending, it would fire during the measure and serialise the document inside the "idle" frames.
 */
async function idleFrameIntervals(autosave: Autosave) {
  autosave.flush();
  await afterPaint();
  return measureFrameIntervals();
}

export async function runSelfTest(
  editor: HarveyEditor,
  autosave: Autosave,
  progress: Progress = () => {},
): Promise<SelfTestReport> {
  progress("Cadence d'affichage, document vide");
  editor.replaceBlocks(editor.document, [{ type: "paragraph" }]);
  await afterPaint();
  const displayEmpty = await idleFrameIntervals(autosave);
  const paste: PasteResult[] = [];
  for (const fixture of pasteFixtures()) {
    progress(`Collage : ${fixture.source}`);
    paste.push(await pasteFixture(editor, fixture));
  }
  progress("Chargement du document de 50 pages");
  const fixture = await loadFixture(editor);
  progress("Cadence d'affichage, document de 50 pages");
  const displayFixture = await idleFrameIntervals(autosave);
  const latency: LatencyRow[] = [];
  for (const position of LATENCY_POSITIONS) {
    progress(`Latence (${position}) : ${LATENCY_SAMPLES} insertions`);
    latency.push(await programmaticLatency(editor, position));
  }
  autosave.flush();
  return {
    schema: 2,
    ranAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    blocknote: __BLOCKNOTE_VERSIONS__,
    mode: import.meta.env.DEV ? "spike:dev" : "spike:app",
    csp: { violations: cspViolations() },
    paste,
    fixture,
    latency,
    display: { empty: displayEmpty, fixture: displayFixture },
    autosave: { runs: autosave.runs, p95SerializeMs: summarise(autosave.durations).p95 },
  };
}
