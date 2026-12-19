import { act, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NOTICE_FADE_MS } from "../PasteNotice";
import { RESOLVED_VISIBLE_MS, SAVED_VISIBLE_MS, SaveStatus } from "./SaveStatus";
import type { AutosaveStatus } from "./session";

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

function setup(initial: AutosaveStatus = "idle") {
  const view = render(<SaveStatus status={initial} />);
  const slot = () => view.container.querySelector(".harvey-save-status") as HTMLElement;
  const region = () => view.container.querySelector('[aria-live="polite"]') as HTMLElement;
  const set = (status: AutosaveStatus) => view.rerender(<SaveStatus status={status} />);
  return { ...view, slot, region, set };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("SaveStatus", () => {
  it("idle: the slot is there and empty", () => {
    const { slot } = setup();
    expect(slot()).toHaveAttribute("data-state", "idle");
    expect(slot().textContent).toBe("");
  });

  it("a save under 300 ms goes straight to « Enregistré », which fades after 3 s", () => {
    const { slot, set } = setup();
    set("saving");
    advance(200);
    expect(screen.queryByText("Enregistrement…")).toBeNull();
    set("saved");
    expect(screen.getByText("Enregistré")).toBeInTheDocument();
    advance(SAVED_VISIBLE_MS - 1);
    expect(slot()).not.toHaveAttribute("data-fading");
    advance(1);
    expect(slot()).toHaveAttribute("data-fading");
    advance(NOTICE_FADE_MS);
    expect(slot()).toHaveAttribute("data-state", "idle");
  });

  it("« Enregistrement… » after 300 ms in flight, shown at least 600 ms", () => {
    const { set } = setup();
    set("saving");
    advance(300);
    expect(screen.getByText("Enregistrement…")).toBeInTheDocument();
    set("saved");
    advance(599);
    expect(screen.getByText("Enregistrement…")).toBeInTheDocument();
    advance(1);
    expect(screen.getByText("Enregistré")).toBeInTheDocument();
  });

  it("past 600 ms the next state shows at once; a coalesced save keeps « Enregistrement… »", () => {
    const { set } = setup();
    set("saving");
    advance(1000);
    set("saving");
    expect(screen.getByText("Enregistrement…")).toBeInTheDocument();
    set("saved");
    expect(screen.getByText("Enregistré")).toBeInTheDocument();
  });

  it("a second save restarts the « Enregistré » fade", () => {
    const { slot, set } = setup("saved");
    advance(2000);
    set("saving");
    set("saved");
    advance(2000);
    expect(slot()).toHaveAttribute("data-state", "saved");
    expect(slot()).not.toHaveAttribute("data-fading");
  });

  it("« Conflit résolu » fades after 5 s", () => {
    const { slot, set } = setup();
    set("conflict_resolved");
    expect(screen.getByText("Conflit résolu")).toBeInTheDocument();
    advance(RESOLVED_VISIBLE_MS + NOTICE_FADE_MS);
    expect(slot()).toHaveAttribute("data-state", "idle");
  });

  it("offline and failed persist, with their own text and icon", () => {
    const { slot, set } = setup();
    set("offline");
    expect(screen.getByText("Hors ligne — nouvel essai…")).toBeInTheDocument();
    advance(60_000);
    expect(slot()).toHaveAttribute("data-state", "offline");
    set("failed");
    expect(screen.getByText("Non enregistré")).toBeInTheDocument();
    expect(slot().querySelector("svg")).toHaveAttribute("aria-hidden", "true");
    advance(60_000);
    expect(slot()).toHaveAttribute("data-state", "failed");
  });

  it("announces entering offline once, failed, and « Enregistré. » only after an outage", () => {
    const { region, set } = setup();
    set("saving");
    set("saved");
    advance(100);
    expect(region().textContent).toBe("");
    set("offline");
    advance(100);
    expect(region().textContent).toBe("Hors ligne. Nouvel essai en cours.");
    set("saved");
    advance(100);
    expect(region().textContent).toBe("Enregistré.");
    set("saving");
    set("failed");
    advance(100);
    expect(region().textContent).toBe("Non enregistré.");
    set("idle");
    set("saved");
    advance(100);
    expect(region().textContent).toBe("Non enregistré.");
  });

  it("the visible status is not a live region", () => {
    const { slot } = setup("offline");
    expect(slot()).not.toHaveAttribute("aria-live");
    expect(slot().querySelector(".harvey-save-status-label")).not.toHaveAttribute("aria-live");
  });
});
