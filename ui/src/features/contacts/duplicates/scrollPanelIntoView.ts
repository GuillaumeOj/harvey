/** Room left above the field being typed in, for its focus ring. */
const FOCUS_MARGIN = 4;

function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

/**
 * Scrolls the body holding `panel` just enough to show it, or its title and first row when it is too tall, without
 * pushing the focused field out of view (UX brief). At once, so there is no motion to reduce.
 */
export function scrollPanelIntoView(panel: HTMLElement): void {
  const scroller = scrollerOf(panel);
  if (!scroller) return;
  const view = scroller.getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  const padding = Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
  const firstRow = panel.querySelector("li");
  const bottom =
    box.height + padding > view.height && firstRow ? firstRow.getBoundingClientRect().bottom : box.bottom + padding;
  let distance = bottom - view.bottom;
  const focused = document.activeElement;
  if (focused && scroller.contains(focused) && !panel.contains(focused)) {
    distance = Math.min(distance, focused.getBoundingClientRect().top - view.top - FOCUS_MARGIN);
  }
  if (distance > 0) scroller.scrollTop += distance;
}
