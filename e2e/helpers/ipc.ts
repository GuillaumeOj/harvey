// The app's commands, called from the page as the UI calls them.

import { browser } from "@wdio/globals";

type Answer = { readonly value: unknown } | { readonly refusal: unknown };

/** What to look for in an answer that is too big to bring back at each poll. */
interface Probe {
  readonly field: string;
  readonly text: string;
}

function call(command: string, args: object, probe: Probe | null = null): Promise<Answer> {
  return browser.execute(
    async (name, input, wanted) => {
      const tauri = (
        window as unknown as {
          __TAURI_INTERNALS__: { invoke: (command: string, args: object) => Promise<unknown> };
        }
      ).__TAURI_INTERNALS__;
      try {
        const value = await tauri.invoke(name, input);
        if (wanted === null) return { value };
        const field = JSON.stringify((value as Record<string, unknown>)[wanted.field]) ?? "";
        // Without its quotes: a part of a longer text will do.
        return { value: field.includes(JSON.stringify(wanted.text).slice(1, -1)) };
      } catch (refusal) {
        return { refusal };
      }
    },
    command,
    args,
    probe,
  );
}

function unwrapped<T>(command: string, answer: Answer): T {
  if ("refusal" in answer) throw new Error(`${command} was refused: ${JSON.stringify(answer.refusal)}`);
  return answer.value as T;
}

/** Calls `command` from the current window. `null` once it has worked, or the `AppError` that it was refused with. */
export async function refusalOf(command: string, args: object): Promise<unknown> {
  const answer = await call(command, args);
  return "refusal" in answer ? answer.refusal : null;
}

/** Calls `command` from the current window and returns its answer. Throws with the `AppError` it was refused with. */
export async function invoke<T>(command: string, args: object): Promise<T> {
  return unwrapped<T>(command, await call(command, args));
}

/** Whether `field` of the answer of `command` holds `text`, in one piece. The answer itself stays in the page. */
export async function answerHolds(command: string, args: object, field: string, text: string): Promise<boolean> {
  return unwrapped<boolean>(command, await call(command, args, { field, text }));
}
