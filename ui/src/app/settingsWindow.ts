import { commands, unwrap } from "@/lib/ipc";

/** Opens the settings window, or brings it to front if it is open (single instance, decided in Rust). */
export function openSettings(): void {
  // A failure to build the window has nowhere useful to show in the main window; the next attempt retries.
  void unwrap(commands.settingsWindowOpen(null)).catch(() => {});
}
