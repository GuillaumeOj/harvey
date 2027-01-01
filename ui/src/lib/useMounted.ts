import { type RefObject, useEffect, useRef } from "react";

/** Whether the component is still there, for what comes back after an `await`. */
export function useMounted(): RefObject<boolean> {
  const mounted = useRef(true);
  useEffect(() => {
    // Strict mode runs the cleanup once before the component is really there.
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  return mounted;
}
