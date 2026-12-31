/** The dashboard card of prospects: a donut and its legend (dashboard-ux.md §6, clients-ux.md §13). */
import { Link } from "@tanstack/react-router";
import { type CSSProperties, useState } from "react";
import type { ProspectsByStatus_Serialize } from "@/bindings";
import { StatusDot } from "@/components/ui-kit";
import { Bar } from "@/features/dashboard/chrome/shared";
import { DASHBOARD_ORDER, registerDashboardCard } from "@/features/dashboard/registry";
import { t, tn } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { formatInteger, formatPercentBp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { prospectSegments, type Segment } from "./prospectSegments";

/** 112 px across, a ring of 16 px. */
const RING = { centre: 56, radius: 48, width: 16 };

const fill = ({ status }: Segment) =>
  ({ "--segment": status ? `var(--liste-${status.color})` : "var(--surface-bordure-controle)" }) as CSSProperties;

const keyOf = ({ status }: Segment) => status?.id ?? "other";

const faded = (lit: string | null, key: string) =>
  cn("transition-opacity duration-120", lit !== null && lit !== key && "opacity-40");

interface Highlight {
  /** The segment the pointer or the focus is on. */
  lit: string | null;
  onHover: (key: string | null) => void;
}

/** Where the gap after `before` prospects is, from 12 o'clock, clockwise. */
function gapLine(before: number, total: number) {
  const angle = (before / total) * 2 * Math.PI;
  const at = (radius: number) => [RING.centre + radius * Math.sin(angle), RING.centre - radius * Math.cos(angle)];
  const [x1, y1] = at(RING.radius - RING.width / 2);
  const [x2, y2] = at(RING.radius + RING.width / 2);
  return { x1, y1, x2, y2 };
}

function Donut({ segments, total, lit, onHover }: Highlight & { segments: Segment[]; total: number }) {
  let before = 0;
  const arcs = segments.map((segment) => {
    const arc = { segment, start: before };
    before += segment.count;
    return arc;
  });
  return (
    <div className="relative size-28 shrink-0">
      <svg viewBox="0 0 112 112" className="size-full" aria-hidden="true">
        {arcs.map(({ segment, start }) => (
          <circle
            key={keyOf(segment)}
            data-segment={keyOf(segment)}
            cx={RING.centre}
            cy={RING.centre}
            r={RING.radius}
            fill="none"
            strokeWidth={RING.width}
            // In prospects, not in pixels.
            pathLength={total}
            strokeDasharray={`${segment.count} ${total - segment.count}`}
            strokeDashoffset={-start}
            transform={`rotate(-90 ${RING.centre} ${RING.centre})`}
            style={fill(segment)}
            className={cn("stroke-(--segment) forced-colors:stroke-[CanvasText]", faded(lit, keyOf(segment)))}
            onPointerEnter={() => onHover(keyOf(segment))}
            onPointerLeave={() => onHover(null)}
          />
        ))}
        {segments.length > 1 &&
          arcs.map(({ segment, start }) => (
            <line
              key={keyOf(segment)}
              data-gap
              {...gapLine(start, total)}
              strokeWidth={2}
              className="stroke-card forced-colors:stroke-[Canvas]"
            />
          ))}
      </svg>
      <p className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
        <span className="titre-section text-foreground tabular-nums">{formatInteger(total)}</span>{" "}
        <span className="corps text-muted-foreground">
          {tn("dashboard.prospects_by_status.total", total)}
          <span className="sr-only"> {tn("clients.noun.prospect", total)}</span>
        </span>
      </p>
    </div>
  );
}

function LegendRow({
  segment,
  lit,
  onHover,
  onFocus,
}: Highlight & { segment: Segment; onFocus: Highlight["onHover"] }) {
  const { status, count, share } = segment;
  const key = keyOf(segment);
  const row = cn("corps flex min-h-6 items-center gap-2 rounded-(--rayon-petit) px-1 py-[3px]", faded(lit, key));
  const percent = formatPercentBp(share * 100);
  const content = (
    <>
      {status ? (
        <StatusDot color={status.color} />
      ) : (
        <span aria-hidden="true" style={fill(segment)} className="size-2 shrink-0 rounded-full bg-(--segment)" />
      )}
      <span className="wrap-anywhere min-w-0 flex-1 text-foreground">
        {status?.label ?? t("dashboard.prospects_by_status.others")}
      </span>
      <span className="min-w-6 text-right text-foreground tabular-nums">{formatInteger(count)}</span>
      <span className="min-w-11 text-right text-muted-foreground tabular-nums">{percent}</span>
    </>
  );
  return (
    <li onPointerEnter={() => onHover(key)} onPointerLeave={() => onHover(null)}>
      {status ? (
        <Link
          to="/prospects"
          search={{ statut: status.id }}
          aria-label={tn("dashboard.prospects_by_status.row", count, { status: status.label, share: percent })}
          className={cn(row, FOCUS_RING)}
          onFocus={() => onFocus(key)}
          onBlur={() => onFocus(null)}
        >
          {content}
        </Link>
      ) : (
        <div className={row}>{content}</div>
      )}
    </li>
  );
}

export function ProspectsByStatusCard({ section }: { section: ProspectsByStatus_Serialize }) {
  const { total, segments } = prospectSegments(section);
  const [hovered, setHovered] = useState<string | null>(null);
  const [focused, setFocused] = useState<string | null>(null);
  const lit = hovered ?? focused;
  return (
    <div className="flex items-center gap-4 @max-[20rem]:flex-col">
      <Donut segments={segments} total={total} lit={lit} onHover={setHovered} />
      <ul
        // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the role of a list without markers.
        role="list"
        className="m-0 min-w-0 flex-1 list-none p-0 @max-[20rem]:w-full"
      >
        {segments.map((segment) => (
          <LegendRow key={keyOf(segment)} segment={segment} lit={lit} onHover={setHovered} onFocus={setFocused} />
        ))}
      </ul>
    </div>
  );
}

/** A ring and three bars, while the dashboard is read. */
function Skeleton() {
  return (
    <div className="flex items-center gap-4 @max-[20rem]:flex-col">
      <div aria-hidden="true" className="size-28 shrink-0 rounded-full border-16 border-surface-separateur" />
      <div className="flex flex-1 flex-col gap-2 @max-[20rem]:w-full">
        {["w-full", "w-4/5", "w-[86%]"].map((width) => (
          <Bar key={width} className={cn("h-3 rounded-(--rayon-petit)", width)} />
        ))}
      </div>
    </div>
  );
}

registerDashboardCard({
  id: "prospects_by_status",
  order: DASHBOARD_ORDER.prospects_by_status,
  region: "cards",
  titleKey: "dashboard.prospects_by_status.title",
  seeAll: { to: "/prospects" },
  // What the app reads is what the backend serialised.
  select: (d) => d.cards.prospects_by_status as ProspectsByStatus_Serialize | null | undefined,
  isEmpty: (section) => section.statuses.length === 0,
  emptyKey: "dashboard.prospects_by_status.empty",
  skeleton: Skeleton,
  component: ProspectsByStatusCard,
});
