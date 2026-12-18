import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";

/** The row classes shared by `SettingRow`, the skeleton rows and the read-only rows of À propos. */
export const ROW_BASE =
  "flex min-h-(--reglages-ligne-hauteur-min) flex-wrap items-start gap-x-4 gap-y-2 px-4 py-(--reglages-ligne-padding-y)";

/** A card of rows with an optional title (an `h2`); a group without a title needs an `ariaLabel`. */
export function SettingGroup({
  title,
  ariaLabel,
  children,
  className,
}: {
  title?: string;
  ariaLabel?: string;
  children: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  return (
    <section className={cn("mb-6", className)}>
      {title && (
        <h2 id={titleId} className="legende mb-2 text-muted-foreground">
          {title}
        </h2>
      )}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be a rounded card with divided rows. */}
      <div
        role="group"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : ariaLabel}
        className="@container divide-y divide-border rounded-(--rayon-moyen) border border-border bg-card"
      >
        {children}
      </div>
    </section>
  );
}
