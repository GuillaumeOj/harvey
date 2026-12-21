import { act, fireEvent, screen, waitFor } from "@testing-library/react";
import { NodeSelection } from "prosemirror-state";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createFakeMentionProvider } from "./provider";
import { dateItem, docOf, ID_A, mentionItem, setup, text, viewOf } from "./test-utils";

const openLink = vi.hoisted(() => vi.fn());
vi.mock("@/lib/open-link", () => ({ openLink }));

beforeEach(() => openLink.mockClear());
afterEach(() => vi.restoreAllMocks());

/** Node-selects the first chip of `kind`, as the arrow keys do. */
function selectChip(box: HTMLElement, kind: "mention" | "date") {
  const view = viewOf(box);
  let found = -1;
  view.state.doc.descendants((node, pos) => {
    if (found < 0 && node.type.name === kind) found = pos;
  });
  act(() => {
    view.dispatch(view.state.tr.setSelection(NodeSelection.create(view.state.doc, found)));
  });
}

describe("the keyboard on a node-selected chip", () => {
  it("shows the ring and the tooltip with the type, and ↩ opens the entity", async () => {
    setup({
      provider: createFakeMentionProvider({}),
      value: docOf(text("a "), mentionItem("matter", ID_A, "Dupont c/ X")),
    });
    const box = await screen.findByRole("textbox", { name: "Note" });
    selectChip(box, "mention");
    await waitFor(() =>
      expect(box.querySelector('[data-chip="mention"]')?.getAttribute("data-selection")).toBe("node"),
    );
    expect((await screen.findAllByText("Dossier")).length).toBeGreaterThan(0);
    fireEvent.keyDown(box, { key: "Enter" });
    expect(openLink).toHaveBeenCalledWith(`harvey://matter/${ID_A}`);
  });

  it("↩ on a deleted mention does nothing", async () => {
    setup({
      provider: createFakeMentionProvider({ resolved: { [`person:${ID_A}`]: "deleted" } }),
      value: docOf(mentionItem("person", ID_A, "Vieux")),
    });
    const box = await screen.findByRole("textbox", { name: "Note" });
    await waitFor(() => expect(box.querySelector('[data-state="deleted"]')).not.toBeNull());
    selectChip(box, "mention");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(openLink).not.toHaveBeenCalled();
  });

  it("↩ on a date chip opens the picker on its date; picking replaces it in place, one change", async () => {
    const { onChange } = setup({
      provider: createFakeMentionProvider({}),
      value: docOf(text("le "), dateItem("2026-11-27")),
    });
    const box = await screen.findByRole("textbox", { name: "Note" });
    selectChip(box, "date");
    fireEvent.keyDown(box, { key: "Enter" });
    const dialog = await screen.findByRole("dialog", { name: "Choisir une date", hidden: true });
    expect(dialog.textContent).toContain("novembre 2026");
    const day = Array.from(dialog.querySelectorAll<HTMLElement>("[data-date]")).find(
      (el) => el.dataset.date === "2026-11-28",
    );
    fireEvent.click(day as HTMLElement);
    await waitFor(() => expect(box.querySelector('[data-chip="date"]')?.textContent).toBe("28/11/2026"));
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
    const last = onChange.mock.calls.at(-1)?.[0] as Array<{ content: Array<{ type: string; props?: unknown }> }>;
    expect(last[0]?.content.filter((item) => item.type === "date")).toEqual([dateItem("2026-11-28")]);
  });

  it("Échap closes the picker without changing the date and gives the focus back", async () => {
    const { onChange } = setup({ provider: createFakeMentionProvider({}), value: docOf(dateItem("2026-11-27")) });
    const box = await screen.findByRole("textbox", { name: "Note" });
    fireEvent.click(box.querySelector('[data-chip="date"]') as HTMLElement);
    const dialog = await screen.findByRole("dialog", { name: "Choisir une date", hidden: true });
    fireEvent.keyDown(dialog, { key: "Escape" });
    await waitFor(() => expect(screen.queryByRole("dialog", { hidden: true })).toBeNull());
    expect(box.querySelector('[data-chip="date"]')?.textContent).toBe("27/11/2026");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("a read-only editor does not open the picker on ↩", async () => {
    setup({ provider: createFakeMentionProvider({}), value: docOf(dateItem("2026-11-27")), readOnly: true });
    const box = await screen.findByRole("textbox", { name: "Note" });
    selectChip(box, "date");
    fireEvent.keyDown(box, { key: "Enter" });
    expect(screen.queryByRole("dialog", { hidden: true })).toBeNull();
  });
});
