/**
 * The shell under the focus layer (sidebar, toolbar, the rest of the page) is `inert` and hidden from VoiceOver while
 * focus mode is on (spec decision 1, ux-notes §7). The layer is inside the shell, so the shell itself cannot be made
 * inert: every sibling of the layer and of each of its ancestors is, up to the `[data-app-shell]` root, or up to the
 * child of `<body>` that holds the layer (`#root`) when there is no shell (the e2e page). `<body>`'s own children are
 * never touched: modals, popovers and BlockNote's menus are portals there.
 *
 * Elements marked `data-focus-mode-keep` (the toaster's live region and stack) stay as they are.
 */

export const KEEP_ATTRIBUTE = "data-focus-mode-keep";

/** Makes everything around `layer` inert; returns the undo, which restores exactly what it changed. */
export function inertAround(layer: HTMLElement): () => void {
  const changed: { element: HTMLElement; ariaHidden: string | null }[] = [];
  const body = layer.ownerDocument.body;
  let node: HTMLElement = layer;
  while (node.parentElement && node.parentElement !== body) {
    const parent: HTMLElement = node.parentElement;
    for (const sibling of Array.from(parent.children)) {
      if (sibling === node || !(sibling instanceof HTMLElement)) continue;
      if (sibling.hasAttribute("inert") || sibling.hasAttribute(KEEP_ATTRIBUTE) || sibling.tagName === "SCRIPT")
        continue;
      changed.push({ element: sibling, ariaHidden: sibling.getAttribute("aria-hidden") });
      sibling.setAttribute("inert", "");
      sibling.setAttribute("aria-hidden", "true");
    }
    if (parent.hasAttribute("data-app-shell")) break;
    node = parent;
  }
  return () => {
    for (const { element, ariaHidden } of changed) {
      element.removeAttribute("inert");
      if (ariaHidden === null) element.removeAttribute("aria-hidden");
      else element.setAttribute("aria-hidden", ariaHidden);
    }
  };
}
