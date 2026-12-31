import { type RefObject, useCallback, useEffect, useRef } from "react";

/** The focused element, or `null` when focus is on the body (nothing to return to). */
export function currentFocus(): HTMLElement | null {
  const active = document.activeElement;
  return active instanceof HTMLElement && active !== document.body ? active : null;
}

/** False for a control that is gone or disabled: the focus goes elsewhere. */
export const canFocus = (element: HTMLElement | null): element is HTMLElement =>
  element?.isConnected === true && !element.matches(":disabled");

/**
 * Where focus went missing inside `root`. One document `focusin` listener records the node focused last inside
 * `root` (anything focused outside clears it). The returned check gives that node back when it has since been
 * removed and focus went with it (to `body`), so the caller can put focus somewhere sensible. A window going
 * inactive fires no `focusin`, so the node is kept for when it comes back.
 */
export function useLostFocus(root: RefObject<HTMLElement | null>): () => Element | null {
  const last = useRef<Element | null>(null);
  useEffect(() => {
    const onFocusIn = (e: globalThis.FocusEvent) => {
      last.current = e.target instanceof Element && root.current?.contains(e.target) ? e.target : null;
    };
    document.addEventListener("focusin", onFocusIn);
    return () => document.removeEventListener("focusin", onFocusIn);
  }, [root]);
  return useCallback(() => {
    const active = document.activeElement;
    const node = last.current;
    return node && !node.isConnected && (active === null || active === document.body) ? node : null;
  }, []);
}

/** How long to wait for the page to render its `h1` (frames). */
const MAX_FRAMES = 120;

/**
 * Focuses the page `h1` once it is rendered: a page still loading (after the onboarding, or a navigation) has none
 * yet, so it retries for a couple of seconds.
 */
export function focusMainHeading(): void {
  let frames = 0;
  const attempt = () => {
    const heading = document.querySelector<HTMLElement>("main h1");
    if (heading) heading.focus();
    else if (++frames < MAX_FRAMES) requestAnimationFrame(attempt);
  };
  attempt();
}
