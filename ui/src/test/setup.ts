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
}
