import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { todayLocalDate } from "@/lib/format";
import { commands, type Dashboard, type IpcError, unwrap } from "@/lib/ipc";

export const DASHBOARD_KEY = ["dashboard"] as const;

/** `dashboard_get`, unwrapped. `staleTime` comes from the client defaults; `entity_changed` invalidates it (#36). */
export const dashboardQuery = queryOptions<Dashboard, IpcError>({
  queryKey: DASHBOARD_KEY,
  queryFn: () => unwrap(commands.dashboardGet()),
});

/** True when the payload describes another day than today (it was fetched before a midnight). */
const isStaleDay = (today: string | undefined) => today !== undefined && today !== todayLocalDate();

/**
 * Window `focus` (and the page becoming visible again) → invalidate `["dashboard"]`. TanStack's focus manager only
 * listens to `visibilitychange`, which a Tauri window switch does not fire, and the global `refetchOnWindowFocus` is
 * off. A payload for another day than today is refetched at once, even mid-flight.
 */
export function useDashboardFocusRefresh(today: string | undefined): void {
  const client = useQueryClient();
  useEffect(() => {
    const onFocus = () => {
      void client.invalidateQueries({ queryKey: DASHBOARD_KEY }, { cancelRefetch: isStaleDay(today) });
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") onFocus();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [client, today]);
}

/** Milliseconds from `now` to the next local midnight (a calendar step, so DST nights are 23 or 25 hours long). */
export function msUntilNextMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() - now.getTime();
}

/** How often the day is checked against the payload's `today`, to catch a midnight slept through. */
export const DAY_CHECK_MS = 60_000;

/**
 * While mounted: invalidate `["dashboard"]` at every local midnight, so « today » never goes stale overnight. Timers
 * pause while the Mac sleeps and a focused window gets no `focus` on wake, so a minute check also refetches a payload
 * whose `today` is no longer today.
 */
export function useMidnightRefresh(today: string | undefined): void {
  const client = useQueryClient();
  useEffect(() => {
    if (today === undefined) return;
    const check = setInterval(() => {
      if (isStaleDay(today)) void client.invalidateQueries({ queryKey: DASHBOARD_KEY });
    }, DAY_CHECK_MS);
    return () => clearInterval(check);
  }, [client, today]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      timer = setTimeout(() => {
        void client.invalidateQueries({ queryKey: DASHBOARD_KEY });
        arm();
      }, msUntilNextMidnight());
    };
    arm();
    return () => clearTimeout(timer);
  }, [client]);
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
