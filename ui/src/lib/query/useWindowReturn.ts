import { useEffect, useRef } from "react";

/**
 * Calls `onReturn` on the window's `focus` and when the page becomes visible again. TanStack's focus manager only
 * listens to `visibilitychange`, which a Tauri window switch does not fire, and the global `refetchOnWindowFocus` is
 * off.
 */
export function useWindowReturn(onReturn: () => void): void {
  const latest = useRef(onReturn);
  latest.current = onReturn;
  useEffect(() => {
    const onFocus = () => latest.current();
    const onVisible = () => {
      if (document.visibilityState === "visible") onFocus();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, []);
}
