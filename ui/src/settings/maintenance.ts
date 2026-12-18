import { useEffect, useState } from "react";
import { commands, events, listenWhileActive, unwrap } from "@/lib/ipc";

/** How long the « Maintenance terminée » banner stays (ux §6.3). */
export const ENDED_BANNER_MS = 4000;

/** While the banner is on, the state is read again this often. */
export const RECHECK_MS = 2000;

export type MaintenancePhase = "off" | "on" | "ended";

/**
 * The maintenance state of the database: `maintenance_status` at mount, then `maintenance-changed`. `ended` is the
 * success banner's phase, 4 s after an `on`. A failed `maintenance_status` is silent: the banner assumes inactive, and
 * a write answering `Maintenance` calls `markActive`.
 */
export function useMaintenance(): { phase: MaintenancePhase; markActive: () => void } {
  const [phase, setPhase] = useState<MaintenancePhase>("off");

  useEffect(() => {
    let alive = true;
    const apply = (active: boolean) => setPhase((prev) => (active ? "on" : prev === "on" ? "ended" : prev));
    const off = listenWhileActive(
      events.maintenanceChanged,
      "maintenance_changed",
      ({ active }) => apply(active),
      () => {
        // Events sent before the listener was live are lost: read the state once it is.
        unwrap(commands.maintenanceStatus()).then(
          ({ active }) => alive && apply(active),
          () => {},
        );
      },
    );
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
        ({ active }) => active || setPhase((prev) => (prev === "on" ? "ended" : prev)),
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

  return { phase, markActive: () => setPhase("on") };
}
