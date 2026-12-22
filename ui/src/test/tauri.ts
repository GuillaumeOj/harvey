import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup } from "@testing-library/react";
import { vi } from "vitest";

/**
 * Unmounts, lets the pending `listen()` registrations settle, then clears the Tauri mocks. Clearing first would
 * remove the event-plugin internals before a late registration resolves, and its `unlisten()` would then throw.
 */
export async function teardownTauriMocks(): Promise<void> {
  vi.useRealTimers(); // a test left on fake timers would hang the wait below
  cleanup();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
}
