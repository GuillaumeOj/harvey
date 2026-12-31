import { IpcError } from "@/lib/ipc";

/** « Cet élément a été modifié entre-temps. »: what was typed stays, and submitting again writes over what is stored. */
export const conflictError = () => new IpcError({ kind: "conflict", key: "conflict.stale" });
