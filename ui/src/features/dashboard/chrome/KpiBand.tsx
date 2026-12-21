import type { LinkProps } from "@tanstack/react-router";
import { TriangleAlert } from "lucide-react";
import { type ReactNode, useId } from "react";
import type { Dashboard } from "@/bindings";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { DashboardElement, type ElementState, isPresent, type RetryProps } from "../element";
import { formatDashboardMonth } from "../query";
import type { AnyCardDef } from "../registry";
import { Bar, ErrorMessage, FramedRow, RetryButton, SeeAllLink } from "./shared";

/** 6 / 3 / 2 tiles per row (wide / regular / narrow), 1 under 20 rem. */
const TILE_GRID = "grid grid-cols-1 gap-3 @min-[20rem]:grid-cols-2 @min-[30rem]:grid-cols-3 @min-[68rem]:grid-cols-6";
const TILE = "flex min-h-24 flex-col gap-0.5 rounded-(--rayon-moyen) border border-border bg-card px-4 py-3";
const SKELETON_TILES = 6;

export interface KpiTileProps {
  label: string;
  figure: ReactNode;
  /** One `corps` line under the figure (or after the progress bar). */
  context?: ReactNode | undefined;
  /** Percent of the target; draws the 4 px bar before the context (full, and the context under it, at ≥ 100). */
  progress?: number | undefined;
  accent?: "warning" | undefined;
}

/** One KPI tile (§3.2): label, figure, context. A `li` of the band's list. */
export function KpiTile({ label, figure, context, progress, accent }: KpiTileProps) {
  const warning = accent === "warning";
  const reached = progress !== undefined && progress >= 100;
  return (
    <li className={cn(TILE, warning && "border-statut-attention bg-statut-attention-fond")}>
      <span className="corps flex items-center gap-1.5 text-muted-foreground">
        {warning && (
          <TriangleAlert
            role="img"
            aria-label={t("dashboard.card.warning")}
            className="size-3.5 shrink-0 text-statut-attention"
          />
        )}
        {warning && " "}
        {label}
      </span>
      <span className="chiffre text-foreground tabular-nums">{figure}</span>
      {(context !== undefined || progress !== undefined) && (
        <div className="corps flex flex-wrap items-center gap-x-2 gap-y-1 text-muted-foreground">
          {progress !== undefined && (
            <div
              aria-hidden="true"
              className={cn("h-1 overflow-hidden rounded-full bg-surface-separateur", reached ? "basis-full" : "w-20")}
            >
              <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(progress, 100)}%` }} />
            </div>
          )}
          {context}
        </div>
      )}
    </li>
  );
}

function TileSkeleton() {
  return (
    <li className={cn(TILE, "gap-2.5")}>
      <Bar className="h-2.5 w-1/2 rounded-full" />
      <Bar className="h-5 w-[70%] rounded-full" />
      <Bar className="h-2.5 w-[85%] rounded-full" />
    </li>
  );
}

export interface KpiBandProps {
  title: string;
  /** « décembre 2026 », absent while loading. */
  month?: string | undefined;
  link?: { to: LinkProps["to"]; label: string; name: string } | undefined;
  state: ElementState;
  errorText?: string | undefined;
  emptyText?: string | undefined;
  retry?: RetryProps | undefined;
  /** The tiles (`KpiTile`). */
  children?: ReactNode | undefined;
}

/** The KPI band (§3): heading row, then the tiles; its own frames are the tiles. */
export function KpiBand({ title, month, link, state, errorText, emptyText, retry, children }: KpiBandProps) {
  const titleId = useId();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group named by its heading (dashboard-ux.md §13); a fieldset needs a legend.
    <div
      role="group"
      aria-labelledby={titleId}
      aria-busy={state === "loading" || undefined}
      className="flex flex-col gap-2"
    >
      <div className="flex flex-wrap items-baseline gap-x-2">
        <h2 id={titleId} tabIndex={-1} className="titre-carte text-foreground outline-none">
          {title}
        </h2>
        {month && state !== "loading" && <span className="corps text-muted-foreground">{month}</span>}
        {link && (
          <span className="ms-auto">
            <SeeAllLink {...link} />
          </span>
        )}
      </div>
      {state === "loading" && (
        <ul className={TILE_GRID}>
          {Array.from({ length: SKELETON_TILES }, (_, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: identical placeholders.
            <TileSkeleton key={i} />
          ))}
        </ul>
      )}
      {state === "error" && (
        <FramedRow className="min-h-24">
          <ErrorMessage text={errorText} />
          {retry && <RetryButton {...retry} />}
        </FramedRow>
      )}
      {state === "empty" && (
        <FramedRow className="corps min-h-24 text-muted-foreground">
          <p>{emptyText}</p>
        </FramedRow>
      )}
      {state === "content" && <ul className={TILE_GRID}>{children}</ul>}
    </div>
  );
}

/** Region `kpis`: one band per element. The section component renders its `KpiTile`s. */
export function KpisRegion({ defs, data }: { defs: AnyCardDef[]; data: Dashboard | undefined }) {
  const present = defs.filter((def) => isPresent(def, data));
  if (present.length === 0) return null;
  return (
    <>
      {present.map((def) => (
        <DashboardElement
          key={def.id}
          def={def}
          data={data}
          render={({ state, content, retry }) => (
            <KpiBand
              title={t(def.titleKey)}
              month={data && formatDashboardMonth(data.today)}
              link={
                def.seeAll && {
                  to: def.seeAll.to,
                  label: t(def.seeAll.labelKey ?? "dashboard.see_all"),
                  name: t(def.seeAll.nameKey ?? def.seeAll.labelKey ?? "dashboard.see_all"),
                }
              }
              state={state}
              errorText={def.errorKey && t(def.errorKey)}
              emptyText={def.emptyKey && t(def.emptyKey)}
              retry={retry}
            >
              {content}
            </KpiBand>
          )}
        />
      ))}
    </>
  );
}
