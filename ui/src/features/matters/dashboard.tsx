/** The dashboard card « Dossiers récents » (#74 decision 16): the pinned matters, then the latest used. */
import { Link } from "@tanstack/react-router";
import { Pin } from "lucide-react";
import type { QuickMatter_Serialize, RecentMatters_Serialize } from "@/bindings";
import { Tip } from "@/components/ui-kit/Tip";
import { DASHBOARD_ORDER, registerDashboardCard } from "@/features/dashboard/registry";
import { t } from "@/i18n";
import { FOCUS_RING, ICON_14 } from "@/lib/controlClasses";
import { addDays, formatShortDate, todayLocalDate } from "@/lib/format";
import { useCutTexts } from "@/lib/useCutTexts";
import { cn } from "@/lib/utils";

/** « Aujourd’hui », « Hier », else « 16 déc. ». */
function dayOf(at: string): string {
  const date = new Date(at);
  const day = todayLocalDate(date);
  const today = todayLocalDate();
  if (day === today) return t("dashboard.recent_matters.today");
  if (day === addDays(today, -1)) return t("dashboard.recent_matters.yesterday");
  return formatShortDate(date);
}

/**
 * Two rows, or one in a card of 36 rem. The line is a flex row, so that « Démarrer » (#85) can follow the link.
 * Title and client name are always there on the dashboard: only the widget and the menu bar hide them.
 */
function Line({ matter }: { matter: QuickMatter_Serialize }) {
  const { matter_id, reference, pinned, last_used_at } = matter;
  const title = matter.title ?? "";
  const client = matter.client_name ?? "";
  const day = last_used_at === null ? "" : dayOf(last_used_at);
  const [cut, measureCut] = useCutTexts();
  const tip = cut.includes("reference") ? `${reference} ${title}` : cut.includes("title") ? title : null;
  /** The line says it all in one go. */
  const name = [reference, title, client, pinned && t("matters.pinned"), day].filter(Boolean).join(", ");
  return (
    <li className="flex items-center border-surface-separateur not-last:border-b">
      <Tip text={tip}>
        <Link
          to="/dossiers/$id"
          params={{ id: matter_id }}
          aria-label={name}
          {...measureCut}
          className={cn(
            "-mx-2 flex min-h-12 min-w-0 flex-1 flex-col justify-center rounded-(--rayon-petit) px-2 py-1.5 hover:bg-surface-separateur @min-[36rem]:min-h-8 @min-[36rem]:flex-row @min-[36rem]:items-center @min-[36rem]:justify-start @min-[36rem]:gap-2",
            FOCUS_RING,
          )}
        >
          <span className="flex min-w-0 items-center gap-2 @min-[36rem]:flex-1">
            <span data-cut="reference" className="mono max-w-32 shrink-0 truncate text-foreground">
              {reference}
            </span>
            <span className="flex min-w-0 flex-1 items-center gap-2 @min-[36rem]:pe-2">
              <span data-cut="title" className="corps min-w-0 truncate text-foreground">
                {title}
              </span>
              {pinned && <Pin className={cn(ICON_14, "fill-current text-muted-foreground")} aria-hidden="true" />}
            </span>
          </span>
          <span className="flex min-w-0 items-center gap-2 @min-[36rem]:shrink-0">
            <span className="corps min-w-0 flex-1 truncate text-muted-foreground @min-[36rem]:w-[12.5rem] @min-[36rem]:flex-none">
              {client}
            </span>
            <span className="corps shrink-0 text-muted-foreground tabular-nums @min-[36rem]:w-24 @min-[36rem]:text-end">
              {day}
            </span>
          </span>
        </Link>
      </Tip>
    </li>
  );
}

export function RecentMattersCard({ section }: { section: RecentMatters_Serialize }) {
  return (
    <ul
      // biome-ignore lint/a11y/noRedundantRoles: WebKit drops the role of a list without markers.
      role="list"
      className="m-0 flex list-none flex-col p-0"
    >
      {section.matters.map((matter) => (
        <Line key={matter.matter_id} matter={matter} />
      ))}
    </ul>
  );
}

registerDashboardCard({
  id: "recent_matters",
  order: DASHBOARD_ORDER.recent_matters,
  region: "cards",
  span: { wide: 1, regular: 2 },
  titleKey: "dashboard.recent_matters.title",
  seeAll: { to: "/dossiers" },
  // What the app reads is what the backend serialised.
  select: (d) => d.cards.recent_matters as RecentMatters_Serialize | null | undefined,
  isEmpty: (section) => section.matters.length === 0,
  emptyKey: "dashboard.recent_matters.empty",
  component: RecentMattersCard,
});
