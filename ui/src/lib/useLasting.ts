import { useEffect, useState } from "react";

/** True once `pending` has lasted `delay` ms without a break. */
export function useLasting(pending: boolean, delay: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setLasting(true), delay);
    return () => {
      clearTimeout(timer);
      setLasting(false);
    };
  }, [pending, delay]);
  return pending && lasting;
}
