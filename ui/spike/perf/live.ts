import type { EditorView } from "prosemirror-view";
import type { LatencyPosition, LatencyRow } from "../self-test/report";
import { cursorPosition } from "./positions";
import { afterNextPaint, summarise } from "./stats";

export type LiveLatency = {
  rows(): LatencyRow[];
  /** Keystrokes skipped because an IME composition was in progress (measured on its commit instead). */
  composing(): number;
  reset(): void;
  detach(): void;
};

const POSITIONS: readonly LatencyPosition[] = ["start", "middle", "end", "table"];

/**
 * Typing latency, keystroke → next paint (spec §2.9): `keydown` stamps the start, the `beforeinput` that follows
 * confirms the keystroke edits the document (input without a keydown, such as dictation, an IME commit or the emoji
 * picker, starts at its `beforeinput`), and the sample ends after the next paint (double requestAnimationFrame).
 */
export function attachLiveLatency(view: EditorView, onSample: () => void): LiveLatency {
  const root = view.dom;
  const samples = new Map<LatencyPosition, number[]>(POSITIONS.map((p) => [p, []]));
  let keydownAt: number | undefined;
  let composingKeys = 0;

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.isComposing || event.key === "Process") {
      composingKeys++;
      keydownAt = undefined;
      return;
    }
    keydownAt = event.timeStamp;
  };
  // A key that edits nothing (arrows, ⌘C, a shortcut handled on keydown) gets no beforeinput: forget its stamp on keyup
  // so a later input without a keydown (dictation, emoji picker, menu paste) is not timed from it.
  const onKeyUp = () => {
    keydownAt = undefined;
  };
  const onBeforeInput = (event: InputEvent) => {
    if (event.isComposing) return;
    const start = keydownAt ?? event.timeStamp;
    keydownAt = undefined;
    const position = cursorPosition(view);
    void afterNextPaint().then((end) => {
      samples.get(position)?.push(end - start);
      onSample();
    });
  };

  root.addEventListener("keydown", onKeyDown, true);
  root.addEventListener("keyup", onKeyUp, true);
  root.addEventListener("beforeinput", onBeforeInput, true);
  return {
    rows: () => POSITIONS.map((position) => ({ position, ...summarise(samples.get(position) ?? []) })),
    composing: () => composingKeys,
    reset() {
      for (const list of samples.values()) list.length = 0;
      composingKeys = 0;
      onSample();
    },
    detach() {
      root.removeEventListener("keydown", onKeyDown, true);
      root.removeEventListener("keyup", onKeyUp, true);
      root.removeEventListener("beforeinput", onBeforeInput, true);
    },
  };
}
