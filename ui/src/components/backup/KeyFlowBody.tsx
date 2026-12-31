import { type ReactNode, useEffect, useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { ICON_SLOT } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { DoneLine, ErrorLine, ROW_BUTTON } from "./lines";
import { RecoverySheet } from "./RecoverySheet";
import type { KeyFlow } from "./useKeyFlow";

/** Nothing shows in the block before this: a key that comes at once must not flash. */
const SKELETON_DELAY_MS = 300;

const BUTTON = cn(SECONDARY_BUTTON, ROW_BUTTON);

/** Bars where the four lines of the key will be. */
function KeySkeleton() {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setShown(true), SKELETON_DELAY_MS);
    return () => clearTimeout(timer);
  }, []);
  return (
    <div aria-busy="true" className="h-[4.5rem]">
      <span className="sr-only">{t("settings.a11y.loading")}</span>
      {shown && (
        <div aria-hidden="true" className="motion-safe:animate-pulse">
          {["w-[7.8rem]", "w-[11.7rem]", "w-[11.7rem]", "w-[10.8rem]"].map((width, line) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: static bars, never reordered.
            <div key={line} className="flex h-[1.125rem] items-center">
              <div className={cn("h-[0.6875rem] rounded bg-surface-separateur", width)} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * The recovery key and what to do with it, without a title or a footer: the host brings them (backup-ux.md §4.2).
 * `blockClassName`: the background of the block, which must differ from the host's.
 */
export function KeyFlowBody({
  flow,
  blockClassName = "bg-background",
  introClassName,
  footnote,
}: {
  flow: KeyFlow;
  blockClassName?: string;
  introClassName?: string;
  /** One more sentence under the checkbox. */
  footnote?: ReactNode;
}) {
  const id = useId();
  const { phase } = flow;

  if (phase.kind === "confirmed") return <DoneLine>{t("backup.key.confirmed")}</DoneLine>;

  const inert = phase.kind !== "shown" || flow.busy !== null;
  const dimmed = phase.kind === "loading" || flow.busy === "print" || flow.busy === "file";
  return (
    <div className="@container corps text-foreground">
      <p className={introClassName}>{t("backup.key.intro")}</p>
      {phase.kind === "unreadable" ? (
        <ErrorLine className="mt-3">{phase.message}</ErrorLine>
      ) : (
        <>
          {/* biome-ignore lint/a11y/useSemanticElements: a named block of text, not a set of fields. */}
          <div
            role="group"
            aria-label={t("backup.key.block_label")}
            className={cn("mt-3 rounded-(--rayon-moyen) border border-input p-4", blockClassName)}
          >
            {phase.kind === "shown" ? (
              <pre className="overflow-x-auto font-mono text-[0.8125rem]/[1.125rem] whitespace-pre select-text">
                {phase.text}
              </pre>
            ) : (
              <KeySkeleton />
            )}
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button
              variant="outline"
              className={BUTTON}
              aria-disabled={dimmed || undefined}
              onClick={() => inert || flow.print()}
            >
              {t("backup.key.print")}
            </Button>
            <Button
              variant="outline"
              className={BUTTON}
              aria-disabled={dimmed || undefined}
              onClick={() => inert || flow.saveFile()}
            >
              {t("backup.key.file")}
            </Button>
          </div>
          {flow.saved && !flow.actionError && <DoneLine className="mt-2">{t("backup.key.file_done")}</DoneLine>}
          {flow.actionError && <ErrorLine className="mt-2">{flow.actionError}</ErrorLine>}
          <p className="mt-3 text-muted-foreground">{t("backup.key.advice")}</p>
          <p className="corps-fort mt-6">{t("backup.key.once")}</p>
          <div className="mt-2 flex items-start gap-2">
            <span className={ICON_SLOT}>
              <Checkbox
                ref={flow.checkboxRef}
                id={`${id}-saved`}
                checked={flow.ticked}
                aria-disabled={phase.kind === "loading" || undefined}
                aria-invalid={flow.confirmError !== null || undefined}
                aria-describedby={flow.confirmError ? `${id}-error` : undefined}
                className="aria-disabled:opacity-50"
                onCheckedChange={(checked) => inert || flow.setTicked(checked === true)}
              />
            </span>
            <label htmlFor={`${id}-saved`}>{t("backup.key.checkbox")}</label>
          </div>
          {flow.confirmError && (
            <ErrorLine id={`${id}-error`} className="mt-1">
              {flow.confirmError}
            </ErrorLine>
          )}
          {footnote}
        </>
      )}
      {phase.kind === "shown" && <RecoverySheet text={phase.text} />}
    </div>
  );
}
