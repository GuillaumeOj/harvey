import { type SerialisableBlock, toJson, toPlainText } from "./serialise";

export const AUTOSAVE_DELAY_MS = 800;

export type AutosaveSnapshot = {
  json: string;
  text: string;
  jsonBytes: number;
  textBytes: number;
  serialiseMs: number;
  savedAt: number;
  /** Saves so far, this one included. */
  runs: number;
};

export type Autosave = {
  /** Call on every document change: (re)starts the debounce. */
  schedule(): void;
  /** Serialises now if a save is pending. */
  flush(): void;
  cancel(): void;
  readonly runs: number;
  readonly durations: readonly number[];
  readonly last: AutosaveSnapshot | undefined;
};

const encoder = new TextEncoder();

/**
 * Simulated autosave (spec §2.7): debounced, serialises JSON + plain text and keeps them in memory. No IPC.
 * Runs during every check so IME composition is exercised under autosave.
 */
export function createAutosave(
  read: () => readonly SerialisableBlock[],
  onSaved: (snapshot: AutosaveSnapshot) => void,
  delayMs = AUTOSAVE_DELAY_MS,
): Autosave {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let last: AutosaveSnapshot | undefined;
  const durations: number[] = [];

  const save = () => {
    timer = undefined;
    const start = performance.now();
    const blocks = read();
    const json = toJson(blocks);
    const text = toPlainText(blocks);
    const serialiseMs = performance.now() - start;
    durations.push(serialiseMs);
    last = {
      json,
      text,
      jsonBytes: encoder.encode(json).byteLength,
      textBytes: encoder.encode(text).byteLength,
      serialiseMs,
      savedAt: Date.now(),
      runs: durations.length,
    };
    onSaved(last);
  };

  return {
    schedule() {
      if (timer !== undefined) clearTimeout(timer);
      timer = setTimeout(save, delayMs);
    },
    flush() {
      if (timer === undefined) return;
      clearTimeout(timer);
      save();
    },
    cancel() {
      if (timer !== undefined) clearTimeout(timer);
      timer = undefined;
    },
    get runs() {
      return durations.length;
    },
    get durations() {
      return durations;
    },
    get last() {
      return last;
    },
  };
}
