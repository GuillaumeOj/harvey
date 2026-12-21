/**
 * `window.__harveyLatency` (api-contract §2): what `e2e/specs/editor-latency.e2e.ts` drives through `browser.execute`.
 * The contract's four methods (`ready`, `start`, `stop`, `frameInterval`) plus helpers the spec owns: `pending`,
 * `caret`, `insert` (the programmatic fallback) and `fullscreen` (the settled native full-screen events).
 */
import type { EditorView } from "prosemirror-view";
import { caretRatio, type LatencyPosition, placeCursor } from "./positions";
import { createRecorder, type PositionReport, type Recorder } from "./recorder";
import { afterPaint, measureFrameIntervals, randomDelay } from "./stats";

export type HarveyLatency = {
  /** Resolves once the editor shows the document and has painted: the number of blocks, nested ones included. */
  ready(): Promise<{ blocks: number }>;
  /** Puts the caret at `position`, focuses the editor, and starts recording keystrokes. */
  start(position: LatencyPosition): void;
  /** Stops recording; the summary of the keystrokes since `start`. */
  stop(): PositionReport;
  /** Idle frame intervals (a throttled display shows a ~33 ms median). */
  frameInterval(): Promise<{ p50: number; p95: number }>;
  /** Samples still waiting for their paint: wait for 0 before `stop`. */
  pending(): number;
  /** The caret as a fraction of the document, to check the keystrokes landed at the position. */
  caret(): number;
  /** Fallback: inserts `text` one character at a time through ProseMirror, each insertion timed, after `start`. */
  insert(text: string): Promise<void>;
  /** Settled native full-screen events seen since the page loaded, and the last state. */
  fullscreen(): { events: number; fullscreen: boolean | null };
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
        await new Promise((resolve) => setTimeout(resolve, POLL_MS));
        found = getView();
      }
      await afterPaint();
      return { blocks: countBlocks(found) };
    },
    start(position) {
      const v = view();
      if (!placeCursor(v, position)) throw new Error(`no text block at ${position}`);
      recorderOf(v).start();
    },
    stop() {
      return recorderOf(view()).stop();
    },
    frameInterval: () => measureFrameIntervals(),
    pending: () => recorder?.pending() ?? 0,
    caret: () => caretRatio(view()),
    async insert(text) {
      const v = view();
      const rec = recorderOf(v);
      for (const char of text) {
        await randomDelay();
        await rec.measure(() => v.dispatch(v.state.tr.insertText(char)));
      }
    },
    fullscreen: () => ({ events, fullscreen: last }),
    onFullscreen(fullscreen) {
      events++;
      last = fullscreen;
    },
  };
}
