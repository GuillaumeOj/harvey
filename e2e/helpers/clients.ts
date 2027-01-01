// Clients, made through the IPC of the main window: their screens do not exist yet.

import { refusalOf } from "./ipc.ts";

type NewClient = { readonly stage: "prospect" | "client" } & (
  | { readonly person_id: string }
  | { readonly company_id: string }
);

/** The main window is the current one. */
export async function createClient(client: NewClient): Promise<void> {
  const refusal = await refusalOf("client_create", { input: client });
  if (refusal !== null) throw new Error(`client_create was refused: ${JSON.stringify(refusal)}`);
}
