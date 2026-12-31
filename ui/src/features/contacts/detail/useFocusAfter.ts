import { type RefObject, useCallback, useLayoutEffect, useRef, useState } from "react";

/**
 * Returns `focusAfter(target, acted?)`: it focuses the element of `rootRef` carrying `attribute="target"` once it is
 * rendered (it may come with the stored record, after what asked for it has gone), unless the user has moved the focus:
 * it is only taken from `acted`, the row just acted on, or from nowhere.
 */
export function useFocusAfter<T extends string>(rootRef: RefObject<HTMLElement | null>, attribute: string) {
  const pending = useRef<{ target: T; acted: Element | null } | null>(null);
  const [, render] = useState(0);
  useLayoutEffect(() => {
    if (!pending.current) return;
    const { target, acted } = pending.current;
    const element = rootRef.current?.querySelector<HTMLElement>(`[${attribute}="${CSS.escape(target)}"]`);
    const active = document.activeElement;
    const free = active === null || active === document.body || acted?.contains(active);
    if (free && !element) return;
    pending.current = null;
    if (free) element?.focus();
  });
  const focusAfter = useCallback((target: T, acted: Element | null = null) => {
    pending.current = { target, acted };
    render((n) => n + 1);
  }, []);
  /** Forgets a focus still waited for. */
  const cancelFocus = useCallback(() => {
    pending.current = null;
  }, []);
  return { focusAfter, cancelFocus };
}
