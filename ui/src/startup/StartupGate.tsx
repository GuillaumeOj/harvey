import type { ReactNode } from "react";
import { useEffect, useState } from "react";
import { useBackupRefresh } from "@/lib/backup/status";
import { commands, IpcError, unwrap } from "@/lib/ipc";
import { useEntityChangedInvalidation } from "@/lib/query/entityEvents";
import { ErrorScreen } from "@/startup/ErrorScreen";
import { LoadingScreen } from "@/startup/LoadingScreen";

/** Nothing is drawn for this long, so a fast launch never flashes the loading screen. */
export const LOADING_DELAY_MS = 300;
/** Once shown, the loading screen stays at least this long before the app replaces it. */
export const LOADING_MIN_MS = 400;

type Gate = { state: "pending" } | { state: "loading" } | { state: "error"; kind: string } | { state: "ready" };

/** « Quitter » of a full-window screen. */
export function quit(): void {
  // If closing fails the screen stays as it is: no second error.
  void commands.appQuit().catch(() => {});
}

/** Mounts the invalidation hooks once the app is ready, under the `QueryClientProvider`. */
function Ready({ children }: { children: ReactNode }) {
  useBackupRefresh();
  useEntityChangedInvalidation();
  return children;
}

/** Calls `app_ready` and shows nothing, the loading screen, the blocking error or the app. */
export function StartupGate({ children }: { children: ReactNode }) {
  const [gate, setGate] = useState<Gate>({ state: "pending" });

  useEffect(() => {
    let active = true;
    let shownAt: number | null = null;
    let readyTimer: ReturnType<typeof setTimeout> | undefined;

    const loadingTimer = setTimeout(() => {
      shownAt = Date.now();
      setGate((g) => (g.state === "pending" ? { state: "loading" } : g));
    }, LOADING_DELAY_MS);

    unwrap(commands.appReady()).then(
      () => {
        if (!active) return;
        clearTimeout(loadingTimer);
        const wait = shownAt === null ? 0 : Math.max(0, LOADING_MIN_MS - (Date.now() - shownAt));
        if (wait === 0) setGate({ state: "ready" });
        else readyTimer = setTimeout(() => active && setGate({ state: "ready" }), wait);
      },
      (e: unknown) => {
        if (!active) return;
        clearTimeout(loadingTimer);
        setGate({ state: "error", kind: e instanceof IpcError ? e.error.kind : "internal" });
      },
    );

    return () => {
      active = false;
      clearTimeout(loadingTimer);
      clearTimeout(readyTimer);
    };
  }, []);

  switch (gate.state) {
    case "pending":
      return <div className="min-h-screen w-full bg-background" />;
    case "loading":
      return <LoadingScreen />;
    case "error":
      return <ErrorScreen kind={gate.kind} onQuit={quit} />;
    case "ready":
      return <Ready>{children}</Ready>;
  }
}
