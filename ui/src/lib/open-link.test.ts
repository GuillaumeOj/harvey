import { describe, expect, it, vi } from "vitest";
import { openLink } from "./open-link";

describe("openLink (stub until #48)", () => {
  it("resolves for allowed and refused URLs, never navigates, never opens a window, never logs", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const logs = (["log", "info", "warn", "error", "debug"] as const).map((name) =>
      vi.spyOn(console, name).mockImplementation(() => {}),
    );
    const before = window.location.href;
    try {
      await expect(openLink("https://exemple.test/dossier")).resolves.toBeUndefined();
      await expect(openLink("javascript:alert(1)")).resolves.toBeUndefined();
      await expect(openLink("")).resolves.toBeUndefined();
      expect(open).not.toHaveBeenCalled();
      for (const log of logs) expect(log).not.toHaveBeenCalled();
      expect(window.location.href).toBe(before);
    } finally {
      open.mockRestore();
      for (const log of logs) log.mockRestore();
    }
  });
});
