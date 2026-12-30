import { type ReactNode, useId } from "react";
import { cn } from "@/lib/utils";

/**
 * A card with an optional title (an `h2`) and an action at the title's end; a group without a title needs an
 * `ariaLabel`. `divided` draws hairlines between the rows, `spaced` the margin under the group.
 */
export function SettingGroup({
  title,
  ariaLabel,
  action,
  divided = true,
  spaced = true,
  children,
  className,
}: {
  title?: string;
  ariaLabel?: string;
  action?: ReactNode;
  divided?: boolean;
  spaced?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  const heading = title && (
    <h2 id={titleId} className="legende text-muted-foreground uppercase">
      {title}
    </h2>
  );
  return (
    <section className={cn(spaced && "mb-6", className)}>
      {action ? (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          {heading}
          <div className="ml-auto">{action}</div>
        </div>
      ) : (
        heading && <div className="mb-2">{heading}</div>
      )}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be a rounded card with divided rows. */}
      <div
        role="group"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : ariaLabel}
        className={cn(
          "@container rounded-(--rayon-moyen) border border-border bg-card",
          divided && "divide-y divide-border",
        )}
      >
        {children}
      </div>
    </section>
  );
}
