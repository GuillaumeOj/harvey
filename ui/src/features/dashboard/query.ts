import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { commands, type Dashboard, type IpcError, unwrap } from "@/lib/ipc";
import { isStaleDay, useDayRefresh } from "@/lib/query/dayRefresh";
import { useWindowReturn } from "@/lib/query/useWindowReturn";

export const DASHBOARD_KEY = ["dashboard"] as const;

/** `dashboard_get`, unwrapped. `staleTime` comes from the client defaults; `entity_changed` invalidates it (#36). */
export const dashboardQuery = queryOptions<Dashboard, IpcError>({
  queryKey: DASHBOARD_KEY,
  queryFn: () => unwrap(commands.dashboardGet()),
});

/**
 * Window `focus` (and the page becoming visible again) → invalidate `["dashboard"]`. A payload for another day than
 * today is refetched at once, even mid-flight.
 */
export function useDashboardFocusRefresh(today: string | undefined): void {
  const client = useQueryClient();
  useWindowReturn(() => {
    void client.invalidateQueries({ queryKey: DASHBOARD_KEY }, { cancelRefetch: isStaleDay(today) });
  });
}

/** While mounted: invalidate `["dashboard"]` when the local day changes, so « today » never goes stale overnight. */
export function useMidnightRefresh(today: string | undefined): void {
  const client = useQueryClient();
  useDayRefresh(today, () => void client.invalidateQueries({ queryKey: DASHBOARD_KEY }));
}

const capitalise = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** A `LocalDate` as a UTC midnight, so formatting never shifts it by the system zone. */
const utcMidnight = (today: string) => new Date(`${today}T00:00:00Z`);

const longDate = new Intl.DateTimeFormat("fr-FR", {
  weekday: "long",
  day: "numeric",
  month: "long",
  year: "numeric",
  timeZone: "UTC",
});
const monthYear = new Intl.DateTimeFormat("fr-FR", { month: "long", year: "numeric", timeZone: "UTC" });

/** « Vendredi 18 décembre 2026 » (dashboard-ux.md §1.2). */
export function formatDashboardDate(today: string): string {
  return capitalise(longDate.format(utcMidnight(today)));
}

/** « décembre 2026 », the KPI band's month (§3.1). */
export function formatDashboardMonth(today: string): string {
  return monthYear.format(utcMidnight(today));
}
