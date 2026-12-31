/** `/clients/$id` and `/clients/$id/$tab` (clients-ux.md §7): one page for a client and a prospect. */
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate, useParams } from "@tanstack/react-router";
import { LoaderCircle, MailIcon, PhoneIcon, UserCheckIcon } from "lucide-react";
import { type ReactElement, type Ref, useEffect, useId, useRef, useState } from "react";
import { focusMainHeading } from "@/app/shell/focusHeading";
import type { ContactPointKind } from "@/bindings";
import { Button } from "@/components/ui/button";
import { EmptyState, ExternalLink, StatusBadge, TabList, TabPanel, toast, toastError } from "@/components/ui-kit";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { Hidden, Tip } from "@/components/ui-kit/Tip";
import { t } from "@/i18n";
import { ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { DetailFrame, SectionSkeletons } from "../../contacts/detail/DetailFrame";
import { contactHref } from "../../contacts/detail/points/contactHref";
import type { Client } from "../../contacts/keys";
import { BillingDialog } from "../dialogs/BillingDialog";
import { toastConverted, toastRefused } from "../dialogs/outcome";
import { KIND } from "../kind";
import { cardOfClient, type MoveOutcome, moveProspect, statusOf } from "../move";
import { CLIENT_LISTS, type ClientRow, useClient } from "../queries";
import { settledClient } from "../writes";
import { CLIENT_TABS, type ClientTabId, clientTab } from "./tabs";

const SKELETON = [
  ["clients.group.follow_up", 5],
  ["clients.group.contact", 4],
  ["clients.billing.title", 4],
] as const;

const [OVERVIEW] = CLIENT_TABS;

export function ClientPage() {
  const { id, tab } = useParams({ strict: false });
  const shown = CLIENT_TABS.find((entry) => entry.id === tab) ?? OVERVIEW;
  return id === undefined ? null : <ClientDetail key={id} id={id} tab={shown.id} />;
}

/** The stage while the record is read: that of its row, when a list has been shown. */
function useListedStage(id: string) {
  const client = useQueryClient();
  const [stage] = useState(
    () =>
      client
        .getQueriesData<ClientRow[] | number>({ queryKey: CLIENT_LISTS })
        .flatMap(([, rows]) => (Array.isArray(rows) ? rows : []))
        .find((row) => row.id === id)?.stage,
  );
  return stage;
}

function ClientDetail({ id, tab }: { id: string; tab: ClientTabId }) {
  const query = useClient(id);
  const listed = useListedStage(id);
  const stage = query.data?.stage ?? listed ?? "client";
  const navigate = useNavigate();
  const idPrefix = useId();
  const Content = clientTab(tab);
  const panel = (record: Client | undefined) => {
    if (!Content) return <ComingSoon />;
    if (record) return <Content record={record} />;
    return tab === OVERVIEW.id && <SectionSkeletons sections={SKELETON} />;
  };
  const conversion = useConversion(query.data);
  return (
    <>
      <DetailFrame
        kind={stage}
        id={id}
        query={query}
        nameOf={nameOf}
        headerOf={(record) => <Header record={record} />}
        actions={
          <>
            {conversion.button}
            <NewMatter />
          </>
        }
        deleteTextOf={(record) => `clients.delete.text.${record.contact.kind}`}
      >
        {(record) => (
          <>
            <TabList
              label={t("clients.tabs.label")}
              idPrefix={idPrefix}
              tabs={CLIENT_TABS.map((entry) => ({ id: entry.id, label: t(entry.label) }))}
              value={tab}
              onChange={(next) =>
                // Back returns to where the page was opened from.
                void (next === OVERVIEW.id
                  ? navigate({ to: "/clients/$id", params: { id }, replace: true })
                  : navigate({ to: "/clients/$id/$tab", params: { id, tab: next }, replace: true }))
              }
            />
            <TabPanel idPrefix={idPrefix} value={tab} focusable={!Content} className="flex flex-col gap-6">
              {panel(record)}
            </TabPanel>
          </>
        )}
      </DetailFrame>
      {conversion.dialog}
    </>
  );
}

const nameOf = (record: Client) => record.contact.display_name;

/** The kind and the status, then the first e-mail and phone. */
function Header({ record }: { record: Client }) {
  const { stage, contact, contact_points } = record;
  const status = statusOf(record);
  const first = (kind: ContactPointKind) => {
    const points = contact_points.filter((point) => point.kind === kind && point.value);
    return points.find((point) => point.is_primary) ?? points[0];
  };
  const points = [
    { point: first("email"), Icon: MailIcon, label: "contacts.point.write" },
    { point: first("phone"), Icon: PhoneIcon, label: "contacts.point.call" },
  ] as const;
  return (
    <>
      <div className="corps mt-1 flex flex-wrap items-center gap-2 text-muted-foreground">
        <span>
          {[
            t(`clients.stage.${stage}`),
            t(KIND[contact.kind].label),
            contact.archived_at !== null && t(`clients.contact_archived.${contact.kind}`),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
        {status && <StatusBadge color={status.color} label={status.label} inactive={!status.active} size="detail" />}
      </div>
      {points.some(({ point }) => point) && (
        <div className="corps mt-2 flex flex-wrap items-center gap-x-6 gap-y-1">
          {points.map(({ point, Icon, label }) => {
            if (!point?.value) return null;
            const href = contactHref(point);
            return (
              <span key={label} className="flex min-w-0 items-center gap-2">
                <Icon className={cn(ICON, "text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
                {href ? (
                  <ExternalLink href={href} label={t(label, { value: point.value })}>
                    {point.value}
                  </ExternalLink>
                ) : (
                  <span className="wrap-anywhere">{point.value}</span>
                )}
              </span>
            );
          })}
        </div>
      )}
    </>
  );
}

/** Says `text` over the button and to a screen reader. The child has `aria-describedby={id}`. */
function Described({ id, text, children }: { id: string; text: string; children: ReactElement }) {
  return (
    <>
      <Tip text={text}>{children}</Tip>
      <Hidden id={id} text={text} />
    </>
  );
}

/** « Nouveau dossier » comes with the matters. */
function NewMatter() {
  const id = useId();
  return (
    <Described id={id} text={t("page.placeholder.title")}>
      <Button variant="outline" className={SECONDARY_BUTTON} aria-disabled="true" aria-describedby={id}>
        {t("empty.dossiers.action")}
      </Button>
    </Described>
  );
}

const TARGET = { id: null, semantic: "converted" } as const;

/** « Convertir en client »: the button, and the billing dialog of a refusal, which outlives it. */
function useConversion(record: Client | undefined) {
  const client = useQueryClient();
  const buttonRef = useRef<HTMLButtonElement>(null);
  const busy = useRef(false);
  const [converting, setConverting] = useState(false);
  /** What the conversion was refused with, for the billing dialog. */
  const [refusal, setRefusal] = useState<{ error: unknown } | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const convert = async () => {
    if (busy.current || !record) return;
    busy.current = true;
    setConverting(true);
    // A field just changed may still be saving: its save is no change made elsewhere.
    const outcome = await moveProspect(client, cardOfClient(await settledClient(client, record)), TARGET);
    busy.current = false;
    setConverting(false);
    if (outcome.kind === "billing") {
      // The page is no longer there to ask: what the server said is all there is to tell.
      if (mounted.current) setRefusal({ error: outcome.error });
      else toastError(outcome.error);
    } else if (outcome.kind === "changed") toast.error(t("error.conflict"));
    else told(outcome, mounted.current);
  };

  return {
    button: record?.stage === "prospect" && (
      <ConvertButton ref={buttonRef} busy={converting} onClick={() => void convert()} />
    ),
    dialog: refusal && record && (
      <BillingDialog
        record={record}
        convert={{ target: TARGET, error: refusal.error }}
        opener={buttonRef.current}
        onClose={() => setRefusal(null)}
        afterConvert={(outcome) => {
          // The dialog has told the refusals.
          if (outcome.kind === "converted") toastConverted();
          focusMainHeading();
        }}
      />
    ),
  };
}

function ConvertButton({ ref, busy, onClick }: { ref: Ref<HTMLButtonElement>; busy: boolean; onClick: () => void }) {
  const id = useId();
  return (
    <Described id={id} text={t("clients.drop.convert_final")}>
      <Button
        ref={ref}
        className={PRIMARY_BUTTON}
        aria-describedby={id}
        aria-busy={busy || undefined}
        onClick={onClick}
      >
        {busy ? (
          <LoaderCircle className="animate-spin motion-reduce:animate-none" aria-hidden="true" />
        ) : (
          <UserCheckIcon className={ICON} strokeWidth={1.5} aria-hidden="true" />
        )}
        {t(busy ? "clients.converting" : "clients.action.convert")}
      </Button>
    </Described>
  );
}

/**
 * The user is on the record's page: the toast has no link to it. The button goes: the name takes the focus, unless the
 * page was left meanwhile (`onPage`).
 */
function told(outcome: MoveOutcome, onPage: boolean): void {
  toastRefused(outcome);
  if (outcome.kind === "converted") toastConverted();
  if (onPage && (outcome.kind === "converted" || outcome.kind === "already_converted")) focusMainHeading();
}

function ComingSoon() {
  return (
    <div className="px-6 pt-24">
      <EmptyState title={t("page.placeholder.title")} text={t("page.placeholder.body")} />
    </div>
  );
}
