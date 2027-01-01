// Clients, made through the IPC of the main window, for a spec that needs them to exist, not their screens.

import { invoke } from "./ipc.ts";

type NewClient = { readonly stage: "prospect" | "client" } & (
  | { readonly person_id: string }
  | { readonly company_id: string }
);

/** The main window is the current one. Returns the new id. */
export async function createClient(client: NewClient): Promise<string> {
  const { id } = await invoke<{ id: string }>("client_create", { input: client });
  return id;
}
