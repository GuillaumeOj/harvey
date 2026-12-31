import { useEffect, useRef } from "react";
import type { IpcError } from "@/lib/ipc";
import { useMaintenanceContext } from "./context";

/** Whether a failed read goes to the section's error block. `Maintenance` does not: the banner covers it (ux §6.5). */
export const showsErrorBlock = (error: IpcError): boolean => error.error.kind !== "maintenance";

/**
 * A read refused with `Maintenance` raises the banner (the event may not have come yet). The banner then re-checks the
 * state until it ends and refetches what failed. The section keeps its loading state meanwhile. A slow reply is never
 * an error: the commands wait for startup, and a migration can take a long time.
 */
export function useReportMaintenanceRead(error: IpcError | null): void {
  const { markActive } = useMaintenanceContext();
  const refused = error?.error.kind === "maintenance";
  useEffect(() => {
    if (refused) markActive();
  }, [refused, markActive]);
}

/**
 * The error to show in place of what a query could not read, kept until it has an answer. The query itself forgets its
 * error while it reads again: the message would give way to the loading state, and « Réessayer » would lose the focus.
 */
export function useKeptReadError({ data, error }: { data: unknown; error: IpcError | null }): IpcError | null {
  const kept = useRef<IpcError | null>(null);
  if (error) kept.current = showsErrorBlock(error) ? error : null;
  else if (data !== undefined) kept.current = null;
  return kept.current;
}
