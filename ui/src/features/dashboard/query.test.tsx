import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { clearMocks, mockIPC } from "@tauri-apps/api/mocks";
import { act, renderHook } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { IpcError } from "@/lib/ipc";
import {
  DAY_CHECK_MS,
  dashboardQuery,
  formatDashboardDate,
  formatDashboardMonth,
  msUntilNextMidnight,
  useDashboardFocusRefresh,
  useMidnightRefresh,
} from "./query";

const HOUR = 3_600_000;

function wrapper(client: QueryClient) {
  return ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
}

afterEach(() => {
  vi.useRealTimers();
  clearMocks();
});

describe("dashboardQuery", () => {
  it("unwraps dashboard_get under ['dashboard']", async () => {
    const data = { today: "2026-12-18", cards: { welcome: {} }, failed: [] };
    mockIPC((cmd) => (cmd === "dashboard_get" ? data : null));
    expect(dashboardQuery.queryKey).toEqual(["dashboard"]);
    await expect(new QueryClient().fetchQuery(dashboardQuery)).resolves.toEqual(data);
  });

  it("throws an IpcError carrying the AppError", async () => {
    mockIPC(() => {
      throw { kind: "storage" };
    });
    const error = await new QueryClient({ defaultOptions: { queries: { retry: false } } })
      .fetchQuery(dashboardQuery)
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(IpcError);
    expect((error as IpcError).error).toEqual({ kind: "storage" });
  });
});

describe("msUntilNextMidnight (Europe/Paris)", () => {
  it("counts to the next local midnight", () => {
    expect(msUntilNextMidnight(new Date(2026, 11, 21, 23, 59, 30))).toBe(30_000);
    expect(msUntilNextMidnight(new Date(2026, 11, 21, 0, 0, 0))).toBe(24 * HOUR);
  });

  it("is 23 hours on the spring-forward day and 25 on the fall-back day", () => {
    expect(msUntilNextMidnight(new Date(2026, 2, 29, 0, 0, 0))).toBe(23 * HOUR);
    expect(msUntilNextMidnight(new Date(2026, 9, 25, 0, 0, 0))).toBe(25 * HOUR);
  });
});

describe("useMidnightRefresh", () => {
  beforeEach(() => vi.useFakeTimers());

  it("invalidates ['dashboard'] at local midnight, re-arms, and stops on unmount", () => {
    vi.setSystemTime(new Date(2026, 11, 21, 23, 59, 30));
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    const { unmount } = renderHook(() => useMidnightRefresh(undefined), { wrapper: wrapper(client) });

    act(() => vi.advanceTimersByTime(29_999));
    expect(spy).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(1));
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy).toHaveBeenCalledWith({ queryKey: ["dashboard"] });

    act(() => vi.advanceTimersByTime(24 * HOUR));
    expect(spy).toHaveBeenCalledTimes(2);

    unmount();
    expect(vi.getTimerCount()).toBe(0);
    act(() => vi.advanceTimersByTime(48 * HOUR));
    expect(spy).toHaveBeenCalledTimes(2);
  });
});

describe("useMidnightRefresh after a sleep", () => {
  beforeEach(() => vi.useFakeTimers());

  it("refetches within a minute once the payload's today is no longer today, and stops on unmount", () => {
    vi.setSystemTime(new Date(2026, 11, 18, 23, 0));
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    const { unmount } = renderHook(() => useMidnightRefresh("2026-12-18"), { wrapper: wrapper(client) });
    act(() => vi.advanceTimersByTime(DAY_CHECK_MS));
    expect(spy).not.toHaveBeenCalled();
    // The Mac slept through midnight: the timer did not fire, the clock jumped.
    vi.setSystemTime(new Date(2026, 11, 19, 7, 30));
    act(() => vi.advanceTimersByTime(DAY_CHECK_MS));
    expect(spy).toHaveBeenCalledWith({ queryKey: ["dashboard"] });
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

describe("useDashboardFocusRefresh", () => {
  beforeEach(() => vi.useFakeTimers());

  it("invalidates on window focus without restarting a fetch in flight", () => {
    vi.setSystemTime(new Date(2026, 11, 18, 10, 0));
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    renderHook(() => useDashboardFocusRefresh("2026-12-18"), { wrapper: wrapper(client) });
    window.dispatchEvent(new Event("focus"));
    expect(spy).toHaveBeenCalledWith({ queryKey: ["dashboard"] }, { cancelRefetch: false });
  });

  it("refetches at once, even mid-flight, when the payload's today is not today", () => {
    vi.setSystemTime(new Date(2026, 11, 19, 0, 5));
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    renderHook(() => useDashboardFocusRefresh("2026-12-18"), { wrapper: wrapper(client) });
    window.dispatchEvent(new Event("focus"));
    expect(spy).toHaveBeenCalledWith({ queryKey: ["dashboard"] }, { cancelRefetch: true });
  });

  it("invalidates when the page becomes visible again, not when it is hidden", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    renderHook(() => useDashboardFocusRefresh("2026-12-18"), { wrapper: wrapper(client) });
    const visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(spy).not.toHaveBeenCalled();
    visibility.mockReturnValue("visible");
    document.dispatchEvent(new Event("visibilitychange"));
    expect(spy).toHaveBeenCalledTimes(1);
    visibility.mockRestore();
  });

  it("stops listening on unmount", () => {
    const client = new QueryClient();
    const spy = vi.spyOn(client, "invalidateQueries").mockResolvedValue();
    const { unmount } = renderHook(() => useDashboardFocusRefresh(undefined), { wrapper: wrapper(client) });
    unmount();
    window.dispatchEvent(new Event("focus"));
    expect(spy).not.toHaveBeenCalled();
  });
});

describe("dates", () => {
  it("formats the payload's calendar date without a zone shift", () => {
    expect(formatDashboardDate("2026-12-18")).toBe("Vendredi 18 décembre 2026");
    expect(formatDashboardDate("2027-01-01")).toBe("Vendredi 1 janvier 2027");
    expect(formatDashboardMonth("2026-12-18")).toBe("décembre 2026");
  });
});
