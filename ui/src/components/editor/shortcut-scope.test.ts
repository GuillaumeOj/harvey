import { describe, expect, it } from "vitest";
import { EDITOR_SCOPE_ATTRIBUTE, editorScopeProps, isInsideEditor, isKey, markEditorPortal } from "./shortcut-scope";

describe("isInsideEditor", () => {
  it("is true inside an editor root or an editor portal, text nodes included", () => {
    expect(EDITOR_SCOPE_ATTRIBUTE).toBe("data-harvey-editor");
    expect(editorScopeProps).toEqual({ "data-harvey-editor": "" });
    const root = document.createElement("div");
    root.setAttribute(EDITOR_SCOPE_ATTRIBUTE, "");
    const field = document.createElement("input");
    root.append(field);
    const portal = document.createElement("div");
    portal.setAttribute(EDITOR_SCOPE_ATTRIBUTE, "");
    const text = document.createTextNode("lien");
    portal.append(text);
    document.body.append(root, portal);
    try {
      expect(isInsideEditor(root)).toBe(true);
      expect(isInsideEditor(field)).toBe(true);
      expect(isInsideEditor(text)).toBe(true);
    } finally {
      root.remove();
      portal.remove();
    }
  });

  it("is false outside, for null, the window and non-DOM targets", () => {
    const outside = document.createElement("button");
    document.body.append(outside);
    expect(isInsideEditor(outside)).toBe(false);
    expect(isInsideEditor(null)).toBe(false);
    expect(isInsideEditor(window)).toBe(false);
    expect(isInsideEditor(new EventTarget())).toBe(false);
    expect(isInsideEditor(document.createTextNode("orphelin"))).toBe(false);
    outside.remove();
  });

  it("works on a keyboard event's target (the #40 ⌘K contract)", () => {
    const root = document.createElement("div");
    root.setAttribute(EDITOR_SCOPE_ATTRIBUTE, "");
    document.body.append(root);
    let inside: boolean | undefined;
    document.addEventListener("keydown", (event) => (inside = isInsideEditor(event.target)), { once: true });
    root.dispatchEvent(new KeyboardEvent("keydown", { key: "k", metaKey: true, bubbles: true }));
    expect(inside).toBe(true);
    root.remove();
  });
});

describe("markEditorPortal", () => {
  it("gives a portal root the scope marker, so ⌘K inside it stays in the editor", () => {
    const portal = document.createElement("div");
    const inner = document.createElement("button");
    portal.append(inner);
    document.body.append(portal);
    expect(isInsideEditor(inner)).toBe(false);
    markEditorPortal(portal);
    expect(isInsideEditor(inner)).toBe(true);
    portal.remove();
  });
});

describe("isKey", () => {
  it("compares case-insensitively and tolerates a keydown with no key", () => {
    expect(isKey(new KeyboardEvent("keydown", { key: "K" }), "k")).toBe(true);
    expect(isKey(new KeyboardEvent("keydown", { key: "a" }), "k")).toBe(false);
    const keyless = new KeyboardEvent("keydown");
    Object.defineProperty(keyless, "key", { value: undefined });
    expect(isKey(keyless, "k")).toBe(false);
  });
});
