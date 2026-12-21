import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronRight, CircleAlert, TriangleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { buttonVariants } from "@/components/ui/button";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import type { RetryProps } from "../element";

/** A skeleton bar in `--separateur`; pulses 1 ↔ 0.55 over 1.4 s, static under reduced motion. */
export function Bar({ className }: { className: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn(
        "animate-[dashboard-pulse_1.4s_ease-in-out_infinite] bg-surface-separateur motion-reduce:animate-none",
        className,
      )}
    />
  );
}

/** A kit button with the shell's keyboard-only focus ring (`--ring`, not the kit's halo). */
export function kitButton(variant: "default" | "outline" | "ghost", className?: string): string {
  return cn(buttonVariants({ variant, size: "sm" }), "focus-visible:ring-0", FOCUS_RING, className);
}

/** The secondary small « Réessayer » (cards, band, banner, page). */
export function RetryButton({
  pending,
  onRetry,
  buttonRef,
  className,
}: Omit<RetryProps, "buttonRef"> & { buttonRef?: RetryProps["buttonRef"]; className?: string }) {
  return (
    <button
      ref={buttonRef}
      type="button"
      aria-disabled={pending || undefined}
      onClick={onRetry}
      className={kitButton("outline", cn("aria-disabled:opacity-60", className))}
    >
      {t("dashboard.card.retry")}
    </button>
  );
}

/**
 * `triangle-alert` named « Attention », followed by a space so the name stays apart from the text after it in the
 * accessible name of the heading, label or chip it sits in.
 */
export function WarningIcon({ className }: { className: string }) {
  return (
    <>
      <TriangleAlert
        role="img"
        aria-label={t("dashboard.card.warning")}
        className={cn("shrink-0 text-statut-attention", className)}
      />{" "}
    </>
  );
}

/** « Impossible de charger » with its icon: the error message of cards, the band and the banner. */
export function ErrorMessage({ text = t("dashboard.card.error") }: { text?: string | undefined }) {
  return (
    <p className="corps-fort flex items-center gap-2 text-foreground">
      <CircleAlert className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      {text}
    </p>
  );
}

/** One framed row: the error and empty shapes of the KPI band and the banner. */
export function FramedRow({ className, children }: { className?: string; children: ReactNode }) {
  return (
    <div
      className={cn(
        "flex flex-wrap items-center gap-x-4 gap-y-2 rounded-(--rayon-moyen) border border-border bg-card px-4 py-3",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** « Voir tout › » and the band's « Facturation › »: `corps-fort` primary, chevron 14, hover underline. */
export function SeeAllLink({ to, label, name }: { to: LinkProps["to"]; label: string; name: string }) {
  return (
    <Link
      to={to}
      aria-label={name}
      className={cn(
        "corps-fort inline-flex min-h-7 items-center gap-0.5 rounded-(--rayon-petit) text-primary hover:underline active:text-marque-primaire-teinte-texte",
        FOCUS_RING,
      )}
    >
      {label}
      <ChevronRight className="size-3.5 shrink-0" aria-hidden="true" />
    </Link>
  );
}
