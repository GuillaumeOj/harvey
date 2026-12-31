/** « Fiche client » on the page of a person or a company (clients-ux.md §12). */
import { Link } from "@tanstack/react-router";
import { ArrowUpRightIcon } from "lucide-react";
import type { ClientLink_Serialize, ClientStage } from "@/bindings";
import { Button } from "@/components/ui/button";
import { SettingGroup, StatusBadge } from "@/components/ui-kit";
import { SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { FOCUS_RING, ICON_14 } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { ArchivedPill } from "../contacts/detail/pills";
import type { ContactChoice } from "./create/clientForm";
import { openNewClient } from "./create/register";

export function ClientRecordSection({
  contact,
  record,
}: {
  contact: ContactChoice;
  record: ClientLink_Serialize | null;
}) {
  return (
    <SettingGroup title={t("clients.record.title")} divided={false} spaced={false}>
      {record ? <Record record={record} /> : <NoRecord contact={contact} />}
    </SettingGroup>
  );
}

function Record({ record: { id, stage, status, archived_at } }: { record: ClientLink_Serialize }) {
  return (
    <div className="flex flex-wrap items-center gap-2 px-4 py-3">
      <span className="corps-fort text-foreground">{t(`clients.stage.${stage}`)}</span>
      <StatusBadge color={status.color} label={status.label} inactive={!status.active} size="detail" />
      {archived_at !== null && <ArchivedPill />}
      <Link
        to="/clients/$id"
        params={{ id }}
        className={cn(
          "corps-fort ml-auto inline-flex items-center gap-1 rounded-(--rayon-petit) text-primary hover:underline",
          FOCUS_RING,
        )}
      >
        {t(`clients.record.open_${stage}`)}
        <ArrowUpRightIcon className={ICON_14} strokeWidth={1.5} aria-hidden="true" />
      </Link>
    </div>
  );
}

function NoRecord({ contact }: { contact: ContactChoice }) {
  const button = (stage: ClientStage) => (
    <Button
      variant="outline"
      className={SECONDARY_BUTTON}
      onClick={(event) => openNewClient(stage, contact, event.currentTarget)}
    >
      {t(`clients.record.make_${stage}`)}
    </Button>
  );
  return (
    <div className="flex flex-col items-start gap-3 p-4">
      <p className="corps text-muted-foreground">{t("clients.record.none")}</p>
      <div className="flex flex-wrap gap-3">
        {button("prospect")}
        {button("client")}
      </div>
    </div>
  );
}
