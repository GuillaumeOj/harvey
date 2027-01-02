/** « Parties », the second tab of a matter's page (#73 decision 24). Not loaded with the app, as its notes editor. */
import { lazy } from "react";
import { registerMatterTab } from "./registry";

export const registerPartiesTab = (): (() => void) =>
  registerMatterTab({
    id: "parties",
    label: "matters.tab.parties",
    order: 20,
    component: lazy(() => import("./parties/PartiesTab")),
  });
