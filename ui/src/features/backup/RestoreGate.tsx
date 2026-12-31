import { useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useEffectEvent, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { MaintenanceState } from "@/bindings";
import { discardAutosaves, holdAutosaves } from "@/components/editor/autosave/registry";
import { toast } from "@/components/ui-kit";
import { t } from "@/i18n";
import { useBackupCommands } from "@/lib/backup/commands";
import { databaseReplaced } from "@/lib/databaseReplaced";
import { currentFocus, focusMainHeading } from "@/lib/focus";
import { events, listenWhileActive, unwrap } from "@/lib/ipc";
import { RestoreScreen } from "./RestoreScreen";

/** The screen stays at least this long, so a fast restore does not flash. */
export const RESTORE_MIN_MS = 600;
/** While the screen is up, the state is read again this often: the end event may be lost. */
export const RECHECK_MS = 2000;

type Phase = "off" | "running" | "restart";
/** `unknown`: the maintenance is over and no event said how it ended. */
type Outcome = "restored" | "failed" | "unknown";
interface Left {
  outcome: Outcome;
  /** The app was built again: there is no focus to give back. */
  fresh: boolean;
  returnTo: HTMLElement | null;
}

/**
 * Covers the main window while a restore replaces the database, then starts the app afresh on the restored data (#66 spec
 * decisions 23 and 24). Above the onboarding and the router, under the `StartupGate`.
 *
 * - `maintenance_changed { active: true }`: the screen, and every autosave held.
 * - `backup_restored`: pending texts dropped without a save, the app unmounted, the query cache emptied, the dashboard.
 *   It comes before the end, so nothing typed for the old database is left when saving is possible again.
 * - `maintenance_changed { active: false }`: the screen leaves. Without `backup_restored` before it the restore failed:
 *   the same page is still there and the held texts are saved.
 * - `restart_required`: the screen says to reopen Harvey, until it quits.
 *
 * An end that no event announced is found by asking. How it ended is then unknown, so the app starts afresh: losing the
 * last second of typing is better than writing it into another database.
 */
export function RestoreGate({ children, onFreshStart }: { children: ReactNode; onFreshStart: () => void }) {
  const client = useQueryClient();
  const { maintenanceStatus } = useBackupCommands();
  const [phase, setPhase] = useState<Phase>("off");
  const [mounted, setMounted] = useState(true);
  const left = useRef<Left | null>(null);

  const startAfresh = useEffectEvent(() => {
    // Before the unmount: editors flush as they go.
    discardAutosaves();
    toast.clear();
    databaseReplaced();
    // Gone before the cache is: a mounted page would be left with queries the cache no longer has.
    flushSync(() => setMounted(false));
    client.clear();
    onFreshStart();
  });

  useEffect(() => {
    let alive = true;
    let current: Phase = "off";
    let shownAt = 0;
    let restored = false;
    // The window opened during the maintenance: what it loaded meanwhile failed, whatever the outcome.
    let openedDuring = false;
    // Counts the events: an answer asked for before the last one is out of date.
    let seq = 0;
    let quietSince: number | null = null;
    let returnTo: HTMLElement | null = null;
    let poll: ReturnType<typeof setInterval> | undefined;
    let endTimer: ReturnType<typeof setTimeout> | undefined;

    const cancelEnd = () => {
      clearTimeout(endTimer);
      endTimer = undefined;
      quietSince = null;
    };

    const show = (next: "running" | "restart") => {
      cancelEnd();
      if (current === "off") {
        shownAt = Date.now();
        returnTo = currentFocus();
        holdAutosaves(true);
        poll = setInterval(check, RECHECK_MS);
      }
      if (next === "restart") clearInterval(poll);
      current = next;
      setPhase(next);
    };

    const leave = (outcome: Outcome) => {
      cancelEnd();
      clearInterval(poll);
      const fresh = restored || outcome === "unknown" || openedDuring;
      // `backup_restored` already did it.
      if (fresh && !restored) startAfresh();
      left.current = { outcome, fresh, returnTo };
      // The effect lives as long as the window: it must not keep the old page's DOM.
      returnTo = null;
      current = "off";
      restored = false;
      openedDuring = false;
      holdAutosaves(false);
      setMounted(true);
      setPhase("off");
    };

    const end = (outcome: Outcome) => {
      if (endTimer !== undefined) return;
      endTimer = setTimeout(() => leave(outcome), Math.max(0, RESTORE_MIN_MS - (Date.now() - shownAt)));
    };

    const apply = ({ active, restart_required }: MaintenanceState) => {
      if (current === "restart") return;
      if (restart_required) show("restart");
      else if (active) {
        restored = false;
        show("running");
      } else if (current === "running") end(restored ? "restored" : "failed");
    };

    function check() {
      if (current !== "running" || endTimer !== undefined) return;
      const asked = seq;
      unwrap(maintenanceStatus()).then(
        (state) => {
          if (!alive || asked !== seq || current !== "running") return;
          if (state.active) {
            quietSince = null;
            if (state.restart_required) apply(state);
          } else if (restored) end("restored");
          // The maintenance ends just before its events are sent: give them time to come.
          else if (quietSince === null) quietSince = Date.now();
          else if (Date.now() - quietSince >= RECHECK_MS) end("unknown");
        },
        () => {},
      );
    }

    const readFirst = () => {
      unwrap(maintenanceStatus()).then(
        (state) => {
          if (!alive || seq > 0 || !state.active) return;
          openedDuring = true;
          apply(state);
        },
        () => {},
      );
    };

    const offRestored = listenWhileActive(events.backupRestored, "backup_restored", () => {
      seq += 1;
      if (current === "restart") return;
      show("running");
      restored = true;
      startAfresh();
    });
    const offMaintenance = listenWhileActive(
      events.maintenanceChanged,
      "maintenance_changed",
      (state) => {
        seq += 1;
        apply(state);
      },
      // Events sent before the listener was live are lost: read the state once it is, or if it never will be.
      readFirst,
      readFirst,
    );
    window.addEventListener("focus", check);
    return () => {
      alive = false;
      offRestored();
      offMaintenance();
      window.removeEventListener("focus", check);
      clearInterval(poll);
      clearTimeout(endTimer);
      if (current !== "off") holdAutosaves(false);
    };
  }, [maintenanceStatus]);

  // Once the screen has left the document: the focus, then the toast.
  useEffect(() => {
    const how = left.current;
    if (phase !== "off" || !how) return;
    left.current = null;
    if (!how.fresh && how.returnTo?.isConnected) how.returnTo.focus();
    if (how.fresh || document.activeElement !== how.returnTo) focusMainHeading();
    if (how.outcome === "restored") toast.success(t("backup.toast.restored"));
    if (how.outcome === "failed") toast.error(t("backup.toast.restore_failed"));
  }, [phase]);

  return (
    <>
      {mounted && children}
      {phase !== "off" && <RestoreScreen restart={phase === "restart"} />}
    </>
  );
}
