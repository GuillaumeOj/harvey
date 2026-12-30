import { CircleDashedIcon } from "lucide-react";
import { ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

/** Under a field whose text is kept but not saved yet. */
export function HeldNote({ id, children }: { id: string; children: string }) {
  return (
    <p id={id} role="status" className="etiquette flex items-start gap-2 text-texte-secondaire">
      <CircleDashedIcon className={cn(ICON_14, "mt-0.5")} strokeWidth={1.5} aria-hidden="true" />
      <span>{children}</span>
    </p>
  );
}
