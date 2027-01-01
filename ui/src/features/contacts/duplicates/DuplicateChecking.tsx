import { LoaderCircle } from "lucide-react";
import { t } from "@/i18n";
import { ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

/**
 * « Recherche de doublons… », for the status line of a modal while there is no panel yet. Not announced. Show it when
 * `useDuplicateCheck` says `checking` and has no candidates.
 */
export function DuplicateChecking() {
  return (
    <p className="flex items-center gap-2 text-[0.75rem]/[1rem] text-muted-foreground">
      <LoaderCircle aria-hidden="true" className={cn(ICON_14, "animate-spin motion-reduce:animate-none")} />
      {t("contacts.duplicates.checking")}
    </p>
  );
}
