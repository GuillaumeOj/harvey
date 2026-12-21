import type { LinkProps } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { type ReactNode, useId } from "react";
import type { Dashboard } from "@/bindings";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { DashboardElement, type ElementState, isPresent, type RetryProps } from "../element";
import { type AnyCardDef, type CardSpan, DEFAULT_SPAN } from "../registry";
import { Bar, ErrorMessage, RetryButton, SeeAllLink } from "./shared";

/** Static class names, so Tailwind sees them: regular (≥ 30 rem) and wide (≥ 68 rem) column spans. */
const REGULAR_SPAN = { 1: "@min-[30rem]:col-span-1", 2: "@min-[30rem]:col-span-2" } as const;
const WIDE_SPAN = { 1: "@min-[68rem]:col-span-1", 2: "@min-[68rem]:col-span-2", 3: "@min-[68rem]:col-span-3" } as const;

export function spanClasses(span: CardSpan = DEFAULT_SPAN): string {
  return `${REGULAR_SPAN[span.regular]} ${WIDE_SPAN[span.wide]}`;
}

/** Skeleton widths: span 1 → 3 bars, span 2 or more → 4 (§5.2). */
const BARS_SPAN_1 = ["w-full", "w-4/5", "w-3/5"];
const BARS_SPAN_2 = ["w-full", "w-[92%]", "w-4/5", "w-[56%]"];

export interface DashboardCardProps {
  title: string;
  state: ElementState;
  seeAll?: { to: LinkProps["to"]; label?: string | undefined; name?: string | undefined } | undefined;
  /** Warning accent; content state only. */
  warning?: boolean | undefined;
  /** Empty state line. */
  emptyText?: string | undefined;
  /** Four skeleton bars instead of three. */
  wide?: boolean | undefined;
  retry?: RetryProps | undefined;
  className?: string | undefined;
  children?: ReactNode | undefined;
}

/**
 * The card chrome (dashboard-ux.md §5): title `h2`, optional « Voir tout », body, and the loading, empty, error and
 * warning shapes. Its own `@container`, so a body can adapt to the card's width (§5.3, the error row from 30 rem).
 */
export function DashboardCard({
  title,
  state,
  seeAll,
  warning = false,
  emptyText,
  wide = false,
  retry,
  className,
  children,
}: DashboardCardProps) {
  const titleId = useId();
  const accent = warning && state === "content";
  const showSeeAll = seeAll && (state === "content" || state === "empty");
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group named by its heading (dashboard-ux.md §13); a fieldset needs a legend.
    <div
      role="group"
      aria-labelledby={titleId}
      aria-busy={state === "loading" || undefined}
      className={cn(
        "@container flex flex-col gap-3 rounded-(--rayon-moyen) border border-border bg-card p-4",
        accent && "border-statut-attention bg-statut-attention-fond",
        className,
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-x-2 gap-y-1">
        <h2 id={titleId} tabIndex={-1} className="titre-carte flex items-center gap-2 text-foreground outline-none">
          {accent && (
            <TriangleAlert
              role="img"
              aria-label={t("dashboard.card.warning")}
              className="size-4 shrink-0 text-statut-attention"
            />
          )}
          {/* Keeps « Attention » and the title apart in the accessible name. */}
          {accent && " "}
          {title}
        </h2>
        {showSeeAll && (
          <SeeAllLink
            to={seeAll.to}
            label={seeAll.label ?? t("dashboard.see_all")}
            name={seeAll.name ?? t("dashboard.see_all.label", { title })}
          />
        )}
      </div>
      <div className="flex flex-1 flex-col">
        {state === "loading" && (
          <div className="flex flex-col gap-2">
            {(wide ? BARS_SPAN_2 : BARS_SPAN_1).map((width) => (
              <Bar key={width} className={cn("h-3 rounded-(--rayon-petit)", width)} />
            ))}
          </div>
        )}
        {state === "empty" && <p className="corps min-h-14 text-muted-foreground">{emptyText}</p>}
        {state === "error" && (
          <div className="flex flex-col items-start gap-2 @min-[30rem]:flex-row @min-[30rem]:items-center @min-[30rem]:gap-4">
            <ErrorMessage />
            {retry && <RetryButton {...retry} />}
          </div>
        )}
        {state === "content" && children}
      </div>
    </div>
  );
}

/** A card's footer: buttons in a row, pinned to the bottom of a stretched card. */
export function CardFooter({ children }: { children: ReactNode }) {
  return <div className="mt-auto flex flex-wrap gap-2 pt-3">{children}</div>;
}

/** Region `cards`: 1 / 2 / 3 columns (narrow / regular / wide), rows stretched, never `dense`. */
export function CardsRegion({ defs, data }: { defs: AnyCardDef[]; data: Dashboard | undefined }) {
  const present = defs.filter((def) => isPresent(def, data));
  if (present.length === 0) return null;
  return (
    <div className="grid grid-cols-1 gap-3 @min-[30rem]:grid-cols-2 @min-[68rem]:grid-cols-3">
      {present.map((def) => (
        <DashboardElement
          key={def.id}
          def={def}
          data={data}
          render={({ state, content, retry }) => {
            const span = def.span ?? DEFAULT_SPAN;
            const section = data ? def.select(data) : undefined;
            return (
              <DashboardCard
                title={t(def.titleKey)}
                state={state}
                seeAll={
                  def.seeAll && {
                    to: def.seeAll.to,
                    label: def.seeAll.labelKey && t(def.seeAll.labelKey),
                    name: def.seeAll.nameKey && t(def.seeAll.nameKey),
                  }
                }
                warning={state === "content" && section != null && def.accent?.(section) === "warning"}
                emptyText={def.emptyKey && t(def.emptyKey)}
                wide={Math.max(span.wide, span.regular) > 1}
                retry={retry}
                className={spanClasses(span)}
              >
                {content}
              </DashboardCard>
            );
          }}
        />
      ))}
    </div>
  );
}
