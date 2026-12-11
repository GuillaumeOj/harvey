import { afterEach, describe, expect, it, vi } from "vitest";
import {
  afterLayout,
  afterPaint,
  frameIntervalStats,
  looksThrottled,
  measureFrameIntervals,
  nextTask,
  percentile,
  randomDelay,
  summarise,
} from "./stats";

describe("percentile", () => {
  it("uses the nearest rank", () => {
    const values = Array.from({ length: 100 }, (_, i) => i + 1);
    expect(percentile(values, 50)).toBe(50);
    expect(percentile(values, 95)).toBe(95);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 50)).toBe(0);
  });
});

describe("summarise", () => {
  it("sorts, rounds and counts", () => {
    expect(summarise([3.33, 1, 2, 10])).toEqual({ n: 4, p50: 2, p95: 10, max: 10 });
    expect(summarise([])).toEqual({ n: 0, p50: 0, p95: 0, max: 0 });
  });
});

/** Fake animation frames: each callback runs on its own timer, `step` ms apart, and gets the frame's timestamp. */
function stubFrames(step: number) {
  let frame = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frame++;
    const at = frame * step;
    return setTimeout(() => callback(at), step) as unknown as number;
  });
}

describe("afterPaint", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("resolves in the task after one animation frame, not two", async () => {
    const order: string[] = [];
    let frames = 0;
    vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
      frames++;
      return setTimeout(() => {
        order.push("frame");
        callback(0);
        // The browser paints right after the frame callbacks: the next task comes after.
        order.push("paint");
      }, 0) as unknown as number;
    });
    const painted = await afterPaint();
    order.push("resolved");
    expect(painted.timedOut).toBe(false);
    expect(frames).toBe(1);
    expect(order).toEqual(["frame", "paint", "resolved"]);
  });

  it("gives up and marks the sample when no frame comes (hidden window)", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const painted = afterPaint(1000);
    await vi.advanceTimersByTimeAsync(1000);
    expect(await painted).toMatchObject({ timedOut: true });
  });
});

describe("nextTask", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("runs after the current microtasks, through MessageChannel or setTimeout", async () => {
    for (const withChannel of [true, false]) {
      if (!withChannel) vi.stubGlobal("MessageChannel", undefined);
      const order: string[] = [];
      const done = new Promise<void>((resolve) =>
        nextTask(() => {
          order.push("task");
          resolve();
        }),
      );
      queueMicrotask(() => order.push("microtask"));
      await done;
      expect(order).toEqual(["microtask", "task"]);
    }
  });
});

describe("afterLayout", () => {
  it("reads the element's layout and returns the time after it", () => {
    const element = document.createElement("div");
    const read = vi.spyOn(element, "getBoundingClientRect");
    const before = performance.now();
    expect(afterLayout(element)).toBeGreaterThanOrEqual(before);
    expect(read).toHaveBeenCalledOnce();
  });
});

describe("randomDelay", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("waits between 0 and the maximum", async () => {
    vi.useFakeTimers();
    vi.spyOn(Math, "random").mockReturnValue(0.5);
    let done = false;
    void randomDelay(16).then(() => {
      done = true;
    });
    await vi.advanceTimersByTimeAsync(7);
    expect(done).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(done).toBe(true);
  });
});

describe("frame intervals", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("summarises the deltas between frame timestamps", () => {
    const stamps = [0, 16.7, 33.3, 50, 83.3, 100];
    expect(frameIntervalStats(stamps)).toEqual({ n: 5, medianMs: 16.7, p95Ms: 33.3 });
    expect(frameIntervalStats([5])).toEqual({ n: 0, medianMs: 0, p95Ms: 0 });
  });

  it("flags a display throttled to 30 fps, not one at 60 Hz", () => {
    expect(looksThrottled({ n: 60, medianMs: 33.3, p95Ms: 34 })).toBe(true);
    expect(looksThrottled({ n: 60, medianMs: 16.7, p95Ms: 18 })).toBe(false);
    expect(looksThrottled({ n: 0, medianMs: 0, p95Ms: 0 })).toBe(false);
    expect(looksThrottled(undefined)).toBe(false);
  });

  it("measures N idle frames from the rAF timestamps", async () => {
    vi.useFakeTimers();
    stubFrames(33);
    const measured = measureFrameIntervals(60);
    await vi.advanceTimersByTimeAsync(61 * 33);
    expect(await measured).toEqual({ n: 60, medianMs: 33, p95Ms: 33 });
  });

  it("returns what it has when frames stop (hidden window)", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("requestAnimationFrame", () => 0);
    const measured = measureFrameIntervals(60, 500);
    await vi.advanceTimersByTimeAsync(500);
    expect(await measured).toEqual({ n: 0, medianMs: 0, p95Ms: 0 });
  });
});
