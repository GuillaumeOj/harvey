import { type RefObject, useEffect } from "react";

/** Marks `ref`'s element `data-window-inactive` while the window is in the background; no React state, no re-render. */
export function useWindowInactiveAttribute(ref: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const update = () => {
      if (ref.current) ref.current.toggleAttribute("data-window-inactive", !document.hasFocus());
    };
    update();
    window.addEventListener("focus", update);
    window.addEventListener("blur", update);
    return () => {
      window.removeEventListener("focus", update);
      window.removeEventListener("blur", update);
    };
  }, [ref]);
}
