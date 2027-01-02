/** « Résumé », the first tab of a matter's page (#73 decision 22). Its editor is not loaded with the app. */
import { lazy } from "react";
import { registerMatterTab } from "./registry";

export const registerSummaryTab = (): (() => void) =>
  registerMatterTab({
    id: "resume",
    label: "matters.tab.summary",
    order: 10,
    component: lazy(() => import("./SummaryTab")),
  });
