import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTICE_FADE_MS, NOTICE_VISIBLE_MS, PasteNotice } from "./PasteNotice";

describe("PasteNotice", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("fades after 6 s and is removed without relying on transitionend", () => {
    const onDone = vi.fn();
    const { container } = render(<PasteNotice notice={{ text: "Lien retiré" }} onDone={onDone} />);
    expect(screen.getByText("Lien retiré")).toBeTruthy();
    act(() => vi.advanceTimersByTime(NOTICE_VISIBLE_MS));
    expect(container.querySelector("[data-fading]")).not.toBeNull();
    expect(onDone).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(NOTICE_FADE_MS));
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it("the same text as a new notice restarts the timers", () => {
    const onDone = vi.fn();
    const { container, rerender } = render(<PasteNotice notice={{ text: "Lien retiré" }} onDone={onDone} />);
    act(() => vi.advanceTimersByTime(NOTICE_VISIBLE_MS));
    expect(container.querySelector("[data-fading]")).not.toBeNull();
    rerender(<PasteNotice notice={{ text: "Lien retiré" }} onDone={onDone} />);
    expect(container.querySelector("[data-fading]")).toBeNull();
    act(() => vi.advanceTimersByTime(NOTICE_VISIBLE_MS - 1));
    expect(onDone).not.toHaveBeenCalled();
  });
});
