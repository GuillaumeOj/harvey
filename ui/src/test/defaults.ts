// What the app's pages call whatever they show, answered as an app at rest would: default settings, no data, nothing to
// remind of. A test states only what it is about, and leaves the rest to `defaultAnswer`. A command that is not here
// answers `undefined`: no catch-all, so that the console guard still names the next missing one that a query reads.
import { beforeEach } from "vitest";
import type {
  AboutInfo,
  BackupFile,
  ClientPage_Serialize,
  FocusFullscreenState,
  LoginItemStatus,
  MaintenanceState,
  RefValue_Serialize,
  SettingsValues_Serialize,
} from "@/bindings";
import { payload } from "@/features/dashboard/testing";
import { info, makeState } from "@/features/onboarding/testing";
import type { BackupStatus } from "@/lib/backup/status";
import { makeStatus } from "./backup";
import { EMPTY_PROFILE } from "./firm";

/** Every setting at its default value: a key that the answer lacks would leave its query without data. */
export const DEFAULT_SETTINGS = {
  "display.reference_only": true,
  "ui.sidebar_collapsed": false,
  "ui.settings_section": "general",
  "ui.table_sorts": {},
  "ui.prospects_view": "table",
  "contacts.person_identity_fields_enabled": false,
  "backup.interval_hours": 4,
  "backup.retention.all_hours": 48,
  "backup.retention.daily_days": 30,
  "backup.retention.monthly_months": 12,
} satisfies Required<SettingsValues_Serialize>;

const settings = (): SettingsValues_Serialize => structuredClone(DEFAULT_SETTINGS);
const maintenance = (): MaintenanceState => ({ active: false, restart_required: false });
const noValues = (): RefValue_Serialize[] => [];
const nothing = () => null;
// Kept between the reads of a test: new timestamps at every read would re-render what shows the status, as Rust's do
// not. Forgotten before the next one, which may have moved the clock.
let healthy: BackupStatus | undefined;
beforeEach(() => {
  healthy = undefined;
});
const status = (): BackupStatus => {
  healthy ??= makeStatus();
  return structuredClone(healthy);
};

/** By command name: the main window's wrappers (`main__…`) and the base commands of the settings window. */
export const DEFAULT_ANSWERS = {
  main__settings_get: settings,
  settings_get: settings,
  main__settings_update: nothing,
  settings_update: nothing,
  main__maintenance_status: maintenance,
  maintenance_status: maintenance,
  main__backup_status: status,
  backup_status: status,
  backup_list: (): BackupFile[] => [],
  main__ref_list: noValues,
  ref_list: noValues,
  firm_profile_get: () => ({ ...EMPTY_PROFILE }),
  settings_about: (): AboutInfo => ({
    version: "0.1.0",
    build_channel: "release",
    schema_version: 7,
    filevault: "active",
  }),
  settings_window_open: nothing,
  link_open: nothing,
  login_item_status: (): LoginItemStatus => "not_registered",
  /** No `harvey://` link is waiting. */
  navigation_take: nothing,
  /** The first run is over and nothing is left to remind of: the gate shows the app. */
  onboarding_state: () => makeState([info("welcome", "completed"), info("done", "completed")]),
  dashboard_get: () => payload(),
  client_list: (): ClientPage_Serialize => ({ rows: [], total: 0 }),
  window_focus_fullscreen: (): FocusFullscreenState => ({ fullscreen: false, transition: false }),
};

/** The default answer to `cmd`; `undefined` when there is none. */
export function defaultAnswer(cmd: string): unknown {
  return Object.hasOwn(DEFAULT_ANSWERS, cmd) ? DEFAULT_ANSWERS[cmd as keyof typeof DEFAULT_ANSWERS]() : undefined;
}
