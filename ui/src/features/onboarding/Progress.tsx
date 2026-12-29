import { CheckIcon, MinusIcon } from "lucide-react";
import type { StepState } from "@/bindings";
import { t } from "@/i18n";
import { ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

export type ProgressState = StepState | "current";

export interface ProgressItem {
  label: string;
  state: ProgressState;
}

const CIRCLE = "inline-flex size-[1.5rem] shrink-0 items-center justify-center rounded-full etiquette";

const LOOK: Record<ProgressState, string> = {
  completed: "bg-marque-primaire-teinte text-marque-primaire",
  current: "bg-marque-primaire text-marque-sur-primaire",
  skipped: "border-[1.5px] border-dashed border-texte-secondaire text-texte-secondaire",
  pending: "border border-surface-bordure-controle text-texte-secondaire",
};

const SR_KEY = {
  completed: "onboarding.progress.completed",
  current: "onboarding.progress.current",
  skipped: "onboarding.progress.skipped",
  pending: "onboarding.progress.upcoming",
} as const;

/**
 * « Étape n sur N » over one circle per step (ux §2.2, D1–D4). The state is in the shape (check, number, dash), and
 * each step has a hidden label. Not interactive. `textId` is the line the step's `h1` is described by.
 */
export function Progress({ items, textId }: { items: readonly ProgressItem[]; textId: string }) {
  const current = items.findIndex((item) => item.state === "current");
  return (
    // biome-ignore lint/a11y/useSemanticElements: a named group (ux §12); a fieldset needs a legend and holds no control.
    <div role="group" aria-label={t("onboarding.progress.label")} className="flex flex-col gap-2">
      <p id={textId} className="corps text-texte-secondaire">
        {t("onboarding.progress.step", { current: current + 1, total: items.length })}
      </p>
      <ol className="flex items-center gap-2">
        {items.map((item, i) => {
          const last = i === items.length - 1;
          return (
            <li
              // biome-ignore lint/suspicious/noArrayIndexKey: the steps never reorder while shown.
              key={i}
              aria-current={item.state === "current" ? "step" : undefined}
              data-state={item.state}
              className={cn("flex items-center gap-2", !last && "flex-1")}
            >
              <span aria-hidden="true" className={cn(CIRCLE, LOOK[item.state])}>
                {item.state === "completed" ? (
                  <CheckIcon className={ICON_14} strokeWidth={2} />
                ) : item.state === "skipped" ? (
                  <MinusIcon className={ICON_14} strokeWidth={2} />
                ) : (
                  i + 1
                )}
              </span>
              <span className="sr-only">{t(SR_KEY[item.state], { label: item.label })}</span>
              {!last && <span aria-hidden="true" className="h-px flex-1 bg-surface-bordure" />}
            </li>
          );
        })}
      </ol>
    </div>
  );
}
