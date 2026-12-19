import { act, fireEvent, render, screen } from "@testing-library/react";
import axe from "axe-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AutosaveNotice, COPIED_VISIBLE_MS, REBASED_VISIBLE_MS } from "./AutosaveNotice";
import type { AutosaveNoticeState } from "./session";

const advance = (ms: number) => act(() => vi.advanceTimersByTime(ms));

function setup(notice: AutosaveNoticeState, onCopy = vi.fn(async () => true)) {
  const onDismiss = vi.fn();
  const view = render(<AutosaveNotice notice={notice} onCopy={onCopy} onDismiss={onDismiss} />);
  const polite = () => view.container.querySelector('[aria-live="polite"]') as HTMLElement;
  const assertive = () => view.container.querySelector('[aria-live="assertive"]') as HTMLElement;
  const set = (next: AutosaveNoticeState) =>
    view.rerender(<AutosaveNotice notice={next} onCopy={onCopy} onDismiss={onDismiss} />);
  return { ...view, onCopy, onDismiss, polite, assertive, set };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe("AutosaveNotice", () => {
  it("renders nothing visible without a notice, but keeps its live regions", () => {
    const { polite, assertive } = setup(null);
    expect(screen.queryByRole("group")).toBeNull();
    expect(polite()).toBeInTheDocument();
    expect(assertive()).toBeInTheDocument();
  });

  it("rebased: info tone, × only, announced politely, gone after 10 s", () => {
    const { polite, onDismiss } = setup({ kind: "rebased" });
    const group = screen.getByRole("group", { name: "Notification" });
    expect(group).toHaveAttribute("data-variant", "info");
    expect(group).toHaveTextContent("Du contenu a été ajouté ailleurs (par exemple par Claude) et a été intégré.");
    expect(screen.queryByRole("button", { name: "Copier ma version" })).toBeNull();
    advance(100);
    expect(polite().textContent).toBe("Du contenu a été ajouté ailleurs et a été intégré.");
    advance(REBASED_VISIBLE_MS);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    // Going by itself, it does not take the focus (the user may be typing elsewhere).
    expect(onDismiss).toHaveBeenCalledWith({ focus: false });
  });

  it("rebased: the 10 s wait is paused while hovered or focused", () => {
    const { onDismiss } = setup({ kind: "rebased" });
    const group = screen.getByRole("group");
    fireEvent.mouseEnter(group);
    advance(REBASED_VISIBLE_MS * 2);
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.mouseLeave(group);
    const close = screen.getByRole("button", { name: "Fermer la notice" });
    fireEvent.focus(close);
    advance(REBASED_VISIBLE_MS * 2);
    expect(onDismiss).not.toHaveBeenCalled();
    // Focus moving inside the notice keeps it paused.
    fireEvent.blur(close, { relatedTarget: group });
    advance(REBASED_VISIBLE_MS);
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.blur(close, { relatedTarget: null });
    advance(REBASED_VISIBLE_MS);
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("reloaded: copy → « Copié » for 3 s, announced; the notice stays", async () => {
    const { polite, onCopy, onDismiss } = setup({ kind: "reloaded" });
    expect(screen.getByRole("group")).toHaveAttribute("data-variant", "warning");
    advance(100);
    expect(polite().textContent).toBe(
      "Ce contenu a été modifié ailleurs. La dernière version a été chargée. Copier ma version est disponible.",
    );
    const copy = screen.getByRole("button", { name: "Copier ma version" });
    await act(async () => fireEvent.click(copy));
    expect(onCopy).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Copié" })).toHaveAttribute("data-copied");
    advance(100);
    expect(polite().textContent).toBe("Version copiée dans le presse-papiers.");
    advance(COPIED_VISIBLE_MS);
    expect(screen.getByRole("button", { name: "Copier ma version" })).not.toHaveAttribute("data-copied");
    advance(60_000);
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it("copy failure: the button comes back at once, a second line until the next click", async () => {
    const onCopy = vi.fn(async () => false);
    const { polite } = setup({ kind: "reloaded" }, onCopy);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copier ma version" })));
    expect(screen.getByText("Impossible de copier. Réessayez.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Copier ma version" })).toBeInTheDocument();
    advance(100);
    expect(polite().textContent).toBe("Impossible de copier la version.");
    onCopy.mockResolvedValueOnce(true);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copier ma version" })));
    expect(screen.queryByText("Impossible de copier. Réessayez.")).toBeNull();
    expect(screen.getByRole("button", { name: "Copié" })).toBeInTheDocument();
  });

  it("deleted: error tone, announced assertively; × dismisses", () => {
    const { assertive, polite, onDismiss } = setup({ kind: "deleted" });
    expect(screen.getByRole("group")).toHaveAttribute("data-variant", "error");
    expect(screen.getByRole("group")).toHaveTextContent("Ce contenu a été supprimé ailleurs.");
    advance(100);
    expect(assertive().textContent).toBe(
      "Ce contenu a été supprimé ailleurs. L'éditeur est en lecture seule. Copier ma version est disponible.",
    );
    expect(polite().textContent).toBe("");
    advance(60_000);
    expect(onDismiss).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Fermer la notice" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
  });

  it("a new notice resets the copy state; tab order is copy, then ×", async () => {
    const onCopy = vi.fn(async () => false);
    const { set } = setup({ kind: "reloaded" }, onCopy);
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Copier ma version" })));
    expect(screen.getByText("Impossible de copier. Réessayez.")).toBeInTheDocument();
    set({ kind: "reloaded" });
    expect(screen.queryByText("Impossible de copier. Réessayez.")).toBeNull();
    const buttons = screen.getAllByRole("button").map((b) => b.textContent || b.getAttribute("aria-label"));
    expect(buttons[0]).toContain("Copier ma version");
    expect(buttons[1]).toBe("Fermer la notice");
  });

  it("has no axe violation", async () => {
    vi.useRealTimers();
    const { container } = render(
      <AutosaveNotice notice={{ kind: "reloaded" }} onCopy={async () => true} onDismiss={() => {}} />,
    );
    const result = await axe.run(container, {
      rules: { "color-contrast": { enabled: false }, region: { enabled: false } },
    });
    expect(result.violations).toEqual([]);
  });
});
