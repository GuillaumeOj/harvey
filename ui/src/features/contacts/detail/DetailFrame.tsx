/** The frame of the page of a record (contacts-ux.md §2, clients-ux.md §7.1): breadcrumb, banner, header, then the sections. */
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArchiveIcon, ChevronLeftIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { useDocumentTitle } from "@/app/shell/pages";
import { usePageSection } from "@/app/shell/section";
import { usePageNew } from "@/app/shortcuts";
import { Button } from "@/components/ui/button";
import { openQuickCreate, SettingGroup } from "@/components/ui-kit";
import { ON_TINT_SECONDARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { type MessageKey, t } from "@/i18n";
import { FOCUS_RING, ICON, ICON_14 } from "@/lib/controlClasses";
import { formatReadError } from "@/lib/errors";
import { asUtcInstant, formatDate } from "@/lib/format";
import type { IpcError } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { isNotFound } from "../errors";
import { RECORD, type RecordKind } from "./entity";
import { GonePage } from "./GonePage";
import { ArchivedPill } from "./pills";
import { RecordActions, useArchiving } from "./RecordActions";
import { SkeletonRows } from "./SkeletonRows";

interface DetailFrameProps<R extends { archived_at: string | null }> {
  /** Its words and its section. */
  kind: RecordKind;
  id: string;
  query: UseQueryResult<R, IpcError>;
  nameOf: (record: R) => string;
  /** The parts of the line under the name; the absent ones are left out. */
  subtitleOf?: (record: R) => (string | null | undefined)[];
  /** What the header has under the name, in place of a plain line. */
  headerOf?: (record: R) => ReactNode;
  /** The buttons before the « … » menu. */
  actions?: ReactNode;
  /** The confirmation of the hard delete. */
  deleteTextOf?: (record: R) => MessageKey;
  /** What follows the header; `undefined` while the record loads. */
  children: (record: R | undefined) => ReactNode;
}

/** The sections shown while a record loads, with their number of lines. */
export function SectionSkeletons({ sections }: { sections: readonly (readonly [title: MessageKey, rows: number])[] }) {
  return sections.map(([title, rows]) => (
    <SettingGroup key={title} title={t(title)} divided={false} spaced={false}>
      <SkeletonRows count={rows} />
    </SettingGroup>
  ));
}

export function DetailFrame<R extends { archived_at: string | null }>({
  kind,
  id,
  query,
  nameOf,
  subtitleOf,
  headerOf,
  actions,
  deleteTextOf,
  children,
}: DetailFrameProps<R>) {
  const { entity, section, list, modal, banner, feminine } = RECORD[kind];
  useDocumentTitle(t(`nav.${section}`));
  usePageSection(section);
  usePageNew(() => openQuickCreate(modal));
  const archiving = useArchiving(kind, id);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const record = query.data;
  const archived = record?.archived_at ?? null;

  const failed = record === undefined && query.isError;

  // « Restaurer » and « Réessayer » go away once they have worked, or once the record is restored or read otherwise:
  // the name takes the focus they had. It also does after a retry that fails again, which draws a new button. React
  // reports no blur for a focused element that it removes.
  const focusName = useRef(false);
  const givesFocusToName = {
    onFocus: () => {
      focusName.current = true;
    },
    onBlur: () => {
      focusName.current = false;
    },
  };
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when either button may have gone.
  useEffect(() => {
    // Not while the record is read again: neither the name nor the error is there yet.
    if (!focusName.current || archived !== null || (record === undefined && !failed)) return;
    focusName.current = false;
    if (document.activeElement === document.body) headingRef.current?.focus();
  }, [archived, record === undefined, failed]);

  // A record deleted elsewhere goes even if it is still in the cache; any other failed refetch keeps the page. It stays
  // gone while it is read again: leaving `GonePage` would give up the unsaved notes it shows.
  const gone = useRef(false);
  if (isNotFound(query.error)) gone.current = true;
  else if (query.isSuccess) gone.current = false;
  if (gone.current) return <GonePage entity={entity} id={id} />;

  const loading = record === undefined && !failed;
  const subtitle = record && subtitleOf ? subtitleOf(record).filter(Boolean).join(" · ") : "";
  return (
    <div className="mx-auto flex w-full max-w-[47rem] flex-col px-6 pt-6 pb-8" aria-busy={loading || undefined}>
      <Link
        to={list}
        className={cn(
          "corps inline-flex items-center gap-1 self-start rounded-(--rayon-petit) text-muted-foreground hover:text-foreground",
          FOCUS_RING,
        )}
      >
        <ChevronLeftIcon className={ICON_14} strokeWidth={1.5} aria-hidden="true" />
        {t(`nav.${section}`)}
      </Link>
      {archived !== null && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center gap-2 rounded-(--rayon-moyen) bg-statut-attention-fond py-2 pr-2 pl-4"
        >
          <ArchiveIcon className={cn(ICON, "text-statut-attention")} strokeWidth={1.5} aria-hidden="true" />
          <p className="corps min-w-0 flex-1 text-foreground">
            {t(banner, { date: formatDate(asUtcInstant(archived)) })}
          </p>
          <button
            type="button"
            className={ON_TINT_SECONDARY_BUTTON}
            {...givesFocusToName}
            onClick={() => {
              focusName.current = true;
              void archiving.restore();
            }}
          >
            {t("contacts.action.restore")}
          </button>
        </div>
      )}
      <header className="mt-3 mb-6">
        {/* The buttons go under the name when they do not fit beside it. */}
        <div className="flex flex-wrap items-start gap-2">
          {/* « Archivée » follows the name, under it once the name takes the whole line. */}
          <div className="flex min-w-0 flex-1 basis-60 flex-wrap items-center gap-x-3 gap-y-1">
            {/* The same element from loading to loaded: it keeps the focus the navigation gave it. */}
            <h1
              ref={headingRef}
              tabIndex={-1}
              className={cn("titre-page min-w-0 wrap-anywhere text-foreground outline-none", loading && "flex-1")}
            >
              {record ? (
                nameOf(record)
              ) : failed ? (
                t("contacts.read_error.title")
              ) : (
                <>
                  <span className="sr-only">{t("contacts.loading")}</span>
                  <span
                    aria-hidden="true"
                    className="block h-[1.75rem] w-[16.25rem] max-w-full rounded-(--rayon-petit) bg-surface-separateur"
                  />
                </>
              )}
            </h1>
            {archived !== null && <ArchivedPill feminine={feminine} />}
          </div>
          {record && (
            <div className="flex min-h-(--coque-controle) max-w-full flex-wrap items-center gap-2">
              {actions}
              <RecordActions
                kind={kind}
                id={id}
                name={nameOf(record)}
                archived={archived !== null}
                deleteText={deleteTextOf?.(record)}
              />
            </div>
          )}
        </div>
        {subtitle && <p className="corps mt-1 wrap-anywhere text-muted-foreground">{subtitle}</p>}
        {record && headerOf?.(record)}
      </header>
      {failed ? (
        <div className="-mt-3 flex flex-col items-start gap-4">
          <p role="alert" className="corps text-muted-foreground">
            {formatReadError(query.error)}
          </p>
          <Button
            variant="outline"
            className={SECONDARY_BUTTON}
            {...givesFocusToName}
            onClick={() => {
              focusName.current = true;
              void query.refetch();
            }}
          >
            {t("table.error.retry")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-6">{children(record)}</div>
      )}
    </div>
  );
}
