import { createContext, useContext } from "react";

export { AnnounceContext, useAnnounce } from "@/components/ui-kit/announce";

/** What the rows need to know about maintenance (spec decision 10). */
export interface MaintenanceContextValue {
  /** True while the database is in maintenance: every row control is disabled. */
  active: boolean;
  /** Only a restart of Harvey can end it (#66). */
  restartRequired?: boolean;
  /** A write answered `Maintenance` before the event came: show the banner anyway. */
  markActive: () => void;
}

export const MaintenanceContext = createContext<MaintenanceContextValue>({
  active: false,
  markActive: () => {},
});

export const useMaintenanceContext = (): MaintenanceContextValue => useContext(MaintenanceContext);
