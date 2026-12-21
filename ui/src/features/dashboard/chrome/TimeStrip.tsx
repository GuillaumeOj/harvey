import { CircleAlert } from "lucide-react";
import { type ReactNode, useId } from "react";
import type { Dashboard } from "@/bindings";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { DashboardElement, isPresent, type RetryProps } from "../element";
import type { AnyCardDef } from "../registry";
import { Bar } from "./shared";

/**
 * One cell (§4). Regular and wide: label row (label, control at the right end) over the figure row. Narrow: one row,
 * label left, figure right, control at the end. Grid areas keep one DOM order (label, control, figure) for both.
 */
const CELL = cn(
  "grid items-center gap-x-3 px-4 py-2.5 grid-cols-[1fr_auto_auto] [grid-template-areas:'label_figure_control']",
  "border-surface-separateur",
  "@min-[30rem]:grid-cols-[1fr_auto] @min-[30rem]:gap-y-0.5 @min-[30rem]:py-3 @min-[30rem]:[grid-template-areas:'label_control'_'figure_figure']",
);

/**
 * The 1 px rules between cells: on top at narrow, on the left from 30 rem. Each cell sits in its element's
 * `display: contents` wrapper, so `first:` would match every cell: the rule goes on a cell whose wrapper follows another.
 */
const RULES = "[&>*+*>*]:border-t @min-[30rem]:[&>*+*>*]:border-t-0 @min-[30rem]:[&>*+*>*]:border-s";

export interface StripCellProps {
  label: string;
  /** A small control at the right end of the label row: « Arrêter », an icon link. */
  control?: ReactNode | undefined;
  /** The figure row: `StripFigure`, an empty line, or a loading or error shape. */
  children: ReactNode;
  busy?: boolean | undefined;
}

/** A time-strip cell; its label is the `h3` under the strip's hidden `h2` « Temps ». */
export function StripCell({ label, control, children, busy }: StripCellProps) {
  return (
    <div className={CELL} aria-busy={busy || undefined}>
      <h3 tabIndex={-1} className="corps min-w-0 text-muted-foreground outline-none [grid-area:label]">
        {label}
      </h3>
      {control && <div className="-my-1.5 justify-self-end [grid-area:control]">{control}</div>}
      <div className="flex min-h-[1.625rem] items-center justify-self-end [grid-area:figure] @min-[30rem]:justify-self-stretch">
        {children}
      </div>
    </div>
  );
}

/** Figure (`titre-section`, tabular; `mono` for the timer) and its secondary text, wrapping under it when narrow. */
export function StripFigure({ figure, secondary, mono }: { figure: ReactNode; secondary?: ReactNode; mono?: boolean }) {
  return (
    <p className="flex flex-wrap items-baseline gap-x-2">
      <span className={cn("titre-section text-foreground tabular-nums", mono && "font-mono")}>{figure}</span>
      {secondary !== undefined && <span className="corps text-muted-foreground">{secondary}</span>}
    </p>
  );
}

/** A cell's muted line in place of the figure (« Aucun chrono en cours », the empty state). */
export function StripNote({ children }: { children: ReactNode }) {
  return <p className="corps text-muted-foreground">{children}</p>;
}

/** The time strip (§4): one surface, cells share the width; stacked rows at narrow. */
export function TimeStrip({ children }: { children: ReactNode }) {
  const titleId = useId();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group named by its heading (dashboard-ux.md §13); a fieldset needs a legend.
    <div role="group" aria-labelledby={titleId}>
      <h2 id={titleId} className="sr-only">
        {t("dashboard.time.title")}
      </h2>
      <div
        className={cn(
          "grid overflow-hidden rounded-(--rayon-moyen) border border-border bg-card @min-[30rem]:auto-cols-fr @min-[30rem]:grid-flow-col",
          RULES,
        )}
      >
        {children}
      </div>
    </div>
  );
}

function CellError({ pending, onRetry }: RetryProps) {
  return (
    <p className="corps flex flex-wrap items-center gap-x-1.5 text-foreground">
      <CircleAlert className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      {t("dashboard.card.error")}
      <button
        type="button"
        data-dashboard-retry=""
        aria-disabled={pending || undefined}
        onClick={onRetry}
        className={cn("corps-fort rounded-(--rayon-petit) text-primary hover:underline", FOCUS_RING)}
      >
        {t("dashboard.card.retry")}
      </button>
    </p>
  );
}

/**
 * Region `time`: one strip, one cell per element. The framework draws a cell's loading, error and empty shapes; the
 * section component renders its own `StripCell`. The strip clips (its rounded corners), so a cell's focus ring is
 * drawn inside: keep controls off the cell edge.
 */
export function TimeRegion({ defs, data }: { defs: AnyCardDef[]; data: Dashboard | undefined }) {
  const present = defs.filter((def) => isPresent(def, data));
  if (present.length === 0) return null;
  return (
    <TimeStrip>
      {present.map((def) => (
        <DashboardElement
          key={def.id}
          def={def}
          data={data}
          render={({ state, content, retry }) => {
            if (state === "content") return content;
            return (
              <StripCell label={t(def.titleKey)} busy={state === "loading"}>
                {state === "loading" && <Bar className="h-5 w-28 rounded-(--rayon-petit)" />}
                {state === "error" && <CellError {...retry} />}
                {state === "empty" && <StripNote>{def.emptyKey && t(def.emptyKey)}</StripNote>}
              </StripCell>
            );
          }}
        />
      ))}
    </TimeStrip>
  );
}
