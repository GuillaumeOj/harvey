/**
 * Test helpers for the dashboard: a payload builder, fixture sections registered under the reserved names (cast as
 * `DashboardSection`, tests only: those variants do not exist yet) and a router around `DashboardPage`.
 */
import { QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { mockIPC } from "@tauri-apps/api/mocks";
import { render } from "@testing-library/react";
import { createElement, type ReactNode } from "react";
import type { Dashboard, DashboardSection } from "@/bindings";
import type { MessageKey } from "@/i18n";
import { createQueryClient } from "@/lib/query/client";
import { DashboardPage } from "./DashboardPage";
import { type AnyCardDef, type CardSpan, type Region, registerDashboardCard } from "./registry";

/** A fixture section: its text, and flags the fixture components read. */
export interface Fixture {
  text: string;
  empty?: boolean;
  warning?: boolean;
  throws?: boolean;
}

export type Cards = Record<string, Fixture | null | undefined>;

export function payload(cards: Cards = {}, failed: string[] = [], today = "2026-12-18"): Dashboard {
  return { today, cards: { welcome: null, ...cards } as Dashboard["cards"], failed: failed as DashboardSection[] };
}

/** Throws while `section.throws` (an error boundary test). */
function FixtureBody({ section }: { section: Fixture }): ReactNode {
  if (section.throws) throw new Error("fixture render failure");
  return createElement("p", null, section.text);
}

export function fixtureDef(
  id: string,
  region: Region,
  order: number,
  extra: { span?: CardSpan; component?: AnyCardDef["component"]; titleKey?: MessageKey } & Partial<AnyCardDef> = {},
): AnyCardDef {
  return {
    id: id as DashboardSection,
    order,
    region,
    titleKey: "nav.agenda",
    select: (d: Dashboard) => (d.cards as unknown as Cards)[id],
    isEmpty: (s: Fixture) => s.empty === true,
    emptyKey: "page.placeholder.body",
    accent: (s: Fixture) => (s.warning ? "warning" : undefined),
    component: FixtureBody,
    ...extra,
  };
}

/** Registers `defs`; returns the function removing them all. */
export function registerAll(defs: AnyCardDef[]): () => void {
  const removers = defs.map((def) => registerDashboardCard(def));
  return () => {
    for (const remove of removers) remove();
  };
}

export type Handler = () => Dashboard | Promise<Dashboard>;

/** Mocks `dashboard_get` with `handler` (throw `{ kind }` for an `AppError`); counts the calls. */
export function mockDashboard(handler: Handler) {
  const calls = { count: 0 };
  mockIPC(
    async (cmd) => {
      if (cmd === "dashboard_get") {
        calls.count += 1;
        return handler();
      }
      return null;
    },
    { shouldMockEvents: true },
  );
  return calls;
}

/** Renders `DashboardPage` at `/` in a memory router, with the app's query client (retries off). */
export function renderDashboard(extra?: () => void) {
  const client = createQueryClient();
  client.setDefaultOptions({ queries: { ...client.getDefaultOptions().queries, retry: false } });
  const root = createRootRoute();
  const page = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => {
      extra?.();
      return createElement(DashboardPage);
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([page]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  const view = render(
    createElement(QueryClientProvider, { client }, createElement(RouterProvider, { router: router as never })),
  );
  return { ...view, client, router };
}

/** Renders `node` at `/` in a memory router (chromes with links, outside the page). */
export async function renderInRouter(node: ReactNode) {
  const root = createRootRoute({ component: () => node });
  const router = createRouter({ routeTree: root, history: createMemoryHistory({ initialEntries: ["/"] }) });
  const view = render(createElement(RouterProvider, { router: router as never }));
  await router.load();
  return view;
}
