import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createRecorder } from "./recorder";

let root: HTMLElement;
let frames: Map<number, FrameRequestCallback>;
let next: number;

/** Runs every pending animation frame (the paint's task follows through MessageChannel, a macrotask). */
async function paint() {
  const pending = [...frames.entries()];
  frames.clear();
  for (const [, callback] of pending) callback(performance.now());
  await new Promise((resolve) => setTimeout(resolve, 5));
}

beforeEach(() => {
  root = document.createElement("div");
  document.body.append(root);
  frames = new Map();
  next = 0;
  vi.stubGlobal("requestAnimationFrame", (callback: FrameRequestCallback) => {
    frames.set(++next, callback);
    return next;
  });
  vi.stubGlobal("cancelAnimationFrame", (id: number) => frames.delete(id));
});

afterEach(() => {
  vi.useRealTimers();
  root.remove();
  vi.unstubAllGlobals();
});

const key = (init: KeyboardEventInit & { type?: string } = {}) =>
  root.dispatchEvent(new KeyboardEvent(init.type ?? "keydown", { key: "a", bubbles: true, ...init }));
const input = (type: "beforeinput" | "input", init: InputEventInit = {}) =>
  root.dispatchEvent(new InputEvent(type, { bubbles: true, ...init }));

describe("createRecorder", () => {
  it("records one sample per keystroke that edits, only while recording", async () => {
    const recorder = createRecorder(root);
    key();
    input("beforeinput");
    input("input");
    await paint();
    expect(recorder.stop().samples).toBe(0);

    recorder.start();
    for (let i = 0; i < 3; i++) {
      key();
      input("beforeinput");
      input("input");
    }
    // A key that edits nothing (an arrow): no beforeinput, no sample.
    key({ key: "ArrowLeft" });
    key({ type: "keyup" });
    expect(recorder.pending()).toBe(3);
    await paint();
    expect(recorder.pending()).toBe(0);
    const report = recorder.stop();
    expect(report.samples).toBe(3);
    expect(report.paint.p95).toBeGreaterThanOrEqual(report.processing.p50);
    expect(Object.keys(report.paint)).toEqual(["p50", "p95", "max"]);
    recorder.detach();
  });

  it("counts composing keystrokes apart and ends a sample whose input never comes at its frame", async () => {
    const recorder = createRecorder(root);
    recorder.start();
    key({ isComposing: true });
    key({ key: "Process" });
    input("beforeinput", { isComposing: true });
    key();
    input("beforeinput");
    await paint();
    input("input"); // late: belongs to nothing
    const report = recorder.stop();
    expect(report.composing).toBe(2);
    expect(report.samples).toBe(1);
    recorder.detach();
  });

  it("counts the samples that another input joined before their paint, until the next start", async () => {
    const recorder = createRecorder(root);
    const type = () => {
      input("beforeinput");
      input("input");
    };
    recorder.start();
    type();
    await paint();
    type();
    await paint();
    expect(recorder.stop().overlapping).toBe(0);

    recorder.start();
    type();
    type();
    await paint();
    // Two inputs waited together: only the first one saw a later input.
    expect(recorder.stop()).toMatchObject({ samples: 2, overlapping: 1 });

    recorder.start();
    type();
    type();
    type();
    const measured = recorder.measure(() => {});
    await paint();
    await measured;
    expect(recorder.stop()).toMatchObject({ samples: 4, overlapping: 3 });

    recorder.start();
    expect(recorder.stop().overlapping).toBe(0);
    recorder.detach();
  });

  it("forgets the samples still waiting for their paint on start", async () => {
    const recorder = createRecorder(root);
    recorder.start();
    input("beforeinput");
    recorder.start();
    expect(recorder.pending()).toBe(0);
    input("beforeinput");
    await paint();
    expect(recorder.stop()).toMatchObject({ samples: 1, overlapping: 0 });
    recorder.detach();
  });

  it("leaves out a sample whose paint never came (hidden window)", async () => {
    // Timers only: the stubbed animation frames never run, as in a hidden window.
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const recorder = createRecorder(root);
    recorder.start();
    key();
    input("beforeinput");
    // A second input before the first one gives up: a timed-out sample is not counted as overlapping either.
    input("beforeinput");
    await vi.advanceTimersByTimeAsync(1000);
    const report = recorder.stop();
    expect(report).toMatchObject({ samples: 0, timedOut: 2, overlapping: 0 });
    recorder.detach();
  });

  it("times a programmatic edit (fallback), and stops listening once detached", async () => {
    const recorder = createRecorder(root);
    recorder.start();
    const edit = vi.fn();
    const measured = recorder.measure(edit);
    expect(edit).toHaveBeenCalledOnce();
    await paint();
    await measured;
    expect(recorder.stop().samples).toBe(1);
    recorder.detach();
    recorder.start();
    key();
    input("beforeinput");
    expect(recorder.pending()).toBe(0);
  });
});
