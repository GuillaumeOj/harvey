import { CircleAlert, Info } from "lucide-react";
import type { ReactNode } from "react";
import { ICON_14, ICON_SLOT } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

/**
 * A line about a field: an icon, a text and what to do about it. In the `notes` of a `Field`, or under the reference
 * block. `refused`: the error tone, announced as it appears.
 */
export function NoteLine({
  id,
  refused = false,
  action,
  children,
}: {
  id?: string;
  refused?: boolean;
  /** Under the text: a link, a button. */
  action?: ReactNode;
  children: ReactNode;
}) {
  const Icon = refused ? CircleAlert : Info;
  return (
    <div
      id={id}
      role={refused ? "alert" : undefined}
      className={cn("corps flex items-start gap-1.5", refused ? "text-destructive" : "text-muted-foreground")}
    >
      <span className={ICON_SLOT}>
        <Icon className={ICON_14} aria-hidden="true" />
      </span>
      <div className="flex min-w-0 flex-col items-start">
        <span>{children}</span>
        {action}
      </div>
    </div>
  );
}
