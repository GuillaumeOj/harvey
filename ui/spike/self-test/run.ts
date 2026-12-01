/**
 * In-app self-test (spec §2.10): runs in the real WKWebView and returns the report of api-contract.md §3.
 * Pastes go through the editor's real paste path: a `paste` event with a `DataTransfer` dispatched on the editor.
 */
import type { Autosave } from "../editor/autosave";
import { isAllowedHref } from "../editor/paste-filter";
import type { HarveyEditor } from "../editor/schema";
import { type SerialisableBlock, type SerialisableInline, toJson, toPlainText } from "../editor/serialise";
import { countBlocks, generateFixture } from "../fixtures/generate";
import { type PasteFixture, pasteFixtures } from "../fixtures/paste";
import { placeCursor } from "../perf/positions";
import { afterNextPaint, percentile, summarise } from "../perf/stats";
import { cspViolations } from "./csp";
import type { LatencyPosition, LatencyRow, PasteResult, SelfTestReport } from "./report";

export const LATENCY_SAMPLES = 200;
const MEDIA_TYPES = new Set(["image", "video", "audio", "file"]);
const encoder = new TextEncoder();

type Progress = (step: string) => void;

function inlineItems(block: SerialisableBlock): SerialisableInline[] {
  const content = block.content;
  if (!content) return [];
  if (Array.isArray(content)) return content;
  return content.rows.flatMap((row) => row.cells.flatMap((cell) => (Array.isArray(cell) ? cell : cell.content)));
}

type DocStats = {
  blockTypes: Record<string, number>;
  keptLinks: number;
  disallowedLinks: number;
  bold: boolean;
  nestedList: boolean;
};

const LIST_TYPES = new Set(["bulletListItem", "numberedListItem", "checkListItem"]);

export function analyse(blocks: readonly SerialisableBlock[], stats?: DocStats): DocStats {
  const out = stats ?? { blockTypes: {}, keptLinks: 0, disallowedLinks: 0, bold: false, nestedList: false };
  for (const block of blocks) {
    out.blockTypes[block.type] = (out.blockTypes[block.type] ?? 0) + 1;
    for (const item of inlineItems(block)) {
      if (item.type === "link") {
        if (isAllowedHref(item.href)) out.keptLinks++;
        else out.disallowedLinks++;
        if (item.content?.some((text) => text.styles?.bold)) out.bold = true;
      }
      if (item.styles?.bold) out.bold = true;
    }
    const children = block.children ?? [];
    if (LIST_TYPES.has(block.type) && children.some((child) => LIST_TYPES.has(child.type))) out.nestedList = true;
    analyse(children, out);
  }
  return out;
}

/** A paste event carrying `data`, as WebKit delivers one from ⌘V. Falls back when `clipboardData` can't be set. */
function pasteEvent(data: Record<string, string>): { event: ClipboardEvent; synthetic: boolean } {
  const transfer = new DataTransfer();
  for (const [type, value] of Object.entries(data)) transfer.setData(type, value);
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
  editor.replaceBlocks(editor.document, [{ type: "paragraph" }]);
  const first = editor.document[0];
  if (first) editor.setTextCursorPosition(first, "start");
  view?.focus();
  // The resource timing buffer holds 250 entries and then drops new ones (a dev run loads hundreds of modules): empty
  // it so a request made by this paste is recorded.
  performance.clearResourceTimings();
  const started = performance.now();
  const data: Record<string, string> = { "text/plain": fixture.text };
  if (fixture.html !== undefined) data["text/html"] = fixture.html;
  const { event, synthetic } = pasteEvent(data);
  if (synthetic) notes.push("clipboardData posé à la main sur l'événement (ClipboardEventInit ignoré)");
  view?.dom.dispatchEvent(event);
  if (!event.defaultPrevented) notes.push("le collage n'a pas été intercepté par l'éditeur");
  await afterNextPaint();

  const blocks = editor.document as unknown as SerialisableBlock[];
  const stats = analyse(blocks);
  const mediaBlocks = Object.entries(stats.blockTypes)
    .filter(([type]) => MEDIA_TYPES.has(type))
    .reduce((sum, [, count]) => sum + count, 0);
  const imageBlocks =
    mediaBlocks + (editor.domElement?.querySelectorAll("img, video, audio, iframe, object").length ?? 0);
  const domBadLinks = Array.from(editor.domElement?.querySelectorAll("a[href]") ?? []).filter(
    (a) => !isAllowedHref(a.getAttribute("href")),
  ).length;
  const disallowedLinks = stats.disallowedLinks + domBadLinks;
  const remote = remoteRequestsSince(started);
  for (const url of remote) notes.push(`requête hors origine : ${url}`);
  if ((window as { __harveyPwned?: boolean }).__harveyPwned) notes.push("un script du collage s'est exécuté");

  const expect = fixture.expect;
  const failures = [
    imageBlocks > 0 && "image présente",
    disallowedLinks > 0 && "lien non autorisé présent",
    stats.keptLinks !== expect.keptLinks && `liens gardés : ${stats.keptLinks}, attendu ${expect.keptLinks}`,
    expect.nestedList && !stats.nestedList && "liste imbriquée absente",
    expect.bold && !stats.bold && "gras absent",
    expect.table && !stats.blockTypes.table && "tableau absent",
    expect.checkList && !stats.blockTypes.checkListItem && "liste de cases absente",
    remote.length > 0 && "requête réseau hors origine",
  ].filter((failure): failure is string => typeof failure === "string");
  notes.push(...failures);
  return {
    source: fixture.source,
    pass: failures.length === 0 && !(window as { __harveyPwned?: boolean }).__harveyPwned,
    imageBlocks,
    disallowedLinks,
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
  editor.replaceBlocks(editor.document, blocks as Parameters<HarveyEditor["replaceBlocks"]>[1]);
  const renderMs = (await afterNextPaint()) - start;
  const document = editor.document as unknown as SerialisableBlock[];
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

/** N single-character insertions through the editor API at a position, each timed from the call to the next paint. */
async function programmaticLatency(editor: HarveyEditor, position: LatencyPosition): Promise<LatencyRow> {
  const view = editor.prosemirrorView;
  if (!view || !placeCursor(view, position)) return { position, n: 0, p50: 0, p95: 0, max: 0 };
  const samples: number[] = [];
  for (let i = 0; i < LATENCY_SAMPLES; i++) {
    const start = performance.now();
    editor.insertInlineContent("x");
    samples.push((await afterNextPaint()) - start);
  }
  return { position, ...summarise(samples) };
}

export async function runSelfTest(
  editor: HarveyEditor,
  autosave: Autosave,
  progress: Progress = () => {},
): Promise<SelfTestReport> {
  const paste: PasteResult[] = [];
  for (const fixture of pasteFixtures()) {
    progress(`Collage : ${fixture.source}`);
    paste.push(await pasteFixture(editor, fixture));
  }
  progress("Chargement du document de 50 pages");
  const fixture = await loadFixture(editor);
  const latency: LatencyRow[] = [];
  for (const position of ["start", "middle", "end", "table"] as const) {
    progress(`Latence (${position}) : ${LATENCY_SAMPLES} insertions`);
    latency.push(await programmaticLatency(editor, position));
  }
  autosave.flush();
  const durations = [...autosave.durations].sort((a, b) => a - b);
  return {
    schema: 1,
    ranAt: new Date().toISOString(),
    userAgent: navigator.userAgent,
    blocknote: __BLOCKNOTE_VERSIONS__,
    mode: import.meta.env.DEV ? "spike:dev" : "spike:app",
    csp: { violations: cspViolations() },
    paste,
    fixture,
    latency,
    autosave: { runs: autosave.runs, p95SerializeMs: Math.round(percentile(durations, 95) * 10) / 10 },
  };
}
