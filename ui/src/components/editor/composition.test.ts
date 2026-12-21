import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createCompositionGate } from "./composition";

/** A fake document: an immutable string, replaced on every edit, like ProseMirror's `state.doc`. */
function setup(settleDelayMs?: number) {
  const state = { doc: "abc" };
  const events: string[] = [];
  const gate = createCompositionGate<string, string>({
    apply: (value) => {
      events.push(`apply:${value}`);
      state.doc = value;
    },
    emit: () => events.push(`emit:${state.doc}`),
    snapshot: () => state.doc,
    ...(settleDelayMs === undefined ? {} : { settleDelayMs }),
  });
  const type = (text: string) => {
    state.doc += text;
    gate.notifyChange();
  };
  return { state, events, gate, type };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("composition gate", () => {
  it("outside a composition: applies values and emits changes at once", () => {
    const { events, gate, type } = setup();
    expect(gate.composing).toBe(false);
    expect(gate.applyOrDefer("x")).toBe("applied");
    type("y");
    expect(events).toEqual(["apply:x", "emit:xy"]);
  });

  it("never emits mid-composition, then emits once when it settles", () => {
    const { events, gate, type } = setup();
    gate.start();
    type("に");
    type("ほ");
    expect(gate.composing).toBe(true);
    expect(events).toEqual([]);
    gate.end();
    expect(events).toEqual([]);
    vi.advanceTimersByTime(30);
    expect(gate.composing).toBe(false);
    expect(events).toEqual(["emit:abcにほ"]);
  });

  it("defers a value that arrives mid-composition; drops it if the user typed (their text wins)", () => {
    const { events, gate, type, state } = setup();
    gate.start();
    expect(gate.applyOrDefer("serveur")).toBe("deferred");
    type("é");
    gate.end();
    vi.runAllTimers();
    expect(events).toEqual(["emit:abcé"]);
    expect(state.doc).toBe("abcé");
  });

  it("applies the latest deferred value after the composition if it left the document unchanged", () => {
    const { events, gate, state } = setup();
    gate.start();
    gate.applyOrDefer("v1");
    gate.applyOrDefer("v2");
    gate.end();
    vi.runAllTimers();
    expect(events).toEqual(["apply:v2"]);
    expect(state.doc).toBe("v2");
  });

  it("emits before looking at the deferred value", () => {
    const { events, gate, type } = setup();
    gate.start();
    gate.applyOrDefer("serveur");
    type("x");
    gate.end();
    vi.runAllTimers();
    expect(events[0]).toBe("emit:abcx");
    expect(events).not.toContain("apply:serveur");
  });

  it("a composition that starts again before settling continues the first one (Kana)", () => {
    const { events, gate, type } = setup(50);
    gate.start();
    gate.applyOrDefer("serveur");
    type("か");
    gate.end();
    vi.advanceTimersByTime(20);
    gate.start();
    type("な");
    vi.advanceTimersByTime(100);
    expect(events).toEqual([]);
    gate.end();
    vi.advanceTimersByTime(50);
    expect(events).toEqual(["emit:abcかな"]);
  });

  it("uses `same` to compare snapshots, ignores stray ends and starts, and dispose forgets the deferred value", () => {
    const state = { doc: { text: "a" } };
    const apply = vi.fn();
    const gate = createCompositionGate<string, { text: string }>({
      apply,
      emit: () => {},
      snapshot: () => state.doc,
      same: (a, b) => a.text === b.text,
    });
    gate.end();
    gate.start();
    gate.start();
    gate.applyOrDefer("v");
    state.doc = { text: "a" }; // a new object, same content
    gate.end();
    vi.runAllTimers();
    expect(apply).toHaveBeenCalledWith("v");

    gate.start();
    gate.applyOrDefer("w");
    gate.end();
    gate.dispose();
    vi.runAllTimers();
    expect(apply).toHaveBeenCalledTimes(1);
  });

  it("dispose before the composition settled emits its text once and leaves the gate idle", () => {
    const { events, gate, type } = setup();
    gate.start();
    type("か");
    gate.applyOrDefer("remote");
    gate.end();
    gate.dispose();
    expect(events).toEqual(["emit:abcか"]);
    expect(gate.composing).toBe(false);
    vi.runAllTimers();
    expect(events).toEqual(["emit:abcか"]);
    expect(gate.applyOrDefer("next")).toBe("applied");
  });

  it("attach listens to compositionstart / compositionend and the cleanup stops it", () => {
    const { events, gate, type } = setup();
    const target = document.createElement("div");
    const detach = gate.attach(target);
    target.dispatchEvent(new CompositionEvent("compositionstart"));
    type("あ");
    expect(events).toEqual([]);
    target.dispatchEvent(new CompositionEvent("compositionend"));
    vi.runAllTimers();
    expect(events).toEqual(["emit:abcあ"]);
    detach();
    target.dispatchEvent(new CompositionEvent("compositionstart"));
    expect(gate.composing).toBe(false);
  });
});

describe("composition gate: whenSettled", () => {
  it("resolves at once when idle", async () => {
    const { gate } = setup();
    await expect(gate.whenSettled()).resolves.toBeUndefined();
  });

  it("resolves after the composition settled and its change was emitted", async () => {
    const { events, gate, type } = setup();
    gate.start();
    type("に");
    const settled = vi.fn(() => events.push("settled"));
    void gate.whenSettled().then(settled);
    gate.end();
    await vi.advanceTimersByTimeAsync(10);
    expect(settled).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(30);
    expect(events).toEqual(["emit:abcに", "settled"]);
  });

  it("resolves when the gate is disposed mid-composition", async () => {
    const { gate } = setup();
    gate.start();
    const settled = vi.fn();
    void gate.whenSettled().then(settled);
    gate.dispose();
    await vi.advanceTimersByTimeAsync(0);
    expect(settled).toHaveBeenCalled();
  });
});
