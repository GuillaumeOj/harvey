// Matters, made through the IPC of the main window, for a spec that needs them to exist, not their screens.

import { invoke } from "./ipc.ts";

interface NewMatter {
  readonly client_id: string;
  readonly title: string;
}

/** The main window is the current one. The matter has the default status, and the next reference. */
export async function createMatter(input: NewMatter): Promise<{ id: string; reference: string }> {
  const { id, reference } = await invoke<{ id: string; reference: string }>("matter_create", { input });
  return { id, reference };
}
