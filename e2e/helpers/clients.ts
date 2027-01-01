// Clients, made through the IPC of the main window: their screens do not exist yet.

import { browser } from "@wdio/globals";

export type NewClient = { readonly stage: "prospect" | "client" } & (
  | { readonly person_id: string }
  | { readonly company_id: string }
);

/** `client_create`, as the UI would call it. The main window is the current one. */
export async function createClient(client: NewClient): Promise<void> {
  const refusal = await browser.execute(async (input) => {
    const tauri = (
      window as unknown as {
        __TAURI_INTERNALS__: { invoke: (command: string, args: object) => Promise<unknown> };
      }
    ).__TAURI_INTERNALS__;
    try {
      await tauri.invoke("client_create", { input });
      return null;
    } catch (error) {
      return JSON.stringify(error) ?? String(error);
    }
  }, client);
  if (refusal !== null) throw new Error(`client_create was refused: ${refusal}`);
}
