import { useEffect, useState } from "react";
import { IpcError } from "@/lib/ipc";

/** After this long still loading, a section shows its error state (ux §6.4). */
export const LOADING_DEADLINE_MS = 8000;

/** Whether a failed read goes to the section's error block. `Maintenance` does not: the banner covers it (ux §6.5). */
export const showsErrorBlock = (error: IpcError): boolean => error.error.kind !== "maintenance";

/** Throws `Internal` (caught by the section's error boundary) once `pending` has lasted `LOADING_DEADLINE_MS`. */
export function useLoadingDeadline(pending: boolean): void {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    if (!pending) {
      setExpired(false);
      return;
    }
    const timer = setTimeout(() => setExpired(true), LOADING_DEADLINE_MS);
    return () => clearTimeout(timer);
  }, [pending]);
  if (expired) throw new IpcError({ kind: "internal" });
}
