import { useCallback, useEffect, useState } from "react";
import { commands, events, listenWhileActive, type MaintenanceState, unwrap } from "@/lib/ipc";

/** How long the « Maintenance terminée » banner stays (ux §6.3). */
export const ENDED_BANNER_MS = 4000;

/** While the banner is on, the state is read again this often. */
export const RECHECK_MS = 2000;

export type MaintenancePhase = "off" | "on" | "ended";

/** `restart_required`: only a restart of Harvey can end it, so « Maintenance terminée » never comes (#66). */
export interface Maintenance {
  phase: MaintenancePhase;
  restartRequired: boolean;
  markActive: () => void;
}

/**
 * The maintenance state of the database: `maintenance_status` at mount, then `maintenance-changed`. `ended` is the
 * success banner's phase, 4 s after an `on`. A failed `maintenance_status` is silent: the banner assumes inactive, and
 * a write answering `Maintenance` calls `markActive`.
 */
export function useMaintenance(): Maintenance {
  const [phase, setPhase] = useState<MaintenancePhase>("off");
  const [restartRequired, setRestartRequired] = useState(false);

  useEffect(() => {
    let alive = true;
    const apply = ({ active, restart_required }: MaintenanceState) => {
      setPhase((prev) => (active ? "on" : prev === "on" ? "ended" : prev));
      setRestartRequired(restart_required);
    };
    const off = listenWhileActive(events.maintenanceChanged, "maintenance_changed", apply, () => {
      // Events sent before the listener was live are lost: read the state once it is.
      unwrap(commands.maintenanceStatus()).then(
        (state) => alive && apply(state),
        () => {},
      );
    });
    return () => {
      alive = false;
      off();
    };
  }, []);

  // A write refused with `Maintenance` can switch the banner on before any event: until the state reads inactive
  // again, check it every 2 s and when the window gets focus so the banner cannot outlive the maintenance if the event never comes.
  useEffect(() => {
    if (phase !== "on") return;
    const check = () =>
      unwrap(commands.maintenanceStatus()).then(
        ({ active, restart_required }) => {
          setRestartRequired(restart_required);
          if (!active) setPhase((prev) => (prev === "on" ? "ended" : prev));
        },
        () => {},
      );
    const timer = setInterval(check, RECHECK_MS);
    window.addEventListener("focus", check);
    return () => {
      clearInterval(timer);
      window.removeEventListener("focus", check);
    };
  }, [phase]);

  useEffect(() => {
    if (phase !== "ended") return;
    const timer = setTimeout(() => setPhase("off"), ENDED_BANNER_MS);
    return () => clearTimeout(timer);
  }, [phase]);

  // Always the same function: `useReportMaintenanceRead` would else call it again at each render, and a refusal from
  // before the end, kept by its query until the next answer, would bring the banner back.
  const markActive = useCallback(() => setPhase("on"), []);
  return { phase, restartRequired, markActive };
}
