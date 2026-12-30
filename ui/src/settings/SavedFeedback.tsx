import { CheckIcon } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";
import { SAVED_FADE_MS, SAVED_VISIBLE_MS } from "@/components/ui-kit/form/saveTiming";
import { cn } from "@/lib/utils";

/** « Enregistré » stays this long, then fades (ux §3.2). */
export { SAVED_FADE_MS, SAVED_VISIBLE_MS };

export type Saved = "shown" | "fading" | null;

/** The state of « Enregistré »: shown, then fading, then gone. */
export function useSavedFeedback() {
  const [saved, setSaved] = useState<Saved>(null);
  const timers = useRef<ReturnType<typeof setTimeout>[]>([]);

  const stop = useCallback(() => {
    for (const timer of timers.current) clearTimeout(timer);
    timers.current = [];
  }, []);

  const clearSaved = useCallback(() => {
    stop();
    setSaved(null);
  }, [stop]);

  const showSaved = useCallback(() => {
    stop();
    setSaved("shown");
    timers.current = [
      setTimeout(() => setSaved("fading"), SAVED_VISIBLE_MS),
      setTimeout(() => setSaved(null), SAVED_VISIBLE_MS + SAVED_FADE_MS),
    ];
  }, [stop]);

  useEffect(() => stop, [stop]);

  return { saved, showSaved, clearSaved };
}

/** The short text beside a control (« Enregistré », « Modification… »). Silent: the live region announces. */
export function SavedFeedback({
  label,
  check = false,
  fading = false,
  className,
}: {
  label: string;
  check?: boolean;
  fading?: boolean;
  className?: string;
}) {
  return (
    <span
      aria-hidden="true"
      className={cn(
        "flex items-center gap-1 whitespace-nowrap text-[0.75rem]/[1rem] text-muted-foreground transition-opacity duration-150 motion-reduce:transition-none",
        fading && "opacity-0",
        className,
      )}
    >
      {check && <CheckIcon className="size-[0.875rem] text-statut-succes" strokeWidth={1.5} />}
      {label}
    </span>
  );
}
