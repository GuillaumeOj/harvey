// The sidebar of the main window.

import { byPageTitle, byRole, within } from "../../support/selectors.ts";
import { label } from "./labels.ts";
import { press, shown } from "./ui.ts";

export type Page =
  | "nav.dashboard"
  | "nav.personnes"
  | "nav.societes"
  | "nav.clients"
  | "nav.prospects"
  | "nav.dossiers";

export async function goTo(page: Page): Promise<void> {
  await press(within(byRole("navigation", label("a11y.nav_main")), byRole("link", label(page))));
  await shown(byPageTitle(label(page)));
}
