// Testing Library cleans up after each test by itself (vitest `globals: true`).
import "@testing-library/jest-dom/vitest";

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
  // ProseMirror's scrollIntoView and BlockNote's floating UI measure ranges; jsdom has no layout for them.
  Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
  Range.prototype.getBoundingClientRect ??= () => new DOMRect();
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
