import { useEffect, useRef, useState } from "react";
import { todayLocalDate } from "@/lib/format";

/** True when `day` (the one a payload was read on) is not today. */
export const isStaleDay = (day: string | undefined) => day !== undefined && day !== todayLocalDate();

/** Milliseconds from `now` to the next local midnight (a calendar step, so DST nights are 23 or 25 hours long). */
export function msUntilNextMidnight(now: Date = new Date()): number {
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
  return next.getTime() - now.getTime();
}

/** How often the day is checked against the payload's, to catch a midnight slept through. */
export const DAY_CHECK_MS = 60_000;

/**
 * While mounted: calls `refresh` at every local midnight. Timers pause while the Mac sleeps and a focused window gets
 * no `focus` on wake, so a minute check also calls it while `day` is no longer today: a payload that carries its day
 * moves it by being read again, any other caller moves it in `refresh`.
 */
export function useDayRefresh(day: string | undefined, refresh: () => void): void {
  const latest = useRef(refresh);
  latest.current = refresh;
  useEffect(() => {
    if (day === undefined) return;
    const check = setInterval(() => {
      if (isStaleDay(day)) latest.current();
    }, DAY_CHECK_MS);
    return () => clearInterval(check);
  }, [day]);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const arm = () => {
      timer = setTimeout(() => {
        latest.current();
        arm();
      }, msUntilNextMidnight());
    };
    arm();
    return () => clearTimeout(timer);
  }, []);
}

/** `useDayRefresh` for payloads that carry no day: counts from the day of the mount, then from each refresh. */
export function useTodayRefresh(refresh: () => void): void {
  const [day, setDay] = useState<string>(todayLocalDate);
  useDayRefresh(day, () => {
    setDay(todayLocalDate());
    refresh();
  });
}
