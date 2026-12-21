import { act, fireEvent, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HIDE_AFTER_LEAVE_MS, HIDE_AFTER_TYPING_MS, isTypingKey, useFocusBar } from "./useFocusBar";

let layer: HTMLElement;
let bar: HTMLElement;
let editor: HTMLElement;
let button: HTMLButtonElement;

beforeEach(() => {
  vi.useFakeTimers();
  layer = document.createElement("div");
  bar = document.createElement("div");
  button = document.createElement("button");
  bar.append(button);
  editor = document.createElement("div");
  editor.className = "bn-editor";
  editor.tabIndex = 0;
  layer.append(bar, editor);
  document.body.append(layer);
});

afterEach(() => {
  layer.remove();
  vi.useRealTimers();
});

function setup(initial: { active?: boolean; held?: boolean } = {}) {
  // Stable refs, as a component's `useRef`: a new ref object would restart the bar's listeners.
  const layerRef = { current: layer };
  const barRef = { current: bar };
  return renderHook(({ active, held }) => useFocusBar({ active, held, layer: layerRef, bar: barRef }), {
    initialProps: { active: initial.active ?? true, held: initial.held ?? false },
  });
}

const type = (key = "a") => fireEvent.keyDown(editor, { key });
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));
const move = (x: number, y: number) => fireEvent.pointerMove(layer, { clientX: x, clientY: y });

describe("isTypingKey", () => {
  it("counts printable keys, Backspace, Delete and Entrée; not chords, arrows or bare modifiers", () => {
    const key = (init: KeyboardEventInit) => isTypingKey(new KeyboardEvent("keydown", init));
    expect(key({ key: "é" })).toBe(true);
    expect(key({ key: " " })).toBe(true);
    expect(key({ key: "A", shiftKey: true })).toBe(true);
    expect(key({ key: "Backspace" })).toBe(true);
    expect(key({ key: "Delete" })).toBe(true);
    expect(key({ key: "Enter" })).toBe(true);
    expect(key({ key: "ArrowLeft" })).toBe(false);
    expect(key({ key: "Shift" })).toBe(false);
    expect(key({ key: "b", metaKey: true })).toBe(false);
    expect(key({ key: "b", ctrlKey: true })).toBe(false);
  });
});

describe("useFocusBar", () => {
  it("is visible when off, and on enter until the user types; hides 1 s after the last typing keystroke", () => {
    const { result, rerender } = setup({ active: false });
    expect(result.current).toBe(true);
    rerender({ active: true, held: false });
    expect(result.current).toBe(true);
    wait(5000);
    expect(result.current).toBe(true);

    type();
    wait(HIDE_AFTER_TYPING_MS - 100);
    type();
    wait(HIDE_AFTER_TYPING_MS - 100);
    expect(result.current).toBe(true);
    wait(100);
    expect(result.current).toBe(false);
  });

  it("ignores keys that do not type, and keys outside the editor", () => {
    const { result } = setup();
    fireEvent.keyDown(editor, { key: "ArrowDown" });
    fireEvent.keyDown(button, { key: "a" });
    wait(HIDE_AFTER_TYPING_MS * 2);
    expect(result.current).toBe(true);
  });

  it("shows on pointer movement in the top 64 px, ignores jitter, and hides 800 ms after leaving the zone", () => {
    const { result } = setup();
    type();
    wait(HIDE_AFTER_TYPING_MS);
    expect(result.current).toBe(false);

    move(300, 30); // the first sample only sets the reference point
    move(302, 31); // jitter
    expect(result.current).toBe(false);
    move(310, 30);
    expect(result.current).toBe(true);
    // Staying in the zone keeps it.
    wait(HIDE_AFTER_LEAVE_MS * 3);
    expect(result.current).toBe(true);

    // Leaving without typing since it was shown: it stays.
    move(310, 300);
    wait(HIDE_AFTER_LEAVE_MS);
    expect(result.current).toBe(true);

    // Shown again, typed, then the pointer leaves: hidden after the grace.
    move(310, 20);
    type();
    move(310, 400);
    wait(HIDE_AFTER_LEAVE_MS - 1);
    expect(result.current).toBe(true);
    wait(1);
    expect(result.current).toBe(false);
  });

  it("the pointer leaving the window counts as leaving the zone", () => {
    const { result } = setup();
    move(10, 10);
    move(10, 30);
    type();
    fireEvent.pointerLeave(layer);
    wait(HIDE_AFTER_LEAVE_MS);
    expect(result.current).toBe(false);
    // Out of the zone already: nothing to do.
    fireEvent.pointerLeave(layer);
    expect(result.current).toBe(false);
  });

  it("the pointer over the bar holds it; leaving the bar hides after the grace when the user typed", () => {
    const { result } = setup();
    fireEvent.pointerEnter(bar);
    type();
    wait(HIDE_AFTER_TYPING_MS);
    expect(result.current).toBe(true);
    fireEvent.pointerLeave(bar);
    wait(HIDE_AFTER_LEAVE_MS);
    expect(result.current).toBe(false);
  });

  it("keyboard focus entering the bar shows it and holds it; leaving it hides after the grace", () => {
    const { result } = setup();
    type();
    wait(HIDE_AFTER_TYPING_MS);
    expect(result.current).toBe(false);
    act(() => button.focus());
    expect(result.current).toBe(true);
    type();
    wait(HIDE_AFTER_TYPING_MS);
    expect(result.current).toBe(true);
    // Moving inside the bar is not leaving it.
    fireEvent.focusOut(button, { relatedTarget: bar });
    wait(HIDE_AFTER_LEAVE_MS);
    expect(result.current).toBe(true);
    act(() => editor.focus());
    type();
    wait(HIDE_AFTER_TYPING_MS);
    expect(result.current).toBe(false);
  });

  it("a hold shows the bar and keeps it; after it ends the bar stays until the next typing", () => {
    const { result, rerender } = setup();
    type();
    wait(HIDE_AFTER_TYPING_MS);
    expect(result.current).toBe(false);
    rerender({ active: true, held: true });
    expect(result.current).toBe(true);
    type();
    wait(HIDE_AFTER_TYPING_MS);
    expect(result.current).toBe(true);
    rerender({ active: true, held: false });
    wait(HIDE_AFTER_TYPING_MS * 2);
    expect(result.current).toBe(true);
    type();
    wait(HIDE_AFTER_TYPING_MS);
    expect(result.current).toBe(false);
  });

  it("a hold that starts cancels a pending hide", () => {
    const { result, rerender } = setup();
    type();
    wait(HIDE_AFTER_TYPING_MS / 2);
    rerender({ active: true, held: true });
    rerender({ active: true, held: false });
    wait(HIDE_AFTER_TYPING_MS);
    expect(result.current).toBe(true);
  });

  it("leaving focus mode stops the timers and listens to nothing", () => {
    const { result, rerender } = setup();
    type();
    rerender({ active: false, held: false });
    wait(HIDE_AFTER_TYPING_MS);
    expect(result.current).toBe(true);
    type();
    wait(HIDE_AFTER_TYPING_MS);
    expect(result.current).toBe(true);
  });
});
