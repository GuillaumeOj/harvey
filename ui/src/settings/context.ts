import { createContext, useContext } from "react";

/** What the rows need to know about maintenance (spec decision 10). */
export interface MaintenanceContextValue {
  /** True while the database is in maintenance: every row control is disabled. */
  active: boolean;
  /** A write answered `Maintenance` before the event came: show the banner anyway. */
  markActive: () => void;
}

export const MaintenanceContext = createContext<MaintenanceContextValue>({ active: false, markActive: () => {} });

export const useMaintenanceContext = (): MaintenanceContextValue => useContext(MaintenanceContext);

/** Posts a message to the window's one polite live region (« Langue : enregistré », ux §3.2). */
export const AnnounceContext = createContext<(message: string) => void>(() => {});

export const useAnnounce = (): ((message: string) => void) => useContext(AnnounceContext);
