import {
  createHashHistory,
  createRootRoute,
  createRoute,
  createRouter,
  type RouterHistory,
} from "@tanstack/react-router";
import type { MessageKey } from "@/i18n";
import { AppShell } from "./shell/AppShell";
import { NotFoundPage, PlaceholderPage } from "./shell/pages";

/**
 * The typed route tree (spec decision 1, api-contract.md Routes): code-based, hash history so a reload keeps the page
 * under `tauri://`. Every route shows « Bientôt disponible » until its feature lands; detail pages show their section.
 */
const rootRoute = createRootRoute({ component: AppShell, notFoundComponent: NotFoundPage });

function placeholder<const P extends string>(path: P, titleKey: MessageKey) {
  return createRoute({
    getParentRoute: () => rootRoute,
    path,
    component: () => <PlaceholderPage titleKey={titleKey} />,
  });
}

const routeTree = rootRoute.addChildren([
  placeholder("/", "nav.dashboard"),
  placeholder("/clients", "nav.clients"),
  placeholder("/clients/$id", "nav.clients"),
  placeholder("/prospects", "nav.prospects"),
  placeholder("/dossiers", "nav.dossiers"),
  placeholder("/dossiers/$id", "nav.dossiers"),
  placeholder("/personnes", "nav.personnes"),
  placeholder("/personnes/$id", "nav.personnes"),
  placeholder("/societes", "nav.societes"),
  placeholder("/societes/$id", "nav.societes"),
  placeholder("/temps", "nav.temps"),
  placeholder("/facturation", "nav.facturation"),
  placeholder("/agenda", "nav.agenda"),
  placeholder("/validations", "nav.validations"),
]);

/** The app router; tests pass a memory history. */
export function createAppRouter(history: RouterHistory = createHashHistory()) {
  return createRouter({ routeTree, history });
}

declare module "@tanstack/react-router" {
  interface Register {
    router: ReturnType<typeof createAppRouter>;
  }
}
