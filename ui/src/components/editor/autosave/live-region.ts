/**
 * A visually hidden live region owned by a component (ux-notes #52 §4), written through `createAnnouncer`. The visible
 * status and notice are never live regions themselves, so nothing is read twice. Messages only, never content.
 */
import { useCallback, useEffect, useRef } from "react";
import { type Announcer, createAnnouncer } from "../announcer";

export function useLiveRegion<T extends HTMLElement>() {
  const ref = useRef<T>(null);
  const announcer = useRef<Announcer | null>(null);
  useEffect(() => {
    const region = ref.current;
    if (!region) return;
    const created = createAnnouncer(region);
    announcer.current = created;
    return () => {
      created.dispose();
      announcer.current = null;
    };
  }, []);
  const announce = useCallback((message: string) => announcer.current?.announce(message), []);
  return { ref, announce };
}
