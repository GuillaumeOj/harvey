import { useQuery } from "@tanstack/react-query";
import { CircleAlert } from "lucide-react";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { t } from "@/i18n";
import { IpcError } from "@/lib/ipc";
import { BannerRegion } from "./chrome/DashboardBanner";
import { CardsRegion } from "./chrome/DashboardCard";
import { KpisRegion } from "./chrome/KpiBand";
import { StatusRegion } from "./chrome/StatusChips";
import { RetryButton } from "./chrome/shared";
import { TimeRegion } from "./chrome/TimeStrip";
import { DashboardContext, type DashboardContextValue, useFocusWithin } from "./element";
import { dashboardQuery, formatDashboardDate, useDashboardFocusRefresh, useMidnightRefresh } from "./query";
import { groupByRegion, useDashboardDefs } from "./registry";
import "./cards";
import "./dashboard.css";

function errorSentence(error: IpcError | null): string {
  const kind = error instanceof IpcError ? error.error.kind : undefined;
  return t(kind === "storage" || kind === "maintenance" ? "dashboard.error.storage" : "dashboard.error.internal");
}

/** `dashboard_get` failed with no data yet (§9): one block under the header, announced once. */
function PageError({ error, onRetry }: { error: IpcError | null; onRetry: () => void }) {
  return (
    <div role="alert" className="flex flex-col items-center pt-18 text-center">
      <div className="flex size-18 items-center justify-center rounded-full border-[1.5px] border-muted-foreground">
        <CircleAlert className="size-10 text-muted-foreground" strokeWidth={1.5} aria-hidden="true" />
      </div>
      <h2 className="titre-section mt-5 text-foreground">{t("dashboard.error.title")}</h2>
      <p className="corps mt-2 max-w-90 text-muted-foreground">{errorSentence(error)}</p>
      <RetryButton pending={false} onRetry={onRetry} className="mt-5" />
    </div>
  );
}

/**
 * Tableau de bord (route `/`, spec decision 7): header, then the regions in their fixed order. The dashboard box is an
 * unpadded `@container` inside the 24 px page padding, so the breakpoints (30 rem, 68 rem) measure the box itself.
 * A `rem` in a container query resolves against the initial font size, not `html { font-size }`. Harvey never sets
 * the root size, so the two agree: the breakpoints follow WebKit's default text size, and page zoom scales px too.
 * A later text-size setting on `html` would need the breakpoints moved to a CSS variable.
 */
export function DashboardPage() {
  const query = useQuery(dashboardQuery);
  const { data, refetch } = query;
  const defs = useDashboardDefs();
  const regions = useMemo(() => groupByRegion(defs), [defs]);
  const title = useRef<HTMLHeadingElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const focus = useFocusWithin(box);

  useDashboardFocusRefresh(data?.today);
  useMidnightRefresh(data?.today);

  const pageTitle = t("dashboard.title");
  useEffect(() => {
    document.title = t("page.title_suffix", { page: pageTitle });
  }, [pageTitle]);

  const focusTitle = useCallback(() => title.current?.focus(), []);
  const ctx = useMemo<DashboardContextValue>(
    () => ({
      refetch: () => refetch({ cancelRefetch: false }).then((r) => (r.isSuccess ? r.data : undefined)),
      focusTitle,
    }),
    [refetch, focusTitle],
  );

  // A focused element that disappeared (the banner leaving, a section turning `None`): focus goes to the `h1` (§13).
  useLayoutEffect(() => {
    const active = document.activeElement;
    if (focus.inside.current && (active === null || active === document.body)) focusTitle();
  });

  // The page error is sticky: a background refetch (focus, midnight, `entity_changed`) of a query with no data puts
  // it back to `pending` and drops its error, yet the block stays up and is announced once. Only its own
  // « Réessayer » brings the first-load skeletons back; data, when it lands, clears it.
  const [reloading, setReloading] = useState(false);
  const [firstLoadError, setFirstLoadError] = useState<IpcError | null>(null);
  if (data === undefined && query.error !== null && !reloading && query.error !== firstLoadError) {
    setFirstLoadError(query.error);
  }
  if (data !== undefined && firstLoadError !== null) setFirstLoadError(null);
  const pageError = data === undefined && firstLoadError !== null && !reloading;

  return (
    <div className="p-6">
      <div
        ref={box}
        className="@container"
        aria-busy={(data === undefined && !pageError) || undefined}
        {...focus.handlers}
      >
        <DashboardContext value={ctx}>
          <div className="mx-auto flex w-full max-w-[82.5rem] flex-col gap-6">
            <div className="flex flex-col gap-3">
              <div className="flex flex-col gap-1 @min-[30rem]:flex-row @min-[30rem]:flex-wrap @min-[30rem]:items-baseline @min-[30rem]:justify-between @min-[30rem]:gap-x-4">
                {/* Focused after a navigation (shell-ux.md §5.2): tabIndex -1, no outline on programmatic focus. */}
                <h1 ref={title} tabIndex={-1} className="titre-page text-foreground outline-none">
                  {pageTitle}
                </h1>
                {data && (
                  <time dateTime={data.today} className="corps text-muted-foreground">
                    {formatDashboardDate(data.today)}
                  </time>
                )}
              </div>
              {!pageError && <StatusRegion defs={regions.status} data={data} />}
            </div>
            {pageError ? (
              <PageError
                error={firstLoadError}
                onRetry={() => {
                  focusTitle();
                  setReloading(true);
                  void refetch({ cancelRefetch: false }).finally(() => setReloading(false));
                }}
              />
            ) : (
              <>
                <BannerRegion defs={regions.banner} data={data} />
                <KpisRegion defs={regions.kpis} data={data} />
                <TimeRegion defs={regions.time} data={data} />
                <CardsRegion defs={regions.cards} data={data} />
              </>
            )}
          </div>
        </DashboardContext>
      </div>
    </div>
  );
}
