import { createContext, useContext } from "react";
import type { RefList, SettingsSection } from "@/bindings";

/** What the rows need to know about maintenance (spec decision 10). */
export interface MaintenanceContextValue {
  /** True while the database is in maintenance: every row control is disabled. */
  active: boolean;
  /** Only a restart of Harvey can end it (#66). */
  restartRequired?: boolean;
  /** A write answered `Maintenance` before the event came: show the banner anyway. */
  markActive: () => void;
}

export const MaintenanceContext = createContext<MaintenanceContextValue>({ active: false, markActive: () => {} });

export const useMaintenanceContext = (): MaintenanceContextValue => useContext(MaintenanceContext);

/** Shows another section from inside one, and gives its tab the focus; `list` is the one Listes de choix opens on. */
export type OpenSection = (section: SettingsSection, options?: { list?: RefList }) => void;

export const OpenSectionContext = createContext<OpenSection>(() => {});

export const useOpenSection = (): OpenSection => useContext(OpenSectionContext);
