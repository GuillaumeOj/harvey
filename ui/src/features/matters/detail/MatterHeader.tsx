/** The header of a matter (matters-ux.md §4): reference and actions, title, then its values, each saved on its own. */
import { Link } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import { ENTITY_ICONS } from "@/components/editor/mentions/entity-icons";
import { StatusBadge, useAnnounce } from "@/components/ui-kit";
import { counterText } from "@/components/ui-kit/form/TextField";
import { t } from "@/i18n";
import { FOCUS_RING, ICON } from "@/lib/controlClasses";
import { asUtcInstant, formatDate } from "@/lib/format";
import { useRefList } from "@/lib/reference/useRefList";
import { cn } from "@/lib/utils";
import { ArchivedPill, PrimaryPill } from "../../contacts/detail/pills";
import { LineMessages, RecordSelect, RecordText, useRecordFields } from "../../contacts/detail/RecordField";
import type { RecordHeader } from "../../contacts/detail/RecordFrame";
import type { Matter } from "../../contacts/keys";
import { MATTER_FIELD_LABELS, matterFields, saveMatterFields } from "../matterFields";
import { MatterActions } from "./MatterActions";
import { MatterHeaderSlotView } from "./registry";

const TITLE_MAX_LENGTH = 200;

export function MatterHeader({ record, loading, archived, heading, placeholder }: RecordHeader<Matter>) {
  return (
    <>
      {record ? (
        <ReferenceLine matter={record} archived={archived !== null} />
      ) : (
        loading && <span aria-hidden="true" className={cn(BAR, "mb-2 h-5 w-24")} />
      )}
      {/*
        The same element from loading to loaded: it keeps the focus the navigation gave it. Named, once it holds the
        field: it would otherwise be read as a label and a value.
      */}
      <h1
        {...heading}
        aria-label={record?.title}
        className={cn("outline-none", record ? "-mx-2 mt-1" : "titre-page text-foreground")}
      >
        {record ? <Title matter={record} /> : placeholder}
      </h1>
      {record ? <Values matter={record} /> : loading && <ValuesSkeleton />}
    </>
  );
}

const BAR = "block rounded-(--rayon-petit) bg-surface-separateur";

/** A label and a value for each of the four columns of an open matter. */
function ValuesSkeleton() {
  return (
    <div aria-hidden="true" className="mt-3 flex flex-wrap gap-x-6 gap-y-3">
      {["w-28", "w-32", "w-28", "w-20"].map((width, column) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: a fixed list.
        <span key={column} className="flex flex-col gap-3">
          <span className={cn(BAR, "h-2.5 w-14")} />
          <span className={cn(BAR, "h-4", width)} />
        </span>
      ))}
    </div>
  );
}

function ReferenceLine({ matter, archived }: { matter: Matter; archived: boolean }) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <p className="corps min-w-0 text-muted-foreground">
        <span className="mono wrap-anywhere select-text" aria-hidden="true">
          {matter.reference}
        </span>
        <span className="sr-only">{t("matters.header.reference_sr", { reference: matter.reference })}</span>
      </p>
      {archived && <ArchivedPill feminine={false} />}
      <div className="ml-auto flex min-h-(--coque-controle) flex-wrap items-center gap-2">
        <MatterHeaderSlotView slot="timer" matter={matter} />
        <MatterHeaderSlotView slot="pin" matter={matter} />
        <MatterActions matter={matter} />
      </div>
    </div>
  );
}

/** The autosave of the header's fields: one writer per matter, shared by the title and the values. */
const useMatterFields = (matter: Matter) =>
  useRecordFields({
    entity: "matter",
    record: matter,
    fields: matterFields,
    save: saveMatterFields,
    labels: MATTER_FIELD_LABELS,
  });

function Title({ matter }: { matter: Matter }) {
  const title = useMatterFields(matter)("title");
  return (
    <RecordText {...title} layout="title" required maxLength={TITLE_MAX_LENGTH} {...counterHelp(title.binding.value)} />
  );
}

const counterHelp = (value: string) => {
  const counter = counterText(value.length, TITLE_MAX_LENGTH);
  return counter === undefined ? {} : { help: counter };
};

/** What the header shows of a value, as listed or as stored on the matter. */
type Value = Pick<Matter["status"], "id" | "label" | "color" | "active">;

function Values({ matter }: { matter: Matter }) {
  const of = useMatterFields(matter);
  useClosingAnnouncement(matter.closed_at);
  const statuses = useRefList("matter_status").data ?? [];
  const areas = useRefList("practice_area").data ?? [];
  const { client, status, practice_area: area, closed_at } = matter;
  const Icon = ENTITY_ICONS[client.kind];
  // The stored value stays listed once deactivated, and shows before its list is read.
  const offered = <T extends { id: string; active: boolean }>(values: readonly T[], stored: T | null): readonly T[] => {
    const active = values.filter((value) => value.active || value.id === stored?.id);
    return stored && !active.some((value) => value.id === stored.id) ? [...active, stored] : active;
  };
  const badge = (value: Value) => ({
    value: value.id,
    content: <StatusBadge color={value.color} label={value.label} inactive={!value.active} size="detail" />,
  });
  const [below, setBelow] = useState<HTMLDivElement | null>(null);
  return (
    <LineMessages value={below}>
      <div className="mt-3 flex flex-wrap items-start gap-x-6 gap-y-4">
        <div className="flex min-w-0 flex-col">
          <span className="legende text-muted-foreground">{t("clients.stage.client")}</span>
          <span className="corps flex min-h-9 flex-wrap items-center gap-2">
            <Icon className={cn(ICON, "text-muted-foreground")} aria-hidden="true" />
            <Link
              to="/clients/$id"
              params={{ id: client.id }}
              className={cn("rounded-(--rayon-petit) wrap-anywhere text-marque-primaire underline", FOCUS_RING)}
            >
              {client.display_name}
            </Link>
            {client.stage === "prospect" && <PrimaryPill>{t("clients.stage.prospect")}</PrimaryPill>}
            {client.archived_at !== null && <ArchivedPill feminine={false} />}
          </span>
        </div>
        <div className="-mx-2 min-w-0">
          <RecordSelect {...of("status_id")} layout="stacked" options={offered<Value>(statuses, status).map(badge)} />
        </div>
        <div className="-mx-2 min-w-0">
          <RecordSelect
            {...of("practice_area_id")}
            layout="stacked"
            clearable
            options={offered<Value>(areas, area).map((value) => ({ value: value.id, content: value.label }))}
          />
        </div>
        <div className="-mx-2 min-w-0">
          <RecordText {...of("opened_date")} layout="stacked" required example={t("form.date.placeholder")} />
        </div>
        {closed_at !== null && (
          <div className="flex flex-col">
            <span className="legende text-muted-foreground">{t("matters.header.closed")}</span>
            <span className="corps flex min-h-9 items-center tabular-nums">{formatDate(asUtcInstant(closed_at))}</span>
          </div>
        )}
      </div>
      {/* The errors and notices of these fields; room above for « Enregistré ». */}
      <div ref={setBelow} className="-mx-2 mt-5 flex flex-col gap-1 empty:hidden" />
    </LineMessages>
  );
}

/** Says a closing and a reopening seen on this page, not that of a matter opened closed. */
function useClosingAnnouncement(closedAt: string | null) {
  const announce = useAnnounce();
  const previous = useRef(closedAt);
  useEffect(() => {
    const before = previous.current;
    previous.current = closedAt;
    if (before === null && closedAt !== null) {
      announce(t("matters.announce.closed", { date: formatDate(asUtcInstant(closedAt)) }));
    } else if (before !== null && closedAt === null) announce(t("matters.announce.reopened"));
  }, [closedAt, announce]);
}
