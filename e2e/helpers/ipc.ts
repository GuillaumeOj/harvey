// The app's commands, called from the page as the UI calls them.

import { browser } from "@wdio/globals";

/** Calls `command` from the current window. `null` once it has worked, or the `AppError` that it was refused with. */
export function refusalOf(command: string, args: object): Promise<unknown> {
  return browser.execute(
    async (name, input) => {
      const tauri = (
        window as unknown as {
          __TAURI_INTERNALS__: { invoke: (command: string, args: object) => Promise<unknown> };
        }
      ).__TAURI_INTERNALS__;
      try {
        await tauri.invoke(name, input);
        return null;
      } catch (error) {
        return error;
      }
    },
    command,
    args,
  );
}
