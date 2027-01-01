import type { Query } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import type { IpcError } from "@/lib/ipc";
import { useMaintenanceContext } from "./context";

/** Whether a failed read goes to the section's error block. `Maintenance` does not: the banner covers it (ux §6.5). */
export const showsErrorBlock = (error: IpcError): boolean => error.error.kind !== "maintenance";

/** `throwOnError` of a form: a failed first read shows the error block, a later one keeps what was typed. */
export const throwFirstRead = <T>(error: IpcError, query: Query<T, IpcError>): boolean =>
  query.state.data === undefined && showsErrorBlock(error);

/**
 * A read refused with `Maintenance` raises the banner (the event may not have come yet). The banner then re-checks the
 * state until it ends and refetches what failed. The section keeps its loading state meanwhile. A slow reply is never
 * an error: the commands wait for startup, and a migration can take a long time.
 */
export function useReportMaintenanceRead(error: IpcError | null): void {
  const { markActive } = useMaintenanceContext();
  // By error: a read refused twice may show no render between the two, and one kept by its query is reported once.
  useEffect(() => {
    if (error?.error.kind === "maintenance") markActive();
  }, [error, markActive]);
}

/**
 * For a part that shows its own read errors: the error in place of what the query could not read, kept until it has an
 * answer. `Maintenance` raises the banner instead. The query itself forgets its
 * error while it reads again: the message would give way to the loading state, and « Réessayer » would lose the focus.
 */
export function useReadError({ data, error }: { data: unknown; error: IpcError | null }): IpcError | null {
  useReportMaintenanceRead(error);
  const kept = useRef<IpcError | null>(null);
  if (error) kept.current = showsErrorBlock(error) ? error : null;
  else if (data !== undefined) kept.current = null;
  return kept.current;
}
