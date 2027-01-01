import { CircleAlertIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/** The error under a setting's control. `alert: false` when the live region already says it. */
export function InlineError({
  id,
  message,
  alert = true,
  className,
}: {
  id?: string;
  message: string;
  alert?: boolean;
  className?: string;
}) {
  return (
    <p
      id={id}
      role={alert ? "alert" : undefined}
      className={cn("mt-1.5 flex items-start gap-1.5 text-[0.75rem]/[1rem] text-destructive", className)}
    >
      <CircleAlertIcon className="mt-px size-[0.875rem] shrink-0" strokeWidth={1.5} aria-hidden="true" />
      <span>{message}</span>
    </p>
  );
}
