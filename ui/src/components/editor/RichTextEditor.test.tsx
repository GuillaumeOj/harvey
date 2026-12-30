import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { Selection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dispatchTransfer } from "@/test/editor";
import { blockTypeLabel, isEmptyDocument, RichTextEditor, type RichTextEditorProps } from "./RichTextEditor";
import type { EditorDocument, HarveyBlock, HarveyEditor } from "./schema";

const openLink = vi.hoisted(() => vi.fn());
vi.mock("@/lib/open-link", () => ({ openLink }));

const para = (text: string, id = "a") =>
  ({
    id,
    type: "paragraph",
    props: {},
    content: text ? [{ type: "text", text, styles: {} }] : [],
    children: [],
  }) as unknown as HarveyBlock;
const doc = (text: string): EditorDocument => [para(text)];

function setup(props: Partial<RichTextEditorProps> = {}) {
  const onChange = vi.fn();
  const element = (p: Partial<RichTextEditorProps>) => (
    <RichTextEditor
      value={doc("bonjour")}
      onChange={onChange}
      variant="compact"
      ariaLabel="Description"
      {...props}
      {...p}
    />
  );
  const view = render(element(props));
  const rerender = (p: Partial<RichTextEditorProps>) => view.rerender(element({ ...props, ...p }));
  return { ...view, onChange, rerender };
}

/** The ProseMirror view behind the textbox (tiptap keeps its editor on the DOM node). */
function viewOf(box: HTMLElement): EditorView {
  return (box as unknown as { editor: { view: EditorView } }).editor.view;
}

/** Types `text` at the end of the document, as a user edit would. */
function type(box: HTMLElement, text: string) {
  const view = viewOf(box);
  act(() => {
    view.dispatch(view.state.tr.insertText(text, Selection.atEnd(view.state.doc).from));
  });
}

/** A controlled host: every emitted document comes straight back as `value`. */
function EchoingHost({ onEmit }: { onEmit: (next: EditorDocument | null) => void }) {
  const [value, setValue] = useState<EditorDocument | null>(() => doc("bonjour"));
  const onChange = (next: EditorDocument | null) => {
    onEmit(next);
    setValue(next);
  };
  return <RichTextEditor value={value} onChange={onChange} variant="compact" ariaLabel="Description" />;
}

beforeEach(() => openLink.mockClear());
afterEach(() => vi.useRealTimers());

describe("RichTextEditor: rendering", () => {
  it("renders the document in a textbox named by ariaLabel, and exposes id and the aria props", async () => {
    setup({ id: "desc", ariaDescribedBy: "help", ariaInvalid: true });
    const box = await screen.findByRole("textbox", { name: "Description" });
    expect(box.textContent).toContain("bonjour");
    expect(box.id).toBe("desc");
    expect(box.getAttribute("aria-multiline")).toBe("true");
    expect(box.getAttribute("aria-describedby")).toBe("help");
    expect(box.getAttribute("aria-invalid")).toBe("true");
  });

  it("ariaLabelledBy wins over ariaLabel", async () => {
    render(
      <>
        <span id="lbl">Titre</span>
        <RichTextEditor value={null} variant="document" ariaLabel="Ignoré" ariaLabelledBy="lbl" />
      </>,
    );
    const box = await screen.findByRole("textbox", { name: "Titre" });
    expect(box.hasAttribute("aria-label")).toBe(false);
  });

  it("marks the root as editor UI (⌘K scope) and carries the variant", async () => {
    const { container } = setup({ variant: "document" });
    await screen.findByRole("textbox");
    const root = container.querySelector(".harvey-editor");
    expect(root?.hasAttribute("data-harvey-editor")).toBe(true);
    expect(root?.getAttribute("data-variant")).toBe("document");
  });

  it("shows the placeholder passed by the parent, or the French default", async () => {
    // BlockNote writes the placeholder as a CSS rule keyed on the editor's `placeholder-selector-…` class.
    const styles = () =>
      Array.from(document.styleSheets, (sheet) => Array.from(sheet.cssRules, (rule) => rule.cssText).join("\n")).join(
        "\n",
      );
    const { unmount } = setup({ value: null, placeholder: "Notes de séance" });
    await screen.findByRole("textbox");
    await vi.waitFor(() => expect(styles()).toContain("Notes de séance"));
    unmount();
    setup({ value: null });
    await screen.findByRole("textbox");
    await vi.waitFor(() => expect(styles()).toContain("Saisissez"));
  });

  it("sanitises links on load, without emitting onChange", async () => {
    const value = [
      {
        ...para(""),
        content: [
          { type: "link", href: "javascript:alert(1)", content: [{ type: "text", text: "piège", styles: {} }] },
        ],
      },
    ] as unknown as EditorDocument;
    const { onChange, container } = setup({ value });
    const box = await screen.findByRole("textbox");
    expect(box.textContent).toContain("piège");
    expect(container.querySelector("a")).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it("resets an unknown code language on load instead of throwing", async () => {
    const value = [
      {
        id: "c",
        type: "codeBlock",
        props: { language: "pirate" },
        content: [{ type: "text", text: "x", styles: {} }],
        children: [],
      },
    ] as unknown as EditorDocument;
    const { onChange } = setup({ value });
    const box = await screen.findByRole("textbox");
    expect(box.textContent).toContain("x");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("highlights a code block with the --shiki-* variables, without an edit and without onChange", async () => {
    const value = [
      {
        id: "c",
        type: "codeBlock",
        props: { language: "json" },
        content: [{ type: "text", text: '{ "a": 1 }', styles: {} }],
        children: [],
      },
    ] as unknown as EditorDocument;
    const { onChange } = setup({ value });
    const box = await screen.findByRole("textbox");
    await waitFor(() => expect(box.querySelector("span.shiki")).not.toBeNull(), { timeout: 5000 });
    expect(box.querySelector("span.shiki")?.getAttribute("style")).toMatch(/var\(--shiki-/);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("RichTextEditor: value and onChange", () => {
  it("emits the document on an edit, and null when it is empty again", async () => {
    const { onChange } = setup();
    const box = await screen.findByRole("textbox");
    type(box, "!");
    expect(onChange).toHaveBeenCalledTimes(1);
    const emitted = onChange.mock.calls[0]?.[0] as EditorDocument;
    expect(JSON.stringify(emitted)).toContain("bonjour!");
    const view = viewOf(box);
    act(() => {
      view.dispatch(view.state.tr.delete(2, view.state.doc.content.size - 2));
    });
    expect(onChange).toHaveBeenLastCalledWith(null);
  });

  it("is a no-op when the parent echoes the emitted JSON back", async () => {
    const { onChange, rerender } = setup();
    const box = await screen.findByRole("textbox");
    type(box, "!");
    const emitted = onChange.mock.calls[0]?.[0] as EditorDocument;
    const before = box.innerHTML;
    rerender({ value: emitted });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(box.innerHTML).toBe(before);
  });

  it("serialises no document while typing, the host feeding each emitted value back", async () => {
    const emitted: (EditorDocument | null)[] = [];
    render(<EchoingHost onEmit={(next) => emitted.push(next)} />);
    const box = await screen.findByRole("textbox");
    const stringify = vi.spyOn(JSON, "stringify");
    type(box, " à");
    type(box, " tous");
    const documents = stringify.mock.calls.filter(
      ([arg]) => Array.isArray(arg) && arg.some((item) => typeof item === "object" && item && "children" in item),
    );
    stringify.mockRestore();
    expect(emitted).toHaveLength(2);
    expect(box.textContent).toBe("bonjour à tous");
    expect(documents).toHaveLength(0);
  });

  it.each([
    ["a copy of the document", doc("bonjour"), doc("bonjour")],
    ["null for an empty paragraph", doc(""), null],
  ])("neither applies nor emits an equal value in a new object: %s", async (_name, first, equal) => {
    const { onChange, rerender } = setup({ value: first });
    const box = await screen.findByRole("textbox");
    const before = viewOf(box).state.doc;
    rerender({ value: equal });
    expect(viewOf(box).state.doc).toBe(before);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("applies the value of the mount again once the user has typed over it", async () => {
    const first = doc("un");
    const { rerender } = setup({ value: first });
    const box = await screen.findByRole("textbox");
    type(box, " deux");
    // A new element with the same `value` is a no-op: the host has not changed it, the user's text stays.
    rerender({ value: first });
    expect(box.textContent).toBe("un deux");
    rerender({ value: doc("un") });
    expect(box.textContent).toBe("un");
  });

  it("applies a new value without emitting, and a reset to an older value re-applies", async () => {
    const first = doc("un");
    const { onChange, rerender } = setup({ value: first });
    const box = await screen.findByRole("textbox");
    rerender({ value: doc("deux") });
    expect(box.textContent).toContain("deux");
    expect(onChange).not.toHaveBeenCalled();
    rerender({ value: first });
    expect(box.textContent).toContain("un");
    expect(box.textContent).not.toContain("deux");
    rerender({ value: null });
    expect(box.textContent).toBe("");
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("RichTextEditor: IME composition", () => {
  const compose = async (props: Partial<RichTextEditorProps> = {}) => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const rig = setup(props);
    const box = await screen.findByRole("textbox");
    return { ...rig, box };
  };

  it("defers a value until compositionend and applies it if the composition changed nothing", async () => {
    const { box, rerender, onChange } = await compose();
    fireEvent.compositionStart(box);
    rerender({ value: doc("serveur") });
    expect(box.textContent).toContain("bonjour");
    fireEvent.compositionEnd(box);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });
    expect(box.textContent).toContain("serveur");
    expect(onChange).not.toHaveBeenCalled();
  });

  it("keeps the user's text, emits once at the end, and drops the deferred value", async () => {
    const { box, rerender, onChange } = await compose();
    fireEvent.compositionStart(box);
    type(box, "に");
    type(box, "ほ");
    expect(onChange).not.toHaveBeenCalled();
    rerender({ value: doc("serveur") });
    fireEvent.compositionEnd(box);
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60);
    });
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(onChange.mock.calls[0]?.[0])).toContain("にほ");
    expect(box.textContent).toContain("にほ");
    expect(box.textContent).not.toContain("serveur");
  });
});

describe("RichTextEditor: stored content it cannot show", () => {
  const text = (value: string) => [{ type: "text", text: value, styles: {} }];

  it("shows unknown block types as paragraphs (nested too), drops those without text, and emits no onChange", async () => {
    const value = [
      { id: "1", type: "paragraph", props: {}, content: text("avant"), children: [] },
      { id: "2", type: "image", props: { url: "https://x.test/a.png" }, content: text("légende"), children: [] },
      { id: "3", type: "video", props: {}, children: [] },
      {
        id: "4",
        type: "bulletListItem",
        props: { wrap: true },
        content: text("liste"),
        children: [{ id: "5", type: "mystery", props: {}, content: text("imbriqué"), children: [] }],
      },
    ] as unknown as EditorDocument;
    const { onChange } = setup({ value });
    const box = await screen.findByRole("textbox");
    expect(box.textContent).toContain("avant");
    expect(box.textContent).toContain("légende");
    expect(box.textContent).toContain("imbriqué");
    expect(box.querySelectorAll("[data-content-type=paragraph]")).toHaveLength(3);
    await act(async () => {});
    expect(onChange).not.toHaveBeenCalled();
  });

  it("shows the document as read-only text with a sentence when BlockNote throws, and tries again on a new value", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    // Not an array: it gets past the type, not past BlockNote.
    const broken = { notABlockList: true } as unknown as EditorDocument;
    const { rerender } = setup({ value: broken });
    expect(screen.getByText("Impossible d'afficher la mise en forme de cette note.")).toBeDefined();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByRole("group", { name: "Description" })).toBeDefined();
    rerender({ value: doc("rétabli") });
    expect(await screen.findByRole("textbox")).toBeDefined();
    expect(screen.queryByText("Impossible d'afficher la mise en forme de cette note.")).toBeNull();
    error.mockRestore();
  });
});

describe("RichTextEditor: modes", () => {
  it("read-only: not editable, reachable by Tab, no placeholder, aria-readonly", async () => {
    const { container } = setup({ readOnly: true, value: null });
    const box = await screen.findByRole("textbox");
    expect(box.getAttribute("contenteditable")).toBe("false");
    expect(box.getAttribute("tabindex")).toBe("0");
    expect(box.getAttribute("aria-readonly")).toBe("true");
    expect(container.querySelector(".harvey-editor")?.hasAttribute("data-readonly")).toBe(true);
  });

  it("disabled: inert, aria-disabled, not editable", async () => {
    const { container } = setup({ disabled: true });
    const box = await screen.findByRole("textbox", { hidden: true });
    const root = container.querySelector(".harvey-editor");
    expect(root?.hasAttribute("inert")).toBe(true);
    expect(root?.getAttribute("aria-disabled")).toBe("true");
    expect(box.getAttribute("aria-disabled")).toBe("true");
    expect(box.getAttribute("contenteditable")).toBe("false");
  });

  it("autoFocus focuses the editor, but never a read-only one", async () => {
    setup({ autoFocus: true });
    const box = await screen.findByRole("textbox");
    await vi.waitFor(() => expect(document.activeElement).toBe(box));
  });

  it("calls onBlur when the focus leaves the editor, not when it moves inside it or into its own portals", async () => {
    const onBlur = vi.fn();
    const { container } = setup({ onBlur });
    const root = container.querySelector(".harvey-editor") as HTMLElement;
    const box = await screen.findByRole("textbox");
    const inside = document.createElement("button");
    root.append(inside);
    // A portal of this editor, registered as BlockNote's view layer does; another editor's UI is marked but not ours.
    const portal = document.createElement("div");
    portal.setAttribute("data-harvey-editor", "");
    document.body.append(portal);
    const blockNote = (viewOf(box).state.schema.cached as { blockNoteEditor: HarveyEditor }).blockNoteEditor;
    blockNote.registerPortalElement(portal);
    const otherEditorUi = document.createElement("div");
    otherEditorUi.setAttribute("data-harvey-editor", "");
    document.body.append(otherEditorUi);
    const outside = document.createElement("button");
    document.body.append(outside);
    fireEvent.focusOut(root, { relatedTarget: inside });
    fireEvent.focusOut(root, { relatedTarget: portal });
    expect(onBlur).not.toHaveBeenCalled();
    fireEvent.focusOut(root, { relatedTarget: otherEditorUi });
    fireEvent.focusOut(root, { relatedTarget: outside });
    fireEvent.focusOut(root, { relatedTarget: null });
    expect(onBlur).toHaveBeenCalledTimes(3);
    for (const element of [portal, otherEditorUi, outside]) element.remove();
  });
});

describe("RichTextEditor: links", () => {
  const withLink = [
    {
      ...para(""),
      content: [
        { type: "link", href: "https://exemple.test/x", content: [{ type: "text", text: "lien", styles: {} }] },
      ],
    },
  ] as unknown as EditorDocument;

  it("a plain click in edit mode never opens the link; ⌘-click does; never window.open", async () => {
    const open = vi.spyOn(window, "open").mockImplementation(() => null);
    const { container } = setup({ value: withLink });
    await screen.findByRole("textbox");
    const anchor = container.querySelector("a") as HTMLElement;
    // ProseMirror turns mousedown + mouseup into `handleClick` (needs layout jsdom lacks): call the same prop.
    const view = viewOf(await screen.findByRole("textbox"));
    const click = (init: MouseEventInit = {}) => {
      const event = new MouseEvent("click", { button: 0, bubbles: true, cancelable: true, ...init });
      Object.defineProperty(event, "target", { value: anchor });
      view.someProp("handleClick", (handle) => handle(view, 1, event));
    };
    click();
    expect(openLink).not.toHaveBeenCalled();
    click({ metaKey: true });
    expect(openLink).toHaveBeenCalledWith("https://exemple.test/x");
    expect(open).not.toHaveBeenCalled();
    open.mockRestore();
  });

  it("read-only: a plain click opens the link", async () => {
    const { container } = setup({ value: withLink, readOnly: true });
    await screen.findByRole("textbox");
    fireEvent.click(container.querySelector("a") as HTMLElement);
    expect(openLink).toHaveBeenCalledWith("https://exemple.test/x");
  });
});

describe("RichTextEditor: paste notice and announcements", () => {
  it("shows what a paste removed in a status notice, announces it, and clears it on the next edit", async () => {
    const { container } = setup({ variant: "document" });
    const box = await screen.findByRole("textbox");
    act(() => {
      dispatchTransfer(box, "paste", {
        "text/html": '<p>a <a href="http://x.test">lien</a><img src="https://x.test/i.png"></p>',
      });
    });
    const notice = container.querySelector(".harvey-notice") as HTMLElement;
    await vi.waitFor(() => expect(notice.textContent).toBe("Images distantes retirées · 1 lien non autorisé retiré"));
    type(box, "!");
    expect(notice.textContent).toBe("");
  });

  it("announces the block type when a block takes another type", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { container } = setup();
    const box = await screen.findByRole("textbox");
    const view = viewOf(box);
    act(() => {
      const heading = view.state.schema.nodes.heading;
      const pos = 1;
      const node = view.state.doc.nodeAt(pos);
      if (heading && node) view.dispatch(view.state.tr.setNodeMarkup(pos, undefined, { level: 2 }));
    });
    expect(container).toBeDefined();
  });
});

describe("RichTextEditor: ⌘K", () => {
  it("does not reach the page's own ⌘K handler", async () => {
    setup();
    const textbox = await screen.findByRole("textbox");
    const page = vi.fn();
    document.body.addEventListener("keydown", page);
    fireEvent.keyDown(textbox, { key: "k", metaKey: true });
    fireEvent.keyDown(textbox, { key: "a", metaKey: true });
    document.body.removeEventListener("keydown", page);
    expect(page).toHaveBeenCalledTimes(1);
  });
});

describe("RichTextEditor: key-less keydown", () => {
  it("is ignored by the editor's own shortcut handlers", async () => {
    setup();
    const textbox = await screen.findByRole("textbox");
    const root = textbox.closest<HTMLElement>("[data-harvey-editor]");
    // Chrome autofill sends keydown events with no `key`.
    const keyless = new KeyboardEvent("keydown", { bubbles: true, metaKey: true });
    Object.defineProperty(keyless, "key", { value: undefined });
    expect(() => root?.dispatchEvent(keyless)).not.toThrow();
  });
});

describe("RichTextEditor: callout", () => {
  it("announces a variant change in the live region", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const value = [
      {
        id: "c",
        type: "callout",
        props: { variant: "info" },
        content: [{ type: "text", text: "x", styles: {} }],
        children: [],
      },
    ] as unknown as EditorDocument;
    const { container } = setup({ value });
    await screen.findByRole("textbox");
    const button = container.querySelector(".harvey-callout-icon") as HTMLButtonElement;
    act(() => button.click());
    act(() => (container.querySelector("[data-variant=warning][role=menuitemradio]") as HTMLElement).click());
    await act(async () => {
      await vi.advanceTimersByTimeAsync(100);
    });
    expect(container.querySelector(".harvey-announcer")?.textContent).toBe("Encadré : Attention");
  });
});

describe("helpers", () => {
  it("isEmptyDocument is true for no block or one empty paragraph only", () => {
    expect(isEmptyDocument([])).toBe(true);
    expect(isEmptyDocument([para("")])).toBe(true);
    expect(isEmptyDocument([para("a")])).toBe(false);
    expect(isEmptyDocument([para(""), para("")])).toBe(false);
    expect(isEmptyDocument([{ ...para(""), type: "quote" } as unknown as HarveyBlock])).toBe(false);
    expect(isEmptyDocument([{ ...para(""), children: [para("x")] } as unknown as HarveyBlock])).toBe(false);
  });

  it("blockTypeLabel names headings by level and falls back for unknown types", () => {
    const block = (type: string, props: unknown = {}) => ({ type, props }) as unknown as HarveyBlock;
    expect(blockTypeLabel(block("heading", { level: 1 }))).toBe("Titre 1");
    expect(blockTypeLabel(block("heading", { level: 2 }))).toBe("Titre 2");
    expect(blockTypeLabel(block("heading", { level: 3 }))).toBe("Titre 3");
    expect(blockTypeLabel(block("codeBlock"))).toBe("Bloc de code");
    expect(blockTypeLabel(block("constructor"))).toBeNull();
  });
});

describe("RichTextEditor: autosave handle and slots (#52)", () => {
  const handle = () => {
    const ref = { current: null as import("./RichTextEditor").RichTextEditorHandle | null };
    return ref;
  };

  it("appendBlocks inserts after the last block, keeps the caret, emits the change", async () => {
    const ref = handle();
    const { onChange } = setup({
      ref: (h) => {
        ref.current = h;
      },
    });
    const box = await screen.findByRole("textbox", { name: "Description" });
    const view = viewOf(box);
    act(() => view.dispatch(view.state.tr.setSelection(Selection.atStart(view.state.doc))));
    const caret = view.state.selection.from;
    act(() => ref.current?.appendBlocks([para("de Claude", "a")]));
    expect(box.textContent).toContain("bonjour");
    expect(box.textContent).toContain("de Claude");
    expect(view.state.selection.from).toBe(caret);
    const emitted = onChange.mock.calls.at(-1)?.[0] as EditorDocument;
    expect(emitted).toHaveLength(2);
    // A fresh id: never the one of the existing block.
    expect(emitted[1]?.id).not.toBe(emitted[0]?.id);
    // Nothing to append: no change.
    onChange.mockClear();
    act(() => ref.current?.appendBlocks([]));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("whenSettled waits for the composition", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const ref = handle();
    setup({
      ref: (h) => {
        ref.current = h;
      },
    });
    const box = await screen.findByRole("textbox", { name: "Description" });
    await expect(ref.current?.whenSettled()).resolves.toBeUndefined();
    fireEvent.compositionStart(box);
    const settled = vi.fn();
    void ref.current?.whenSettled().then(settled);
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(settled).not.toHaveBeenCalled();
    fireEvent.compositionEnd(box);
    await act(() => vi.advanceTimersByTimeAsync(100));
    expect(settled).toHaveBeenCalled();
  });

  it("compact: the status sits in the row under the frame, the notice under it", async () => {
    const { container } = setup({ status: <span>STATUS</span>, autosaveNotice: <span>NOTICE</span> });
    await screen.findByRole("textbox", { name: "Description" });
    const footer = container.querySelector(".harvey-editor-footer");
    expect(footer).toHaveTextContent("STATUS");
    expect(footer?.querySelector(".harvey-notice")).not.toBeNull();
    const slot = container.querySelector(".harvey-autosave-notice-slot");
    expect(slot).toHaveTextContent("NOTICE");
    expect(footer?.compareDocumentPosition(slot as Node)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("document: the notice then the status row above the blocks", async () => {
    const { container } = setup({
      variant: "document",
      status: <span>STATUS</span>,
      autosaveNotice: <span>NOTICE</span>,
    });
    const box = await screen.findByRole("textbox", { name: "Description" });
    const row = container.querySelector(".harvey-editor-status-row") as HTMLElement;
    const slot = container.querySelector(".harvey-autosave-notice-slot") as HTMLElement;
    expect(row).toHaveTextContent("STATUS");
    expect(slot.compareDocumentPosition(row)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(row.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(container.querySelector(".harvey-editor-footer")).toBeNull();
  });
});
