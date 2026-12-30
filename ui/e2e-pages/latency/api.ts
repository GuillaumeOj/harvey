/**
 * `window.__harveyLatency` (api-contract §2): what `e2e/specs/editor-latency.e2e.ts` drives through `browser.execute`.
 * The contract's four methods (`ready`, `start`, `stop`, `frameInterval`) plus helpers the spec owns: `finish`,
 * `insert` (the programmatic fallback), `settled` and `fullscreen` (the native full-screen transition).
 */
import type { EditorView } from "prosemirror-view";
import { createPacer } from "./pace";
import { caretRatio, type LatencyPosition, placeCursor } from "./positions";
import { createRecorder, type PositionReport, type Recorder } from "./recorder";
import { afterPaint, measureFrameIntervals } from "./stats";

export type StartOptions = { spellcheck?: boolean };

export type HarveyLatency = {
  /** Resolves once the editor shows the document and has painted: the number of blocks, nested ones included. */
  ready(): Promise<{ blocks: number }>;
  /**
   * Puts the caret at `position`, focuses the editor, and starts recording inputs. `spellcheck: false` turns the native
   * spell check off on the editable region; `true` or absent removes the attribute (the app's state).
   */
  start(position: LatencyPosition, options?: StartOptions): void;
  /** Stops recording; the summary of the inputs since `start`. */
  stop(): PositionReport;
  /** Idle frame intervals (a throttled display shows a ~33 ms median). */
  frameInterval(): Promise<{ p50: number; p95: number }>;
  /**
   * Waits (in the page, so the spec makes one round trip) until every keystroke has painted, then stops: the summary
   * and where the caret is, as a fraction of the document, to check the keystrokes landed at the position.
   */
  finish(timeoutMs?: number): Promise<{ report: PositionReport; caret: number }>;
  /**
   * Fallback, after `start`: inserts `text` one character at a time through ProseMirror, each insertion timed, on the
   * schedule of `createPacer`.
   */
  insert(text: string, cadenceMs: number): Promise<void>;
  /** Settled native full-screen events seen since the page loaded, and the last state. */
  fullscreen(): { events: number; fullscreen: boolean | null };
  /**
   * After focus mode was entered: waits while the layer marks a requested transition (`data-fullscreen-transition`,
   * which FocusMode clears on the settled event or after its 2 s refusal rule). True when a settled event came after
   * `since` events.
   */
  settled(since: number, timeoutMs?: number): Promise<boolean>;
};

declare global {
  interface Window {
    __harveyLatency?: HarveyLatency;
  }
}

/** The ProseMirror view of the page's editor: tiptap keeps its editor on the editable element. */
export function findView(doc: Document = document): EditorView | null {
  const dom = doc.querySelector<HTMLElement>('[role="textbox"].ProseMirror');
  return (dom as unknown as { editor?: { view?: EditorView } } | null)?.editor?.view ?? null;
}

function countBlocks(view: EditorView): number {
  let blocks = 0;
  view.state.doc.descendants((node) => {
    if (node.type.name === "blockContainer") blocks++;
    return true;
  });
  return blocks;
}

const POLL_MS = 50;
/** The command's reply sets `data-fullscreen-transition`: give it this long to arrive before reading the attribute. */
const REPLY_GRACE_MS = 250;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export function createLatencyApi(getView: () => EditorView | null = findView): HarveyLatency & {
  onFullscreen(fullscreen: boolean): void;
} {
  let recorder: Recorder | null = null;
  let events = 0;
  let last: boolean | null = null;

  const view = (): EditorView => {
    const found = getView();
    if (!found) throw new Error("editor not mounted");
    return found;
  };
  const recorderOf = (v: EditorView) => {
    recorder ??= createRecorder(v.dom);
    return recorder;
  };

  return {
    async ready() {
      let found = getView();
      while (!found) {
        await sleep(POLL_MS);
        found = getView();
      }
      await afterPaint();
      return { blocks: countBlocks(found) };
    },
    start(position, options) {
      const v = view();
      // Set before the caret moves and the editor takes focus, so WebKit reads it from the first key.
      if (options?.spellcheck === false) v.dom.setAttribute("spellcheck", "false");
      else v.dom.removeAttribute("spellcheck");
      if (!placeCursor(v, position)) throw new Error(`no text block at ${position}`);
      recorderOf(v).start();
    },
    stop() {
      return recorderOf(view()).stop();
    },
    frameInterval: () => measureFrameIntervals(),
    async finish(timeoutMs = 10_000) {
      const v = view();
      const rec = recorderOf(v);
      const deadline = performance.now() + timeoutMs;
      while (rec.pending() > 0 && performance.now() < deadline) await sleep(POLL_MS);
      return { report: rec.stop(), caret: caretRatio(v) };
    },
    async insert(text, cadenceMs) {
      const v = view();
      const rec = recorderOf(v);
      const nextSlot = createPacer(cadenceMs);
      for (const char of text) {
        await nextSlot();
        await rec.measure(() => v.dispatch(v.state.tr.insertText(char)));
      }
    },
    fullscreen: () => ({ events, fullscreen: last }),
    async settled(since, timeoutMs = 4000) {
      const start = performance.now();
      await sleep(REPLY_GRACE_MS);
      while (document.querySelector("[data-fullscreen-transition]") && performance.now() - start < timeoutMs)
        await sleep(POLL_MS);
      return events > since;
    },
    onFullscreen(fullscreen) {
      events++;
      last = fullscreen;
    },
  };
}
