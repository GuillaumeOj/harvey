import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAnnouncer } from "./announcer";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("announcer", () => {
  it("writes the message to the live region after a tick, and re-announces an identical one", () => {
    const region = document.createElement("div");
    const { announce } = createAnnouncer(region);
    announce("Titre 1");
    expect(region.textContent).toBe("");
    vi.advanceTimersByTime(60);
    expect(region.textContent).toBe("Titre 1");
    announce("Titre 1");
    expect(region.textContent).toBe("");
    vi.advanceTimersByTime(60);
    expect(region.textContent).toBe("Titre 1");
  });

  it("keeps only the latest message and stops writing once disposed", () => {
    const region = document.createElement("div");
    const announcer = createAnnouncer(region);
    announcer.announce("un");
    announcer.announce("deux");
    vi.advanceTimersByTime(60);
    expect(region.textContent).toBe("deux");
    announcer.announce("trois");
    announcer.dispose();
    vi.advanceTimersByTime(60);
    expect(region.textContent).toBe("");
    announcer.dispose();
  });
});
