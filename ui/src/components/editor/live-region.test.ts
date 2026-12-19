import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useLiveRegion } from "./live-region";

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

it("writes to its region once attached, and is a no-op without one", () => {
  const region = document.createElement("div");
  const attached = renderHook(() => {
    const live = useLiveRegion<HTMLDivElement>();
    live.ref.current ??= region;
    return live;
  });
  act(() => attached.result.current.announce("Enregistré."));
  act(() => vi.advanceTimersByTime(100));
  expect(region.textContent).toBe("Enregistré.");
  attached.unmount();

  const detached = renderHook(() => useLiveRegion<HTMLDivElement>());
  expect(() => detached.result.current.announce("rien")).not.toThrow();
});
