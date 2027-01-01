import type { LucideIcon } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

const TONES = {
  attention: { box: "border-statut-attention/35 bg-statut-attention-fond", icon: "text-statut-attention" },
  success: { box: "border-statut-succes/35 bg-statut-succes-fond", icon: "text-statut-succes" },
} as const;

/** A tinted block with an icon, an optional title and a body; `children` go under the text, aligned with it. */
export function Notice({
  tone,
  icon: Icon,
  title,
  body,
  titleId,
  bodyId,
  children,
  className,
  ...props
}: Omit<ComponentProps<"div">, "title"> & {
  tone: keyof typeof TONES;
  icon: LucideIcon;
  title?: string;
  body: string;
  titleId?: string;
  bodyId?: string;
  children?: ReactNode;
}) {
  return (
    <div {...props} className={cn("flex gap-2.5 rounded-(--rayon-moyen) border p-3", TONES[tone].box, className)}>
      <Icon className={cn(ICON, "mt-px", TONES[tone].icon)} strokeWidth={1.5} aria-hidden="true" />
      <div className="min-w-0 flex-1 text-foreground">
        {title && (
          <p id={titleId} className="corps-fort">
            {title}
          </p>
        )}
        <p id={bodyId} className="corps">
          {body}
        </p>
        {children}
      </div>
    </div>
  );
}
