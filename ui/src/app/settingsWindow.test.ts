import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { afterEach, describe, expect, it, vi } from "vitest";
import { openSettings } from "./settingsWindow";

afterEach(() => clearMocks());

describe("openSettings", () => {
  it("asks Rust to open or focus the settings window", async () => {
    const cmd = vi.fn();
    mockIPC((name) => {
      cmd(name);
      return null;
    });
    openSettings();
    await vi.waitFor(() => expect(cmd).toHaveBeenCalledWith("settings_window_open"));
  });

  it("passes the section to open at, or null", async () => {
    const args = vi.fn();
    mockIPC((name, payload) => {
      if (name === "settings_window_open") args(payload);
      return null;
    });
    openSettings("general");
    openSettings();
    await vi.waitFor(() => expect(args).toHaveBeenCalledTimes(2));
    expect(args).toHaveBeenNthCalledWith(1, { section: "general" });
    expect(args).toHaveBeenNthCalledWith(2, { section: null });
  });

  it("does not throw when the window cannot be built", async () => {
    const seen = vi.fn();
    mockIPC((name) => {
      seen(name);
      throw { kind: "internal" };
    });
    expect(() => openSettings()).not.toThrow();
    await vi.waitFor(() => expect(seen).toHaveBeenCalled());
  });
});
