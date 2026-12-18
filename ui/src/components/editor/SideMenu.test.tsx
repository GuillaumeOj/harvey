import { act, fireEvent, render, screen } from "@testing-library/react";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { beforeAll, describe, expect, it, vi } from "vitest";
import { RichTextEditor } from "./RichTextEditor";
import type { EditorDocument } from "./schema";

vi.mock("@blocknote/react", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@blocknote/react")>()),
  // The real controller floats at the hovered block, which needs layout: a marker stands in for it.
  SideMenuController: () => <div data-testid="side-menu" />,
}));

const para = (id: string, value: string) => ({
  id,
  type: "paragraph",
  props: {},
  content: [{ type: "text", text: value, styles: {} }],
  children: [],
});
const value = [para("a", "un"), para("b", "deux"), para("c", "trois")] as unknown as EditorDocument;
const viewOf = (box: HTMLElement) => (box as unknown as { editor: { view: EditorView } }).editor.view;

beforeAll(() => {
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});

describe("side menu", () => {
  it("is there in the editable document variant only", async () => {
    const { rerender } = render(<RichTextEditor value={value} variant="document" ariaLabel="d" />);
    await screen.findByRole("textbox");
    expect(screen.queryByTestId("side-menu")).not.toBeNull();
    rerender(<RichTextEditor value={value} variant="compact" ariaLabel="d" />);
    expect(screen.queryByTestId("side-menu")).toBeNull();
    rerender(<RichTextEditor value={value} variant="document" ariaLabel="d" readOnly />);
    expect(screen.queryByTestId("side-menu")).toBeNull();
    rerender(<RichTextEditor value={value} variant="document" ariaLabel="d" disabled />);
    expect(screen.queryByTestId("side-menu")).toBeNull();
  });

  it("marks the editor while a drag that started in it is going on", async () => {
    const { container } = render(<RichTextEditor value={value} variant="document" ariaLabel="d" />);
    const box = await screen.findByRole("textbox");
    const root = container.querySelector(".harvey-editor") as HTMLElement;
    fireEvent.dragStart(document.body);
    expect(root.hasAttribute("data-dragging")).toBe(false);
    const dataTransfer = {
      types: [] as string[],
      files: [],
      getData: () => "",
      setData: () => {},
      clearData: () => {},
      setDragImage: () => {},
      effectAllowed: "",
    };
    fireEvent.dragStart(box, { dataTransfer });
    expect(root.hasAttribute("data-dragging")).toBe(true);
    fireEvent.dragEnd(box, { dataTransfer });
    expect(root.hasAttribute("data-dragging")).toBe(false);
    fireEvent.dragStart(box, { dataTransfer });
    fireEvent.drop(box, { dataTransfer });
    expect(root.hasAttribute("data-dragging")).toBe(false);
  });

  it("⌘⇧↑ moves the block and announces its position", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const onChange = vi.fn();
    const { container } = render(<RichTextEditor value={value} onChange={onChange} variant="document" ariaLabel="d" />);
    const box = await screen.findByRole("textbox");
    const pm = viewOf(box);
    act(() => {
      pm.focus();
      // The caret in the third paragraph ("trois").
      pm.dispatch(pm.state.tr.setSelection(TextSelection.atEnd(pm.state.doc)));
    });
    fireEvent.keyDown(box, { key: "ArrowUp", ctrlKey: true, shiftKey: true });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(container.querySelector(".harvey-announcer")?.textContent).toBe("Bloc déplacé, position 2 sur 3");
    expect(JSON.stringify(onChange.mock.lastCall?.[0]).indexOf("trois")).toBeLessThan(
      JSON.stringify(onChange.mock.lastCall?.[0]).indexOf("deux"),
    );
    vi.useRealTimers();
  });
});
