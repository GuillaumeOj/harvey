import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import { act, render, screen } from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createQueryClient } from "@/lib/query/client";
import { clientRecord, clientRow, FakeClients, STATUSES, tag } from "@/test/clients";
import { stubGridViewport } from "@/test/contactsApp";
import { teardownTauriMocks } from "@/test/tauri";
import { ProspectBoard } from "./ProspectBoard";

/**
 * NFR-04 (spec #59 decision 19): a board of 500 prospects renders in under 100 ms, with a small part of its cards in the
 * page. Same method and same `PERF_BUDGET_FACTOR` as `DataTable.perf.test.tsx`.
 */
const PROSPECTS = 500;
const BUDGET_MS = 100 * (Number(process.env.PERF_BUDGET_FACTOR) || (process.env.CI ? 5 : 1));
const MOUNTS = 5;

const IN = ["new", "new", "met", "lost"];
const rows = Array.from({ length: PROSPECTS }, (_, i) =>
  clientRow(
    clientRecord({
      id: `p${i}`,
      prospect_status: tag(IN[i % IN.length] as string),
      expected_area: tag("family"),
      source: tag("web"),
      first_contact_date: `2026-01-${String((i % 28) + 1).padStart(2, "0")}`,
    }),
    { display_name: `Prospect ${i}`, list_name: `Prospect ${i}` },
  ),
);

beforeEach(() => {
  new FakeClients();
  stubGridViewport();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await teardownTauriMocks();
});

it(`renders ${PROSPECTS} prospects in under ${BUDGET_MS} ms, virtualised`, async () => {
  let show: (shown: boolean) => void = () => {};
  const root = createRootRoute({ component: Outlet });
  const page = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => {
      const [shown, setShown] = useState(false);
      show = setShown;
      return (
        shown && (
          <ProspectBoard
            rows={rows}
            statuses={STATUSES}
            filters={[]}
            view={{ search: "", filters: {}, showArchived: false }}
            onViewChange={() => {}}
            status="ready"
            errorDetail={undefined}
            onRetry={() => {}}
            totalCount={PROSPECTS}
            archivedCount={0}
            searchPlaceholder="clients.search"
            itemNoun={{ one: "clients.noun.prospect.one", other: "clients.noun.prospect.other" }}
            empty={null}
            openRecord={() => {}}
          />
        )
      );
    },
  });
  const router = createRouter({ routeTree: root.addChildren([page]), history: createMemoryHistory() });
  render(
    <QueryClientProvider client={createQueryClient()}>
      <RouterProvider router={router as never} />
    </QueryClientProvider>,
  );
  await act(() => router.load());

  // The fastest of a few mounts is the cost of the board: the rest is the machine's.
  const timings: number[] = [];
  for (let run = 0; run < MOUNTS; run += 1) {
    const start = performance.now();
    act(() => show(true));
    timings.push(performance.now() - start);
    if (run < MOUNTS - 1) act(() => show(false));
  }
  expect(screen.getByText(`${PROSPECTS} prospects`)).toBeInTheDocument();
  const drawn = document.querySelectorAll("[data-card-id]").length;
  expect(drawn).toBeGreaterThan(10);
  expect(drawn).toBeLessThan(60);
  // A screen reader still hears the length of the column.
  expect(document.querySelector("[data-card-id]")).toHaveAttribute("aria-setsize", "250");
  expect(Math.min(...timings)).toBeLessThan(BUDGET_MS);
});
