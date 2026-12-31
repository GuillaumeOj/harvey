import { CircleAlertIcon } from "lucide-react";
import { ROW, ROW_BUTTON } from "@/components/backup/lines";
import { Button } from "@/components/ui/button";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { ICON, ICON_SLOT } from "@/lib/controlClasses";
import type { IpcError } from "@/lib/ipc";
import { cn } from "@/lib/utils";

export function readErrorMessage({ error }: IpcError, unreachable = t("settings.backup.list.unreachable")): string {
  if (error.kind === "validation" && error.key === "backup.folder_unreachable") return unreachable;
  return t(error.kind === "storage" ? "settings.error.read_storage" : "settings.error.read_internal");
}

/** A read that failed, in its own row: the rest of the section still works. `title`: what could not be read. */
export function ReadErrorRow({
  title,
  error,
  retrying,
  onRetry,
}: {
  title?: string;
  error: IpcError;
  retrying: boolean;
  onRetry: () => void;
}) {
  return (
    <div className={cn(ROW, "flex items-start gap-2 text-foreground")}>
      <span className={ICON_SLOT}>
        <CircleAlertIcon className={cn(ICON, "text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
      </span>
      <div className="min-w-0 flex-1">
        {title && <p className="corps-fort">{title}</p>}
        <p className="corps">{readErrorMessage(error)}</p>
        <Button
          variant="outline"
          className={cn(SECONDARY_BUTTON, ROW_BUTTON, "mt-2")}
          aria-disabled={retrying || undefined}
          onClick={() => retrying || onRetry()}
        >
          {t("settings.error.retry")}
        </Button>
      </div>
    </div>
  );
}
