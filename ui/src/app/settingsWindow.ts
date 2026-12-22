import type { SettingsSection } from "@/bindings";
import { commands, unwrap } from "@/lib/ipc";

/**
 * Opens the settings window, or brings it to front if it is open (single instance, decided in Rust), at `section`
 * when given (the onboarding's done step and reminder; the window selects it, spec 11).
 */
export function openSettings(section: SettingsSection | null = null): void {
  // A failure to build the window has nowhere useful to show in the main window; the next attempt retries.
  void unwrap(commands.settingsWindowOpen(section)).catch(() => {});
}
