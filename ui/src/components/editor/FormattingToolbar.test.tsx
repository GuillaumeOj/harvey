import { BlockNoteView } from "@blocknote/shadcn";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { makeEditor, unmountEditors } from "@/test/editor";
import { focusToolbar, HarveyFormattingToolbar } from "./FormattingToolbar";
import { markEditorPortal } from "./shortcut-scope";

afterEach(() => {
  // Unmount first: the editor going away would update a mounted view.
  cleanup();
  unmountEditors();
});

function setup() {
  const editor = makeEditor();
  const view = render(
    <div data-harvey-editor="">
      <BlockNoteView
        editor={editor as never}
        formattingToolbar={false}
        applyThemedRoot={markEditorPortal}
        sideMenu={false}
        slashMenu={false}
      >
        <HarveyFormattingToolbar />
      </BlockNoteView>
    </div>,
  );
  return { editor, ...view };
}

describe("HarveyFormattingToolbar", () => {
  it("is a named toolbar of the editor with the design's buttons only", () => {
    setup();
    const toolbar = screen.getByRole("toolbar", { name: "Mise en forme" });
    expect(toolbar.hasAttribute("data-harvey-editor")).toBe(true);
    const names = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names.join("|")).toMatch(/Gras/);
    expect(names.join("|")).toMatch(/Italique/);
    expect(names.join("|")).toMatch(/Souligné/);
    expect(names.join("|")).toMatch(/Barré/);
    expect(names.join("|")).toMatch(/Code/);
    expect(screen.getAllByRole("separator").length).toBe(2);
    expect(names.join("|")).not.toMatch(/Aligner|Commenter|commentaire/i);
  });

  it("← → Home End move between the buttons and wrap; Échap goes back to the editor", () => {
    const { editor } = setup();
    const toolbar = screen.getByRole("toolbar");
    const buttons = Array.from(toolbar.querySelectorAll<HTMLElement>("button:not([disabled])"));
    expect(buttons.length).toBeGreaterThan(4);
    act(() => buttons[0]?.focus());
    const key = (name: string) => fireEvent.keyDown(document.activeElement as Element, { key: name });
    key("ArrowRight");
    expect(document.activeElement).toBe(buttons[1]);
    key("ArrowLeft");
    key("ArrowLeft");
    expect(document.activeElement).toBe(buttons.at(-1));
    key("Home");
    expect(document.activeElement).toBe(buttons[0]);
    key("End");
    expect(document.activeElement).toBe(buttons.at(-1));
    key("Escape");
    expect(editor.prosemirrorView?.hasFocus()).toBe(true);
  });

  it("⌥F10 focus helper finds the open toolbar and reports it", () => {
    const { container } = setup();
    let found = false;
    act(() => {
      found = focusToolbar(container);
    });
    expect(found).toBe(true);
    expect(document.activeElement?.closest("[role=toolbar]")).not.toBeNull();
  });

  it("focusToolbar reports false when no toolbar is open", () => {
    const { container, unmount } = setup();
    unmount();
    expect(focusToolbar(container)).toBe(false);
  });
});
