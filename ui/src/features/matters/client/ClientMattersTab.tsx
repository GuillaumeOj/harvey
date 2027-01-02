/** Client › Dossiers (matters-ux.md §10): the open matters, then the closed ones, the latest opened first. */
import { useId, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { SettingGroup, StatusBadge } from "@/components/ui-kit";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { formatReadError } from "@/lib/errors";
import { asLocalDate, formatDate } from "@/lib/format";
import { SkeletonRows } from "../../contacts/detail/SkeletonRows";
import type { Client } from "../../contacts/keys";
import { MatterLinkRow, MatterLinks } from "../MatterLinkRow";
import { type MatterRow, useMatterList } from "../queries";
import { NewMatterButton } from "./NewMatterButton";

export function ClientMattersTab({ record }: { record: Client }) {
  // Off at each visit: the tab is drawn anew.
  const [shown, setShown] = useState(false);
  const switchId = useId();
  const switchRef = useRef<HTMLButtonElement>(null);
  // Archived ones included: the switch is there only when there are some.
  const query = useMatterList({ clientId: record.id, archived: true, sort: "opened_date", direction: "desc" });
  const matters = query.data;

  if (!matters) {
    return (
      <SettingGroup divided={false} spaced={false}>
        {query.isError ? (
          <div role="alert" className="flex flex-col items-start gap-2 p-4">
            <p className="corps text-foreground">{t("table.error.title")}</p>
            <p className="corps text-muted-foreground">{formatReadError(query.error)}</p>
            <Button variant="outline" className={SECONDARY_BUTTON} onClick={() => void query.refetch()}>
              {t("table.error.retry")}
            </Button>
          </div>
        ) : (
          <SkeletonRows count={3} />
        )}
      </SettingGroup>
    );
  }
  if (matters.length === 0) {
    return (
      <div className="flex flex-col items-center gap-3 py-16">
        <p className="corps text-muted-foreground">{t("matters.client_tab.empty")}</p>
        <NewMatterButton record={record} />
      </div>
    );
  }

  const archivedSome = matters.some((matter) => matter.archived_at != null);
  const visible = shown ? matters : matters.filter((matter) => matter.archived_at == null);
  const groups = [
    { label: t("matters.filter.open"), rows: visible.filter((matter) => matter.status.semantic !== "closed") },
    { label: t("ref.semantic.closed"), rows: visible.filter((matter) => matter.status.semantic === "closed") },
  ];
  return (
    <>
      {archivedSome && (
        <div className="flex items-center justify-end gap-2">
          <Switch id={switchId} ref={switchRef} checked={shown} onCheckedChange={setShown} />
          <Label htmlFor={switchId} className="corps">
            {t("table.archived.show")}
          </Label>
        </div>
      )}
      {visible.length === 0 ? (
        <div className="flex flex-col items-center gap-2 py-16 text-center">
          <p className="corps-fort text-foreground">{t("table.empty.archived.title")}</p>
          <p className="corps text-muted-foreground">{t("table.empty.archived.text")}</p>
          <Button
            variant="outline"
            className={SECONDARY_BUTTON}
            onClick={() => {
              setShown(true);
              // The button goes.
              switchRef.current?.focus();
            }}
          >
            {t("table.archived.show")}
          </Button>
        </div>
      ) : (
        groups.map(
          ({ label, rows }) =>
            rows.length > 0 && (
              <SettingGroup key={label} title={label} divided={false} spaced={false}>
                <MatterLinks label={label}>
                  {rows.map((matter) => (
                    <ClientMatterRow key={matter.id} matter={matter} />
                  ))}
                </MatterLinks>
              </SettingGroup>
            ),
        )
      )}
    </>
  );
}

function ClientMatterRow({ matter }: { matter: MatterRow }) {
  const { id, reference, title, status, opened_date } = matter;
  const archived = matter.archived_at != null;
  const opened = formatDate(asLocalDate(opened_date));
  return (
    <MatterLinkRow
      matterId={id}
      reference={reference}
      title={title}
      archived={archived}
      label={[
        reference,
        title,
        archived && t("table.archived.badge"),
        status.label,
        !status.active && t("form.inactive"),
        t("matters.client_tab.row_opened", { date: opened }),
      ]
        .filter(Boolean)
        .join(", ")}
    >
      <StatusBadge color={status.color} label={status.label} inactive={!status.active} />
      <span className="corps w-20 shrink-0 text-muted-foreground tabular-nums">{opened}</span>
    </MatterLinkRow>
  );
}
