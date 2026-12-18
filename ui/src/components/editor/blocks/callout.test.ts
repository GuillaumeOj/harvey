import { afterEach, describe, expect, it, vi } from "vitest";
import { makeEditor, unmountEditors } from "@/test/editor";
import { ANNOUNCE_EVENT, CALLOUT_VARIANTS, isCalloutVariant, variantLabel } from "./callout";

afterEach(unmountEditors);

function calloutEditor(variant = "info") {
  const editor = makeEditor({}, [{ type: "callout", props: { variant }, content: "texte" } as never]);
  const dom = editor.prosemirrorView?.dom as HTMLElement;
  const callout = () => dom.querySelector(".harvey-callout") as HTMLElement;
  const button = () => callout().querySelector("button.harvey-callout-icon") as HTMLButtonElement;
  return { editor, dom, callout, button };
}

describe("callout block", () => {
  it("renders the icon button with the variant, its French label and the content", () => {
    const { callout, button } = calloutEditor("warning");
    expect(callout().dataset.variant).toBe("warning");
    expect(button().getAttribute("aria-label")).toBe("Type d'encadré : Attention");
    expect(button().getAttribute("aria-haspopup")).toBe("menu");
    expect(button().getAttribute("aria-expanded")).toBe("false");
    expect(button().querySelector("svg")?.getAttribute("aria-hidden")).toBe("true");
    expect(callout().querySelector(".harvey-callout-content")?.textContent).toBe("texte");
  });

  it("every variant has its own icon and label", () => {
    const shapes = new Set<string>();
    for (const variant of CALLOUT_VARIANTS) {
      const { button } = calloutEditor(variant);
      shapes.add(button().innerHTML);
      expect(button().getAttribute("aria-label")).toContain(variantLabel(variant));
      unmountEditors();
    }
    expect(shapes.size).toBe(4);
  });

  it("opens a menu of four radio items with the current one checked and focused", () => {
    const { callout, button } = calloutEditor("success");
    button().click();
    const menu = callout().querySelector("[role=menu]") as HTMLElement;
    const items = Array.from(menu.querySelectorAll<HTMLElement>("[role=menuitemradio]"));
    expect(items.map((item) => item.textContent)).toEqual(["Information", "Attention", "Succès", "Erreur"]);
    expect(items.map((item) => item.getAttribute("aria-checked"))).toEqual(["false", "false", "true", "false"]);
    expect(menu.querySelector(".harvey-callout-menu-group")?.textContent).toBe("Type d'encadré");
    expect(items.every((item) => item.querySelector("svg.harvey-callout-check") !== null)).toBe(true);
    expect(document.activeElement).toBe(items[2]);
    expect(button().getAttribute("aria-expanded")).toBe("true");
  });

  it("↑ / ↓ move without wrapping, Échap closes and focuses the button again", () => {
    const { callout, button } = calloutEditor("info");
    button().click();
    const menu = callout().querySelector("[role=menu]") as HTMLElement;
    const items = Array.from(menu.querySelectorAll<HTMLElement>("[role=menuitemradio]"));
    const key = (name: string) =>
      menu.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, cancelable: true }));
    key("ArrowUp");
    expect(document.activeElement).toBe(items[0]);
    key("ArrowDown");
    key("ArrowDown");
    expect(document.activeElement).toBe(items[2]);
    key("End");
    expect(document.activeElement).toBe(items[3]);
    key("ArrowDown");
    expect(document.activeElement).toBe(items[3]);
    key("Home");
    expect(document.activeElement).toBe(items[0]);
    key("Escape");
    expect(callout().querySelector("[role=menu]")).toBeNull();
    expect(document.activeElement).toBe(button());
    expect(button().getAttribute("aria-expanded")).toBe("false");
  });

  it("choosing a variant updates the block, announces it, and closes the menu", () => {
    const { editor, dom, callout, button } = calloutEditor("info");
    const messages: string[] = [];
    dom.addEventListener(ANNOUNCE_EVENT, (event) =>
      messages.push((event as CustomEvent<{ message: string }>).detail.message),
    );
    button().click();
    (callout().querySelector("[data-variant=error]") as HTMLElement).click();
    expect(editor.document[0]?.props).toMatchObject({ variant: "error" });
    expect(messages).toEqual(["Encadré : Erreur"]);
    expect(callout().querySelector("[role=menu]")).toBeNull();
    expect(callout().dataset.variant).toBe("error");
  });

  it("choosing a variant leaves the focus on the callout's (new) button", () => {
    const { callout, button } = calloutEditor("info");
    button().click();
    (callout().querySelector("[data-variant=error]") as HTMLElement).click();
    expect(button().getAttribute("aria-label")).toContain("Erreur");
    expect(document.activeElement).toBe(button());
  });

  it("choosing the current variant changes nothing and announces nothing", () => {
    const { editor, dom, callout, button } = calloutEditor("info");
    const heard = vi.fn();
    dom.addEventListener(ANNOUNCE_EVENT, heard);
    button().click();
    (callout().querySelector("[data-variant=info]") as HTMLElement).click();
    expect(heard).not.toHaveBeenCalled();
    expect(editor.document[0]?.props).toMatchObject({ variant: "info" });
  });

  it("the arrow keys open the menu from the button; a click outside closes it; a second click toggles it", () => {
    const { callout, button } = calloutEditor();
    button().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, cancelable: true }));
    expect(callout().querySelector("[role=menu]")).not.toBeNull();
    document.body.dispatchEvent(new Event("pointerdown", { bubbles: true }));
    expect(callout().querySelector("[role=menu]")).toBeNull();
    button().click();
    button().click();
    expect(callout().querySelector("[role=menu]")).toBeNull();
    button().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    expect(callout().querySelector("[role=menu]")).toBeNull();
  });

  it("is inert in a read-only editor", () => {
    const { editor, callout, button } = calloutEditor();
    editor.isEditable = false;
    // The block re-renders on the editable change; a click must never open the menu.
    button().click();
    expect(callout().querySelector("[role=menu]")).toBeNull();
  });

  it("follows editability changes without a re-render", () => {
    const { editor, button } = calloutEditor();
    editor.isEditable = false;
    expect(button().disabled).toBe(true);
    editor.isEditable = true;
    expect(button().disabled).toBe(false);
  });

  it("keeps the menu open once ProseMirror has seen the DOM change, and leaves its keys to it", async () => {
    const { editor, callout, button } = calloutEditor();
    button().click();
    await new Promise((resolve) => setTimeout(resolve, 50));
    const menu = callout().querySelector("[role=menu]") as HTMLElement;
    expect(menu).not.toBeNull();
    const enter = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
    menu.querySelector("[role=menuitemradio]")?.dispatchEvent(enter);
    expect(enter.defaultPrevented).toBe(false);
    expect(editor.document).toHaveLength(1);
  });

  it("isCalloutVariant", () => {
    expect(CALLOUT_VARIANTS.every(isCalloutVariant)).toBe(true);
    expect(isCalloutVariant("pirate")).toBe(false);
  });
});
