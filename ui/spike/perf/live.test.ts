import { afterEach, describe, expect, it, vi } from "vitest";
import { makeEditor } from "../test-utils";
import { attachLiveLatency } from "./live";

describe("attachLiveLatency", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("matches each input to the oldest beforeinput, so a key repeat does not leave a sample waiting for its frame", async () => {
    vi.useFakeTimers();
    let next = 0;
    const frames = new Map<number, FrameRequestCallback>();
    const cancelled: number[] = [];
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames.set(++next, callback);
      return next;
    });
    vi.stubGlobal("cancelAnimationFrame", (id: number) => {
      cancelled.push(id);
      frames.delete(id);
    });
    const view = makeEditor().prosemirrorView;
    if (!view) throw new Error("no view");
    const live = attachLiveLatency(view, () => {});
    const fire = (type: "beforeinput" | "input") => view.dom.dispatchEvent(new Event(type, { bubbles: true }));

    // beforeinput, beforeinput, then the two inputs: frames 1 and 3 are the keystrokes' fallbacks (2 and 4 are paints).
    fire("beforeinput");
    fire("beforeinput");
    fire("input");
    fire("input");
    expect(cancelled).toHaveLength(2);
    expect(new Set(cancelled).size).toBe(2);

    // A beforeinput that gets no input (cancelled) ends at its frame and leaves the queue.
    fire("beforeinput");
    const lastFrame = next;
    frames.get(lastFrame - 1)?.(0);
    fire("input"); // belongs to no one: ignored
    expect(cancelled).toHaveLength(2);
    live.detach();
  });
});
