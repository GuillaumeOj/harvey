import { CheckIcon, LoaderCircleIcon } from "lucide-react";
import { ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

export type SaveFeedbackState = "saving" | "shown" | "fading";

/** « Enregistrement… » / « Enregistré » beside a field's label; the caller announces it. */
export function SaveFeedback({
  state,
  savingLabel,
  savedLabel,
}: {
  state: SaveFeedbackState | null | undefined;
  savingLabel: string;
  savedLabel: string;
}) {
  if (!state) return null;
  const saving = state === "saving";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "etiquette inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-texte-secondaire transition-opacity duration-150 motion-reduce:transition-none",
        state === "fading" && "opacity-0",
      )}
    >
      {saving ? (
        <LoaderCircleIcon className={cn(ICON_14, "animate-spin motion-reduce:animate-none")} strokeWidth={1.5} />
      ) : (
        <CheckIcon className={cn(ICON_14, "text-statut-succes")} strokeWidth={1.5} />
      )}
      {saving ? savingLabel : savedLabel}
    </span>
  );
}
