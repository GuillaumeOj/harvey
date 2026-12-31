import { afterEach, describe, expect, it, vi } from "vitest";
import { escapeLeavesFocus, OVERLAY_SELECTOR } from "./escape";
import { inertAround } from "./shell-inert";
import { addFocusTarget, pickFocusTarget } from "./targets";

afterEach(() => {
  document.body.innerHTML = "";
});

const escapeKey = (target: EventTarget, init: KeyboardEventInit = {}) => {
  const event = new KeyboardEvent("keydown", { key: "Escape", cancelable: true, ...init });
  Object.defineProperty(event, "target", { value: target });
  return event;
};

describe("escapeLeavesFocus", () => {
  it("is true for a plain Échap inside the layer or on the body, false for other keys or targets", () => {
    const layer = document.createElement("div");
    const inside = document.createElement("p");
    layer.append(inside);
    document.body.append(layer);
    expect(escapeLeavesFocus(escapeKey(inside), layer)).toBe(true);
    expect(escapeLeavesFocus(escapeKey(document.body), layer)).toBe(true);
    expect(escapeLeavesFocus(escapeKey(document.documentElement), layer)).toBe(true);
    expect(escapeLeavesFocus(escapeKey(inside, { key: "Enter" }), layer)).toBe(false);
    expect(escapeLeavesFocus(escapeKey(window), layer)).toBe(false);
    const prevented = escapeKey(inside);
    prevented.preventDefault();
    expect(escapeLeavesFocus(prevented, layer)).toBe(false);
  });

  it("is not for a layer that a full-window screen made inert, even from the body", () => {
    document.body.innerHTML = '<div id="root"><div id="layer"></div></div>';
    const layer = document.getElementById("layer") as HTMLElement;
    expect(escapeLeavesFocus(escapeKey(document.body), layer)).toBe(true);
    document.getElementById("root")?.setAttribute("inert", "");
    expect(escapeLeavesFocus(escapeKey(document.body), layer)).toBe(false);
  });

  it("ignores an overlay left open inside the inert shell, which nothing can close", () => {
    const shell = document.createElement("aside");
    shell.setAttribute("inert", "");
    const stuck = document.createElement("div");
    stuck.setAttribute("role", "listbox");
    shell.append(stuck);
    const layer = document.createElement("div");
    const inside = document.createElement("p");
    layer.append(inside);
    document.body.append(shell, layer);
    expect(escapeLeavesFocus(escapeKey(inside), layer)).toBe(true);
    const live = document.createElement("div");
    live.setAttribute("role", "menu");
    document.body.append(live);
    expect(escapeLeavesFocus(escapeKey(inside), layer)).toBe(false);
  });

  it("names every editor overlay that takes Échap first", () => {
    for (const selector of [".harvey-menu", ".harvey-link-popover", "[data-harvey-toolbar]", '[role="menu"]'])
      expect(OVERLAY_SELECTOR).toContain(selector);
    expect(OVERLAY_SELECTOR).toContain('[data-slot="tooltip-content"]');
  });
});

describe("inertAround", () => {
  it("inerts the siblings up to the shell root, leaves what is next to the shell, and restores the previous attributes", () => {
    document.body.innerHTML = `
      <div id="outside"></div>
      <div data-app-shell>
        <a id="skip" href="#main">skip</a>
        <nav id="nav" aria-hidden="false"></nav>
        <div id="already" inert></div>
        <main><h1 id="heading">Page</h1><section><div id="layer"></div><script></script></section></main>
      </div>
      <div id="kept"></div>`;
    const byId = (id: string) => document.getElementById(id) as HTMLElement;
    const undo = inertAround(byId("layer"));
    for (const id of ["skip", "nav", "heading"]) {
      expect(byId(id).hasAttribute("inert")).toBe(true);
      expect(byId(id).getAttribute("aria-hidden")).toBe("true");
    }
    expect(byId("kept").hasAttribute("inert")).toBe(false);
    expect(byId("outside").hasAttribute("inert")).toBe(false);
    expect(document.querySelector("script")?.hasAttribute("inert")).toBe(false);
    // No ancestor of the layer is touched.
    for (const ancestor of [
      byId("layer").parentElement,
      document.querySelector("main"),
      document.querySelector("[data-app-shell]"),
    ])
      expect(ancestor?.hasAttribute("inert")).toBe(false);

    undo();
    expect(byId("skip").hasAttribute("inert")).toBe(false);
    expect(byId("skip").hasAttribute("aria-hidden")).toBe(false);
    expect(byId("nav").getAttribute("aria-hidden")).toBe("false");
    expect(byId("already").hasAttribute("inert")).toBe(true);
  });

  it("without a shell, stops at the child of the body (the page root)", () => {
    document.body.innerHTML = `<div id="portal"></div><div id="root"><p id="other"></p><div id="layer"></div></div>`;
    inertAround(document.getElementById("layer") as HTMLElement);
    expect(document.getElementById("other")?.hasAttribute("inert")).toBe(true);
    expect(document.getElementById("portal")?.hasAttribute("inert")).toBe(false);
  });
});

describe("focus targets", () => {
  it("picks the one that is on, else the one holding the focus, else the first; removal is idempotent", () => {
    const a = document.createElement("div");
    const b = document.createElement("div");
    const field = document.createElement("input");
    b.append(field);
    const target = (root: HTMLElement | null, on = false) => ({
      root: () => root,
      active: () => on,
      toggle: vi.fn(),
    });
    const first = target(a);
    const second = target(b);
    const detached = target(null);
    const removeFirst = addFocusTarget(first);
    const removeDetached = addFocusTarget(detached);
    const removeSecond = addFocusTarget(second);
    expect(pickFocusTarget(field)).toBe(second);
    expect(pickFocusTarget(null)).toBe(first);
    const on = target(document.createElement("div"), true);
    const removeOn = addFocusTarget(on);
    expect(pickFocusTarget(field)).toBe(on);
    for (const remove of [removeOn, removeFirst, removeFirst, removeDetached, removeSecond]) remove();
    expect(pickFocusTarget()).toBeUndefined();
  });
});
