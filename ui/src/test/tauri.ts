import { clearMocks } from "@tauri-apps/api/mocks";
import { cleanup } from "@testing-library/react";
import { vi } from "vitest";

/** To call before a teardown touches a store or a mock: a page still mounted would update outside `act`. */
export function unmount(): void {
  vi.useRealTimers(); // a test left on fake timers would hang a wait of the teardown
  cleanup();
}

/**
 * Unmounts, lets the pending `listen()` registrations settle, then clears the Tauri mocks. Clearing first would
 * remove the event-plugin internals before a late registration resolves, and its `unlisten()` would then throw.
 */
export async function teardownTauriMocks(): Promise<void> {
  unmount();
  await new Promise((resolve) => setTimeout(resolve, 0));
  clearMocks();
}
