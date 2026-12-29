import { CheckIcon, CircleAlertIcon } from "lucide-react";
import { type Ref, useEffect, useId, useRef } from "react";
import { Button } from "@/components/ui/button";
import { SECONDARY_BUTTON, WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { formatInteger } from "@/lib/format";
import type { ExportProgress } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { useExport } from "./ExportProvider";

const SMALL = "text-[0.75rem]/[1rem]";

/** An icon centred on the first line of the text beside it. */
export const ICON_SLOT = "flex h-[1.125rem] shrink-0 items-center";

function Progress({ done, total }: ExportProgress) {
  const title = t("settings.backup.export.progress.title");
  const count =
    total > 0
      ? t("settings.backup.export.progress.rows", { done: formatInteger(done), total: formatInteger(total) })
      : undefined;
  return (
    <div className="flex flex-col gap-2">
      <p className="corps-fort text-foreground">{title}</p>
      <div
        role="progressbar"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={total}
        aria-valuenow={done}
        aria-valuetext={count}
        className="h-[0.375rem] w-full overflow-hidden rounded-full bg-border"
      >
        <div className="h-full rounded-full bg-primary" style={{ width: `${total > 0 ? (100 * done) / total : 0}%` }} />
      </div>
      {count && <p className={cn(SMALL, "text-muted-foreground tabular-nums")}>{count}</p>}
    </div>
  );
}

function Done({ summary }: { summary: string }) {
  const { revealError, reveal } = useExport();
  const errorId = useId();
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (revealError) errorRef.current?.scrollIntoView({ block: "nearest" });
  }, [revealError]);
  return (
    <div className="flex items-start gap-2">
      <span className={ICON_SLOT}>
        <CheckIcon className="size-[1rem] text-statut-succes" strokeWidth={1.5} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        <p className="corps-fort text-foreground">{t("settings.backup.export.done.title")}</p>
        <p className={cn(SMALL, "mt-0.5 text-muted-foreground")}>{summary}</p>
        <Button
          variant="outline"
          className={cn(SECONDARY_BUTTON, WRAPPING_BUTTON, "mt-2 @max-[18rem]:w-full")}
          aria-describedby={revealError ? errorId : undefined}
          onClick={() => void reveal()}
        >
          {t("settings.backup.export.reveal.button")}
        </Button>
        {revealError && (
          <p
            ref={errorRef}
            id={errorId}
            role="alert"
            className={cn(SMALL, "mt-1.5 flex items-start gap-1.5 text-destructive")}
          >
            <CircleAlertIcon className="mt-px size-[0.875rem] shrink-0" strokeWidth={1.5} aria-hidden="true" />
            <span className="min-w-0">{revealError}</span>
          </p>
        )}
      </div>
    </div>
  );
}

/** The last row of the card: progress, then success or error. Nothing at rest. */
export function ResultArea({ ref }: { ref: Ref<HTMLDivElement> }) {
  const { progress, result } = useExport();
  if (!progress && !result) return null;
  return (
    <div ref={ref} className="px-4 py-(--reglages-ligne-padding-y)">
      {progress ? (
        <Progress {...progress} />
      ) : result?.kind === "done" ? (
        <Done summary={result.summary} />
      ) : (
        <div role="alert" className="flex items-start gap-2">
          <span className={ICON_SLOT}>
            <CircleAlertIcon className="size-[1rem] text-destructive" strokeWidth={1.5} aria-hidden="true" />
          </span>
          <div className="corps flex min-w-0 flex-col gap-0.5 text-foreground">
            <p>{result?.message}</p>
            {result?.hint && <p>{result.hint}</p>}
          </div>
        </div>
      )}
    </div>
  );
}
