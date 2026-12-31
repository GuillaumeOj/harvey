import { CircleAlert } from "lucide-react";
import { ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

/** An error of a whole form (not of one field), at its top. */
export function FormBanner({ message }: { message: string }) {
  return (
    <div role="alert" className="flex items-start gap-2 rounded-(--rayon-petit) bg-statut-erreur-fond p-3">
      <CircleAlert className={cn(ICON, "mt-0.5 text-destructive")} aria-hidden="true" />
      <p className="corps text-foreground">{message}</p>
    </div>
  );
}
