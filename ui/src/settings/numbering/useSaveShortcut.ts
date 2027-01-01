import { useEffect, useEffectEvent } from "react";
import { isModalOpen } from "@/app/shortcuts";

/** ⌘S anywhere in the section. WebKit must not take it, even when there is nothing to save. */
export function useSaveShortcut(save: () => void): void {
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.key.toLowerCase() !== "s" || !event.metaKey || event.shiftKey || event.ctrlKey || event.altKey) return;
    event.preventDefault();
    if (!event.repeat && !isModalOpen()) save();
  });
  useEffect(() => {
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
}
