import { createContext, type ReactNode, useContext } from "react";
import { useLiveRegion } from "@/components/editor/live-region";

export const AnnounceContext = createContext<(message: string) => void>(() => {});

/** Posts a message to the window's one polite live region (« Langue : enregistré », ux §3.2). */
export const useAnnounce = (): ((message: string) => void) => useContext(AnnounceContext);

/** Owns that region. Mounted once per window. */
export function AnnounceProvider({ children }: { children: ReactNode }) {
  const { ref, announce } = useLiveRegion<HTMLDivElement>();
  return (
    <AnnounceContext value={announce}>
      {children}
      <div ref={ref} role="status" aria-live="polite" aria-atomic="true" data-announcer className="sr-only" />
    </AnnounceContext>
  );
}
