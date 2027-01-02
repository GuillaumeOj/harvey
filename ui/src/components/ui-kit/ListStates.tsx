/** The states shown in place of a list, in a table or on a record's page: nothing to show, or nothing read. */
import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { SECONDARY_BUTTON } from "./buttons";

export function CompactBlock({
  icon,
  title,
  text,
  action,
  alert = false,
}: {
  icon?: ReactNode;
  title: string;
  text?: string | undefined;
  action?: { label: string; onClick: () => void } | undefined;
  alert?: boolean;
}) {
  return (
    <div
      role={alert ? "alert" : undefined}
      className="flex flex-1 flex-col items-center justify-center gap-1 px-6 py-10 text-center"
    >
      {icon}
      <p className="titre-carte">{title}</p>
      {text && <p className="corps max-w-112 text-muted-foreground">{text}</p>}
      {action && (
        <Button variant="outline" className={`mt-3 ${SECONDARY_BUTTON}`} onClick={action.onClick}>
          {action.label}
        </Button>
      )}
    </div>
  );
}

export function ListErrorBlock({
  title,
  text,
  onRetry,
}: {
  title: string;
  text?: string | undefined;
  onRetry?: (() => void) | undefined;
}) {
  return (
    <CompactBlock
      alert
      icon={<CircleAlert className="mb-2 size-[1.5rem] text-destructive" aria-hidden="true" />}
      title={title}
      text={text}
      action={onRetry && { label: t("table.error.retry"), onClick: onRetry }}
    />
  );
}

/** Only archived items, and they are hidden. */
export function OnlyArchivedBlock({ onShow }: { onShow: () => void }) {
  return (
    <CompactBlock
      title={t("table.empty.archived.title")}
      text={t("table.empty.archived.text")}
      action={{ label: t("table.archived.show"), onClick: onShow }}
    />
  );
}
