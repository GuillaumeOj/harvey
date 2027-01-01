// The app's commands, called from the page as the UI calls them.

import { browser } from "@wdio/globals";

type Answer = { readonly value: unknown } | { readonly refusal: unknown };

function call(command: string, args: object): Promise<Answer> {
  return browser.execute(
    async (name, input) => {
      const tauri = (
        window as unknown as {
          __TAURI_INTERNALS__: { invoke: (command: string, args: object) => Promise<unknown> };
        }
      ).__TAURI_INTERNALS__;
      try {
        return { value: await tauri.invoke(name, input) };
      } catch (refusal) {
        return { refusal };
      }
    },
    command,
    args,
  );
}

/** Calls `command` from the current window. `null` once it has worked, or the `AppError` that it was refused with. */
export async function refusalOf(command: string, args: object): Promise<unknown> {
  const answer = await call(command, args);
  return "refusal" in answer ? answer.refusal : null;
}

/** Calls `command` from the current window and returns its answer. Throws with the `AppError` it was refused with. */
export async function invoke<T>(command: string, args: object): Promise<T> {
  const answer = await call(command, args);
  if ("refusal" in answer) throw new Error(`${command} was refused: ${JSON.stringify(answer.refusal)}`);
  return answer.value as T;
}
