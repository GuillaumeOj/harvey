import { CircleAlert, Info, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

/** Marks an error banner, for what scrolls the form and must not push it out of view. */
export const FORM_BANNER_ATTRIBUTE = "data-form-banner";

const TONES = {
  error: { box: "bg-statut-erreur-fond", icon: "text-destructive", Icon: CircleAlert },
  warning: { box: "bg-statut-attention-fond", icon: "text-statut-attention", Icon: TriangleAlert },
  info: { box: "bg-statut-info-fond", icon: "text-statut-info", Icon: Info },
} as const;

/** A notice about a whole form (not one field): an error at its top, a warning with what to do about it, or what it is for. */
export function FormBanner({
  message,
  tone = "error",
  id,
  children,
}: {
  message: string;
  tone?: keyof typeof TONES;
  /** On the message, for an `aria-describedby`. */
  id?: string;
  /** Under the message: a link, an action. */
  children?: ReactNode;
}) {
  const { box, icon, Icon } = TONES[tone];
  return (
    <div
      role={tone === "info" ? undefined : "alert"}
      {...(tone === "error" && { [FORM_BANNER_ATTRIBUTE]: "" })}
      className={cn("flex items-start gap-2 rounded-(--rayon-petit) p-3", box)}
    >
      <Icon className={cn(ICON, "mt-0.5", icon)} aria-hidden="true" />
      <div className="flex min-w-0 flex-col items-start gap-1">
        <p id={id} className="corps text-foreground">
          {message}
        </p>
        {children}
      </div>
    </div>
  );
}
