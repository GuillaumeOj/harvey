import { QueryClient } from "@tanstack/react-query";
import { IpcError } from "@/lib/ipc";

const MAX_RETRIES = 3;

/** Retry only transient failures: storage hiccups and maintenance windows, at most 3 times. */
export function shouldRetry(failureCount: number, error: unknown): boolean {
  return (
    failureCount < MAX_RETRIES &&
    error instanceof IpcError &&
    (error.error.kind === "storage" || error.error.kind === "maintenance")
  );
}

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      // The data is local (IPC): the webview's `navigator.onLine` says nothing about it, so never pause on "offline".
      queries: { staleTime: 30_000, refetchOnWindowFocus: false, retry: shouldRetry, networkMode: "always" },
      mutations: { networkMode: "always" },
    },
  });
}
