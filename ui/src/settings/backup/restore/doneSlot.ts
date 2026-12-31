import type { ComponentType } from "react";
import { createRegistry } from "@/app/registry";
import type { RestorePreview_Serialize as RestorePreview } from "@/bindings";

/**
 * What a feature proposes once a restore is done, under the text of the done screen (#108: the calendar). `preview`: the
 * backup that was restored, with its warnings. A component that has nothing to say renders `null`: it leaves no gap.
 */
export interface RestoreDoneDef {
  id: string;
  component: ComponentType<{ preview: RestorePreview }>;
}

const registry = createRegistry<RestoreDoneDef>();

/** Adds an entry to the done screen, at import time; returns its remover (tests). */
export const registerRestoreDone = registry.add;
export const useRestoreDone = registry.useEntries;
