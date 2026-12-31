import { CheckIcon, CircleAlertIcon } from "lucide-react";
import type { ReactNode } from "react";
import { ICON, ICON_14, ICON_SLOT } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

/** Help, hints and details: 12/16, the size of `SettingRow`'s help. */
export const SMALL = "text-[0.75rem]/[1rem]";

/** An error under the control it is about. */
export function ErrorLine({ id, className, children }: { id?: string; className?: string; children: ReactNode }) {
  return (
    <p id={id} role="alert" className={cn("corps flex items-start gap-1.5 text-destructive", className)}>
      <span className={ICON_SLOT}>
        <CircleAlertIcon className={ICON_14} strokeWidth={1.5} aria-hidden="true" />
      </span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}

/** What was just done. Silent: the caller announces it. */
export function DoneLine({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <p className={cn("corps flex items-start gap-2 text-foreground", className)}>
      <span className={ICON_SLOT}>
        <CheckIcon className={cn(ICON, "text-statut-succes")} strokeWidth={1.5} aria-hidden="true" />
      </span>
      <span className="min-w-0">{children}</span>
    </p>
  );
}
