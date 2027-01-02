// Testing Library cleans up after each test by itself (vitest `globals: true`).
import "@testing-library/jest-dom/vitest";
import { installConsoleGuard } from "./consoleGuard";

installConsoleGuard();

// Radix (select, popper) needs these; jsdom has none of them (the node-environment tests have no DOM at all).
if (typeof Element !== "undefined") {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  };
  Element.prototype.hasPointerCapture ??= () => false;
  Element.prototype.releasePointerCapture ??= () => {};
  Element.prototype.scrollIntoView ??= () => {};
  // jsdom has both, only to report « Not implemented »: assigned, as `??=` would keep them. TanStack Router scrolls
  // after each navigation, and jsdom has no layout to scroll; axe-core asks a canvas to spot icon fonts, and `null`
  // is what jsdom answers after its message.
  window.scrollTo = () => {};
  HTMLCanvasElement.prototype.getContext = () => null;
}

// BlockNote's suggestion menu serialises the caret rectangle with `toJSON()`; jsdom's rectangles have none.
if (typeof Element !== "undefined") {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function getBoundingClientRect() {
    const rect = original.call(this);
    return typeof rect.toJSON === "function" ? rect : Object.assign(rect, { toJSON: () => ({ ...rect }) });
  };
}

// ProseMirror measures the caret with text-node ranges; jsdom has no layout, so they are empty.
if (typeof Range !== "undefined") {
  Range.prototype.getClientRects ??= () =>
    ({ length: 0, item: () => null, [Symbol.iterator]: [][Symbol.iterator] }) as never;
  Range.prototype.getBoundingClientRect ??= () =>
    ({ x: 0, y: 0, left: 0, top: 0, right: 0, bottom: 0, width: 0, height: 0, toJSON: () => ({}) }) as never;
}
