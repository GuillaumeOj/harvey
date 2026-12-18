import { act, fireEvent, render, screen } from "@testing-library/react";
import { TextSelection } from "prosemirror-state";
import type { EditorView } from "prosemirror-view";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { RichTextEditor } from "./RichTextEditor";
import type { EditorDocument } from "./schema";
import { isInsideEditor } from "./shortcut-scope";

const openLink = vi.hoisted(() => vi.fn());
vi.mock("@/lib/open-link", () => ({ openLink }));

const text = (value: string) => ({ type: "text", text: value, styles: {} });
const paragraph = (content: unknown[]) =>
  [{ id: "a", type: "paragraph", props: {}, content, children: [] }] as unknown as EditorDocument;
const plain = paragraph([text("bonjour")]);
const linked = paragraph([
  text("Voir "),
  { type: "link", href: "https://a.test", content: [text("l'arrêt")] },
  text(" ici"),
]);

const viewOf = (box: HTMLElement) => (box as unknown as { editor: { view: EditorView } }).editor.view;

async function setup(value: EditorDocument, variant: "compact" | "document" = "compact") {
  const onChange = vi.fn();
  const global = vi.fn();
  document.body.addEventListener("keydown", global);
  const view = render(<RichTextEditor value={value} onChange={onChange} variant={variant} ariaLabel="Description" />);
  const box = await screen.findByRole("textbox");
  const pm = viewOf(box);
  const select = (from: number, to = from) => {
    act(() => {
      pm.focus();
      pm.dispatch(pm.state.tr.setSelection(TextSelection.create(pm.state.doc, from, to)));
    });
  };
  const cmdK = () => fireEvent.keyDown(box, { key: "k", metaKey: true });
  const lastLinks = () => JSON.stringify(onChange.mock.lastCall?.[0] ?? null);
  return {
    ...view,
    box,
    pm,
    select,
    cmdK,
    onChange,
    global,
    lastLinks,
    cleanup: () => document.body.removeEventListener("keydown", global),
  };
}

// jsdom has no layout: ProseMirror's scroll-into-view asks for client rects.
beforeAll(() => {
  Element.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getClientRects = () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect = () => new DOMRect();
});
afterEach(() => openLink.mockClear());

describe("LinkPopover", () => {
  it("⌘K opens the create popover, focuses its field and keeps the shortcut inside the editor", async () => {
    const { cmdK, select, global, cleanup } = await setup(plain);
    select(4, 7);
    cmdK();
    const dialog = screen.getByRole("dialog", { name: "Lien" });
    expect(dialog.hasAttribute("data-harvey-editor")).toBe(true);
    expect(isInsideEditor(screen.getByRole("textbox", { name: "Lien" }))).toBe(true);
    await act(async () => {});
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Lien" }));
    expect(screen.getByText("↩ pour appliquer · Échap pour fermer")).toBeDefined();
    expect(global).not.toHaveBeenCalled();
    cleanup();
  });

  it("⌘K in a code block opens nothing, and the shortcut stays inside the editor", async () => {
    const code = [
      { id: "c", type: "codeBlock", props: {}, content: [text("let x")], children: [] },
    ] as unknown as EditorDocument;
    const { cmdK, select, global, cleanup } = await setup(code);
    select(4);
    cmdK();
    expect(screen.queryByRole("dialog", { name: "Lien" })).toBeNull();
    expect(global).not.toHaveBeenCalled();
    cleanup();
  });

  it("keeps the selected text marked while it is open, and only then", async () => {
    const { cmdK, select, box, cleanup } = await setup(plain);
    select(4, 7);
    expect(box.querySelector("[data-show-selection]")).toBeNull();
    cmdK();
    await act(async () => {});
    expect(box.querySelector("[data-show-selection]")?.textContent).toBe("onj");
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Lien" }), { key: "Escape" });
    await act(async () => {});
    expect(box.querySelector("[data-show-selection]")).toBeNull();
    cleanup();
  });

  it("applies an allowed URL to the selection with ↩, announces it and returns the focus to the editor", async () => {
    const { cmdK, select, onChange, pm } = await setup(plain);
    select(4, 7);
    cmdK();
    const field = screen.getByRole("textbox", { name: "Lien" });
    fireEvent.change(field, { target: { value: "exemple.fr" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(JSON.stringify(onChange.mock.lastCall?.[0])).toContain("https://exemple.fr");
    expect(pm.hasFocus()).toBe(true);
  });

  it("refuses javascript: with « Lien non autorisé », keeps the value, does not apply, clears on typing", async () => {
    const { cmdK, select, onChange } = await setup(plain);
    select(4, 7);
    onChange.mockClear();
    cmdK();
    const field = screen.getByRole("textbox", { name: "Lien" }) as HTMLInputElement;
    fireEvent.change(field, { target: { value: "javascript:alert(1)" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(screen.getByText("Lien non autorisé")).toBeDefined();
    expect(screen.getByText("Liens acceptés : https, mailto, tel et liens Harvey.")).toBeDefined();
    expect(field.getAttribute("aria-invalid")).toBe("true");
    expect(field.getAttribute("aria-describedby")).toContain("error");
    expect(field.value).toBe("javascript:alert(1)");
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.change(field, { target: { value: "javascript:alert(12)" } });
    expect(screen.queryByText("Lien non autorisé")).toBeNull();
    expect(field.hasAttribute("aria-invalid")).toBe(false);
  });

  it("Échap closes it and puts the focus back in the editor", async () => {
    const { cmdK, select, pm } = await setup(plain);
    select(4, 7);
    cmdK();
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Lien" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(pm.hasFocus()).toBe(true);
  });

  it("create mode closes when the user clicks or arrows back into the text", async () => {
    const { cmdK, select } = await setup(plain);
    select(2, 5);
    cmdK();
    await act(async () => {});
    expect(screen.getByRole("dialog", { name: "Lien" })).toBeDefined();
    select(7);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens in edit mode when the caret is in a link: URL, Ouvrir, modify, Supprimer le lien", async () => {
    const { select } = await setup(linked);
    select(11);
    const field = screen.getByRole("textbox", { name: "Lien" }) as HTMLInputElement;
    expect(field.value).toBe("https://a.test");
    expect(screen.getByRole("button", { name: "Ouvrir" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Modifier le lien" })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Ouvrir" }));
    expect(openLink).toHaveBeenCalledWith("https://a.test");
  });

  it("⌘K in a link opens edit mode with the focus in its field, so the keyboard reaches the actions", async () => {
    const { select, cmdK, pm } = await setup(linked);
    select(11);
    expect(pm.hasFocus()).toBe(true);
    cmdK();
    await act(async () => {});
    const field = screen.getByRole("textbox", { name: "Lien" }) as HTMLInputElement;
    expect(field.value).toBe("https://a.test");
    expect(document.activeElement).toBe(field);
  });

  it("changes the URL of an existing link", async () => {
    const { select, onChange } = await setup(linked);
    select(11);
    const field = screen.getByRole("textbox", { name: "Lien" });
    fireEvent.change(field, { target: { value: "https://b.test" } });
    fireEvent.keyDown(field, { key: "Enter" });
    expect(JSON.stringify(onChange.mock.lastCall?.[0])).toContain("https://b.test");
    expect(JSON.stringify(onChange.mock.lastCall?.[0])).not.toContain("https://a.test");
  });

  it("« Supprimer le lien » keeps the text, removes the link and closes", async () => {
    const { select, onChange, pm } = await setup(linked);
    select(11);
    fireEvent.click(screen.getByRole("button", { name: "Supprimer le lien" }));
    const json = JSON.stringify(onChange.mock.lastCall?.[0]);
    expect(json).not.toContain('"link"');
    expect(json).toContain("l'arrêt");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(pm.hasFocus()).toBe(true);
  });

  it("closes when the caret leaves the link, and Échap in edit mode does not reopen it on the same link", async () => {
    const { select } = await setup(linked);
    select(11);
    fireEvent.keyDown(screen.getByRole("textbox", { name: "Lien" }), { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
    select(12);
    expect(screen.queryByRole("dialog")).toBeNull();
    select(4);
    select(11);
    expect(screen.queryByRole("dialog")).not.toBeNull();
    select(4);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  describe("edit popover opened by the caret (the focus stays in the text)", () => {
    it("Échap in the text closes it, keeps the caret at the link and does not reopen it", async () => {
      const { select, box, pm } = await setup(linked);
      select(11);
      expect(screen.queryByRole("dialog")).not.toBeNull();
      const event = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
      act(() => {
        box.dispatchEvent(event);
      });
      expect(event.defaultPrevented).toBe(true);
      expect(screen.queryByRole("dialog")).toBeNull();
      expect(pm.state.selection.from).toBe(11);
      select(12);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("closes when the selection moves out of the link", async () => {
      const { select } = await setup(linked);
      select(11);
      expect(screen.queryByRole("dialog")).not.toBeNull();
      select(2);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("follows its link on scroll, and closes when the link has left the viewport", async () => {
      const { select, pm } = await setup(linked);
      select(11);
      const dialog = screen.getByRole("dialog") as HTMLElement;
      const at = (top: number, bottom: number) =>
        vi.spyOn(pm, "coordsAtPos").mockReturnValue({ top, bottom, left: 40, right: 60 });
      at(100, 120);
      fireEvent.scroll(document);
      expect(dialog.style.top).toBe("128px");
      at(-60, -40);
      fireEvent.scroll(document);
      expect(screen.queryByRole("dialog")).toBeNull();
    });

    it("closes on a press anywhere else (another menu), but not on the popover or on a link", async () => {
      const { select, box } = await setup(linked);
      select(11);
      fireEvent.pointerDown(screen.getByRole("button", { name: "Ouvrir" }));
      fireEvent.pointerDown(box.querySelector("a") as HTMLElement);
      expect(screen.queryByRole("dialog")).not.toBeNull();
      const elsewhere = document.createElement("button");
      document.body.append(elsewhere);
      fireEvent.pointerDown(elsewhere);
      expect(screen.queryByRole("dialog")).toBeNull();
      elsewhere.remove();
    });
  });

  it("is not there in read-only mode", async () => {
    render(<RichTextEditor value={linked} variant="compact" ariaLabel="d" readOnly />);
    await screen.findByRole("textbox");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("has no content in the console", async () => {
    const spy = vi.spyOn(console, "log");
    const { select } = await setup(linked);
    select(11);
    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
  });
});
