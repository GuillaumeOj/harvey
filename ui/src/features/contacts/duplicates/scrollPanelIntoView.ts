import { FORM_BANNER_ATTRIBUTE } from "@/components/ui-kit/FormBanner";

/** Room left above what must stay visible: the focus ring of the field being typed in. */
const FOCUS_MARGIN = 4;

function scrollerOf(element: HTMLElement): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

/**
 * Scrolls the body holding `panel` just enough to show it, or its title and first row when it is too tall, without
 * pushing the focused field out of view (UX brief). When no field has the focus, the form's banner stays
 * visible instead: a check that runs again after a failed creation can bring the panel just after the banner. At once,
 * so there is no motion to reduce.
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
  const typing = focused !== null && scroller.contains(focused) && !panel.contains(focused);
  const kept = (typing ? focused : scroller.querySelector(`[${FORM_BANNER_ATTRIBUTE}]`))?.getBoundingClientRect();
  // One already scrolled out above has nothing left to keep in view.
  if (kept && kept.bottom > view.top) distance = Math.min(distance, kept.top - view.top - FOCUS_MARGIN);
  if (distance > 0) scroller.scrollTop += distance;
}
