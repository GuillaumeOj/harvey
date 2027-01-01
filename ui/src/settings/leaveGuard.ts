import { createContext, useContext, useEffect, useRef } from "react";

/** What a section puts between the user and the way out (numbering-ux.md §6). */
export interface LeaveGuard {
  /** There is something to lose: `ask` is called before leaving, and the window is not closed without it. */
  unsaved: boolean;
  /** Resolves to whether to go on. `focusTab` gives the focus to the tab of the section, which stays. */
  ask: (focusTab: () => void) => Promise<boolean>;
}

/** Registers the guard of the section on screen; returns its removal. */
export const LeaveGuardContext = createContext<(guard: LeaveGuard) => () => void>(() => () => {});

/**
 * Holds every way out of the section while it has `unsaved` changes. With `confirming` alone, a question of the section
 * is open: what is asked for meanwhile waits for its answer.
 */
export function useLeaveGuard(
  { unsaved, confirming }: { unsaved: boolean; confirming: boolean },
  ask: LeaveGuard["ask"],
): void {
  const register = useContext(LeaveGuardContext);
  const latest = useRef(ask);
  useEffect(() => {
    latest.current = ask;
  });
  const active = unsaved || confirming;
  useEffect(
    () => (active ? register({ unsaved, ask: (focusTab) => latest.current(focusTab) }) : undefined),
    [active, unsaved, register],
  );
}
