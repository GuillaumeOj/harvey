import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAutosave } from "./autosave";
import type { SerialisableBlock } from "./serialise";

const doc: SerialisableBlock[] = [{ type: "paragraph", content: [{ type: "text", text: "été", styles: {} }] }];

describe("createAutosave", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("saves once, 800 ms after the last change, with byte sizes", () => {
    const saved = vi.fn();
    const autosave = createAutosave(() => doc, saved);
    autosave.schedule();
    vi.advanceTimersByTime(500);
    autosave.schedule();
    vi.advanceTimersByTime(799);
    expect(saved).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(saved).toHaveBeenCalledTimes(1);
    expect(autosave.runs).toBe(1);
    expect(autosave.last?.text).toBe("été");
    expect(autosave.last?.textBytes).toBe(5);
    expect(autosave.last?.jsonBytes).toBe(new TextEncoder().encode(autosave.last?.json ?? "").byteLength);
  });

  it("flushes a pending save and cancels", () => {
    const saved = vi.fn();
    const autosave = createAutosave(() => doc, saved);
    autosave.flush();
    expect(saved).not.toHaveBeenCalled();
    autosave.schedule();
    autosave.flush();
    expect(saved).toHaveBeenCalledTimes(1);
    autosave.schedule();
    autosave.cancel();
    vi.advanceTimersByTime(1000);
    expect(saved).toHaveBeenCalledTimes(1);
    expect(autosave.durations).toHaveLength(1);
  });
});
