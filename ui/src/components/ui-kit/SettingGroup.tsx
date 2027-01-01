import { type ReactNode, type Ref, useId } from "react";
import { cn } from "@/lib/utils";

/**
 * A card with an optional title (an `h2`) and an action at the title's end; a group without a title needs an
 * `ariaLabel`. `divided` draws hairlines between the rows, `spaced` the margin under the group. `card: false`:
 * the children draw their own cards. `titleRef` makes the title a place for a focus that was lost.
 */
export function SettingGroup({
  title,
  titleRef,
  ariaLabel,
  action,
  card = true,
  divided = true,
  spaced = true,
  children,
  className,
}: {
  title?: string;
  titleRef?: Ref<HTMLHeadingElement>;
  ariaLabel?: string;
  action?: ReactNode;
  card?: boolean;
  divided?: boolean;
  spaced?: boolean;
  children: ReactNode;
  className?: string;
}) {
  const titleId = useId();
  const heading = title && (
    <h2
      ref={titleRef}
      id={titleId}
      tabIndex={titleRef ? -1 : undefined}
      className="legende text-muted-foreground uppercase outline-none"
    >
      {title}
    </h2>
  );
  return (
    <section className={cn(spaced && "mb-6", className)}>
      {(heading || action) && (
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          {heading}
          {action && <div className="ml-auto">{action}</div>}
        </div>
      )}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be a rounded card with divided rows. */}
      <div
        role="group"
        aria-labelledby={title ? titleId : undefined}
        aria-label={title ? undefined : ariaLabel}
        className={cn(
          "@container",
          card && "rounded-(--rayon-moyen) border border-border bg-card",
          card && divided && "divide-y divide-border",
        )}
      >
        {children}
      </div>
    </section>
  );
}
