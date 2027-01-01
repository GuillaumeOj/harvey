import { FORM_BANNER_ATTRIBUTE } from "@/components/ui-kit/FormBanner";

/** Room left above what must stay visible: the focus ring of the field being typed in. */
const FOCUS_MARGIN = 4;

function scrollerOf(element: Element): HTMLElement | null {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (/auto|scroll/.test(getComputedStyle(node).overflowY)) return node;
  }
  return null;
}

/** The focused field of `scroller`. An open list holds the focus outside of it: the field is then the one it opened from. */
function focusedFieldIn(scroller: HTMLElement): Element | null {
  const focused = document.activeElement;
  if (!focused || scroller.contains(focused)) return focused;
  const openers = [...scroller.querySelectorAll('[aria-expanded="true"][aria-controls]')];
  return (
    openers.find((opener) => document.getElementById(opener.getAttribute("aria-controls") ?? "")?.contains(focused)) ??
    null
  );
}

/** The focused field of the same scrolling body, when it comes after `element` and is not inside it. */
export function focusedFieldAfter(element: HTMLElement): Element | null {
  const scroller = scrollerOf(element);
  const focused = scroller && focusedFieldIn(scroller);
  if (!focused || element.contains(focused)) return null;
  return element.compareDocumentPosition(focused) & Node.DOCUMENT_POSITION_FOLLOWING ? focused : null;
}

/**
 * Scrolls the body holding `field` so that it is at `top` on screen again. It measures where the field is now: nothing
 * is left to correct when the browser's own scroll anchoring already did it.
 */
export function scrollFieldBackTo(field: Element, top: number): void {
  const scroller = scrollerOf(field);
  const distance = field.getBoundingClientRect().top - top;
  if (scroller && distance !== 0) scroller.scrollTop += distance;
}

/**
 * Scrolls the body holding `panel` just enough to show it, or its title and first row when it is too tall, without
 * pushing the focused field out of view (UX brief). When no field has the focus, the form's banner stays
 * visible instead: a check that runs again after a failed creation can bring the panel just after the banner. At once,
 * so there is no motion to reduce. Nothing to do when the focused field is after the panel: `HeldField` keeps it in
 * place, and it wins over showing the panel.
 */
export function scrollPanelIntoView(panel: HTMLElement): void {
  const scroller = scrollerOf(panel);
  if (!scroller || focusedFieldAfter(panel)) return;
  const view = scroller.getBoundingClientRect();
  const box = panel.getBoundingClientRect();
  const padding = Number.parseFloat(getComputedStyle(scroller).paddingBottom) || 0;
  const firstRow = panel.querySelector("li");
  const bottom =
    box.height + padding > view.height && firstRow ? firstRow.getBoundingClientRect().bottom : box.bottom + padding;
  let distance = bottom - view.bottom;
  const focused = focusedFieldIn(scroller);
  const typing = focused !== null && !panel.contains(focused);
  const kept = (typing ? focused : scroller.querySelector(`[${FORM_BANNER_ATTRIBUTE}]`))?.getBoundingClientRect();
  // One already scrolled out above has nothing left to keep in view.
  if (kept && kept.bottom > view.top) distance = Math.min(distance, kept.top - view.top - FOCUS_MARGIN);
  if (distance > 0) scroller.scrollTop += distance;
}
