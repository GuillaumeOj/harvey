import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight, CircleAlert, RotateCw, TriangleAlert } from "lucide-react";
import { type ReactNode, useId } from "react";
import type { Dashboard } from "@/bindings";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { DashboardElement, isPresent, type RetryProps } from "../element";
import type { AnyCardDef } from "../registry";
import { Bar } from "./shared";

const CHIP =
  "corps inline-flex min-h-6 items-center gap-1.5 rounded-full border px-2 py-[3px] text-start text-foreground";
const CHIP_TONE = {
  ok: "border-border bg-card",
  neutral: "border-border bg-card",
  warning: "border-statut-attention bg-statut-attention-fond",
} as const;
const INTERACTIVE = cn("hover:bg-surface-survol", FOCUS_RING);

export type ChipTone = keyof typeof CHIP_TONE;

export interface StatusChipProps {
  tone: ChipTone;
  /** The leading 14 px icon (ok / neutral); a warning chip always shows `triangle-alert`. */
  icon?: ReactNode | undefined;
  label: string;
  /** Says the state in words, a problem included. */
  value: string;
  /** The chip is one link… */
  to?: LinkProps["to"] | undefined;
  /** …or one button. */
  onPress?: (() => void) | undefined;
}

function ChipText({ label, value }: { label: string; value: string }) {
  return (
    <span>
      <span className="corps-fort">{label}</span> · {value}
    </span>
  );
}

/** A status chip (§7): pill, label · value; one link or button when it has a destination. */
export function StatusChip({ tone, icon, label, value, to, onPress }: StatusChipProps) {
  const body = (
    <>
      {tone === "warning" ? (
        <TriangleAlert
          role="img"
          aria-label={t("dashboard.card.warning")}
          className="size-3.5 shrink-0 text-statut-attention"
        />
      ) : (
        icon
      )}
      <ChipText label={label} value={value} />
      {(to !== undefined || onPress) && (
        <ChevronRight className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
      )}
    </>
  );
  const className = cn(CHIP, CHIP_TONE[tone]);
  if (to !== undefined) {
    return (
      <Link to={to} className={cn(className, INTERACTIVE)}>
        {body}
      </Link>
    );
  }
  if (onPress) {
    return (
      <button type="button" onClick={onPress} className={cn(className, INTERACTIVE)}>
        {body}
      </button>
    );
  }
  return <span className={className}>{body}</span>;
}

/** The Error shape: the whole chip is « Réessayer : {label} » (§7.3). */
function ChipError({ label, pending, onRetry }: RetryProps & { label: string }) {
  return (
    <button
      type="button"
      data-dashboard-retry=""
      aria-label={t("dashboard.card.retry.label", { title: label })}
      aria-disabled={pending || undefined}
      onClick={onRetry}
      className={cn(CHIP, CHIP_TONE.neutral, INTERACTIVE)}
    >
      <CircleAlert className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
      <ChipText label={label} value={t("dashboard.status.error")} />
      <RotateCw className="size-3 shrink-0 text-muted-foreground" aria-hidden="true" />
    </button>
  );
}

/** The chips row under the header (§7): hidden `h2` « État », wraps. */
export function StatusChips({ children }: { children: ReactNode }) {
  const titleId = useId();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a group named by its heading (dashboard-ux.md §13); a fieldset needs a legend.
    <div role="group" aria-labelledby={titleId} className="flex flex-wrap gap-2">
      <h2 id={titleId} className="sr-only">
        {t("dashboard.status.title")}
      </h2>
      {children}
    </div>
  );
}

/** Region `status`: the section component renders its `StatusChip`; loading and error are drawn here. */
export function StatusRegion({ defs, data }: { defs: AnyCardDef[]; data: Dashboard | undefined }) {
  const present = defs.filter((def) => isPresent(def, data));
  if (present.length === 0) return null;
  return (
    <StatusChips>
      {present.map((def) => (
        <DashboardElement
          key={def.id}
          def={def}
          data={data}
          render={({ state, content, retry }) => {
            if (state === "loading") return <Bar className="h-6 w-28 rounded-full" />;
            if (state === "error") return <ChipError label={t(def.titleKey)} {...retry} />;
            // Chips have no empty state (§7.3): a status always has a value, or is `None`.
            return content;
          }}
        />
      ))}
    </StatusChips>
  );
}
