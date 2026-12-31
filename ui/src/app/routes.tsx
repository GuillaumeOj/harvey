import type { QueryClient } from "@tanstack/react-query";
import {
  createHashHistory,
  createRootRouteWithContext,
  createRoute,
  createRouter,
  type RouterHistory,
} from "@tanstack/react-router";
import { ClientsPage } from "@/features/clients/lists/ClientsPage";
import { ProspectsPage } from "@/features/clients/lists/ProspectsPage";
import { CompanyPage } from "@/features/contacts/detail/CompanyPage";
import { PersonPage } from "@/features/contacts/detail/PersonPage";
import { CompaniesPage } from "@/features/contacts/lists/CompaniesPage";
import { PersonsPage } from "@/features/contacts/lists/PersonsPage";
import { DashboardPage } from "@/features/dashboard";
import type { MessageKey } from "@/i18n";
import { MAIN_SETTINGS_COMMANDS, settingQuery } from "@/lib/settings";
import { NAV_ITEMS } from "./nav";
import { AppShell } from "./shell/AppShell";
import { NotFoundPage, PlaceholderPage } from "./shell/pages";

/**
 * The typed route tree (spec decision 1, api-contract.md Routes): code-based, hash history so a reload keeps the page
 * under `tauri://`. A route shows « Bientôt disponible » until its feature lands; detail pages show their section.
 */
const rootRoute = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  // The sidebar's stored state before the first paint, so a collapsed sidebar does not open then close at launch.
  // A failed read is not fatal: the shell then shows the default.
  loader: ({ context }) =>
    context.queryClient.ensureQueryData(settingQuery("ui.sidebar_collapsed", MAIN_SETTINGS_COMMANDS)).catch(() => {}),
  component: AppShell,
  notFoundComponent: NotFoundPage,
});

function placeholder<const P extends string>(path: P, titleKey: MessageKey) {
  return createRoute({
    getParentRoute: () => rootRoute,
    path,
    component: () => <PlaceholderPage titleKey={titleKey} />,
  });
}

const routeTree = rootRoute.addChildren([
  createRoute({ getParentRoute: () => rootRoute, path: "/", component: DashboardPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/clients", component: ClientsPage }),
  createRoute({
    getParentRoute: () => rootRoute,
    path: "/prospects",
    // `?statut={id}`: the table filtered on that status.
    validateSearch: ({ statut }: Record<string, unknown>): { statut?: string } =>
      typeof statut === "string" ? { statut } : {},
    // The kanban (#59) comes as its `Board`, and with it the « Tableau / Kanban » switch.
    component: () => <ProspectsPage />,
  }),
  createRoute({ getParentRoute: () => rootRoute, path: "/personnes", component: PersonsPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/societes", component: CompaniesPage }),
  ...NAV_ITEMS.filter((item) => !["/", "/clients", "/prospects", "/personnes", "/societes"].includes(item.to)).map(
    (item) => placeholder(item.to, item.labelKey),
  ),
  placeholder("/clients/$id", "nav.clients"),
  placeholder("/dossiers/$id", "nav.dossiers"),
  createRoute({ getParentRoute: () => rootRoute, path: "/personnes/$id", component: PersonPage }),
  createRoute({ getParentRoute: () => rootRoute, path: "/societes/$id", component: CompanyPage }),
  placeholder("/validations", "nav.validations"),
]);

/** The app router; tests pass a memory history. */
export function createAppRouter(queryClient: QueryClient, history: RouterHistory = createHashHistory()) {
  return createRouter({ routeTree, history, context: { queryClient } });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
