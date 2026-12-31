/** The frame of the page of a person or a company (contacts-ux.md §2): breadcrumb, banner, header, then the sections. */
import type { UseQueryResult } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArchiveIcon, ChevronLeftIcon } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { useDocumentTitle } from "@/app/shell/pages";
import { usePageNew } from "@/app/shortcuts";
import { Button } from "@/components/ui/button";
import { openQuickCreate, SettingGroup } from "@/components/ui-kit";
import { ON_TINT_SECONDARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { type MessageKey, t } from "@/i18n";
import { FOCUS_RING, ICON, ICON_14 } from "@/lib/controlClasses";
import { formatAppError } from "@/lib/errors";
import { asUtcInstant, formatDate } from "@/lib/format";
import type { IpcError } from "@/lib/ipc";
import { cn } from "@/lib/utils";
import { isNotFound } from "../errors";
import type { ContactEntity, Records } from "../keys";
import { ENTITY } from "./entity";
import { GonePage } from "./GonePage";
import { RecordActions, useArchiving } from "./RecordActions";

interface DetailFrameProps<E extends ContactEntity> {
  entity: E;
  id: string;
  query: UseQueryResult<Records[E], IpcError>;
  nameOf: (record: Records[E]) => string;
  /** The parts of the line under the name; the absent ones are left out. */
  subtitleOf: (record: Records[E]) => (string | null | undefined)[];
  /** The sections shown while the record loads, with their number of lines. */
  skeleton: readonly (readonly [title: MessageKey, rows: number])[];
  children: (record: Records[E]) => ReactNode;
}

export function DetailFrame<E extends ContactEntity>({
  entity,
  id,
  query,
  nameOf,
  subtitleOf,
  skeleton,
  children,
}: DetailFrameProps<E>) {
  const { title, list, modal } = ENTITY[entity];
  useDocumentTitle(t(title));
  usePageNew(() => openQuickCreate(modal));
  const archiving = useArchiving(entity, id);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const record = query.data;
  const archived = record?.archived_at ?? null;

  // « Restaurer » and « Réessayer » go away once they have worked: the name takes the focus they had.
  const focusName = useRef(false);
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when either button may have gone.
  useEffect(() => {
    if (!focusName.current || archived !== null || record === undefined) return;
    focusName.current = false;
    if (document.activeElement === document.body) headingRef.current?.focus();
  }, [archived, record === undefined]);

  // A record deleted elsewhere goes even if it is still in the cache; any other failed refetch keeps the page. It stays
  // gone while it is read again: leaving `GonePage` would give up the unsaved notes it shows.
  const gone = useRef(false);
  if (isNotFound(query.error)) gone.current = true;
  else if (query.isSuccess) gone.current = false;
  if (gone.current) return <GonePage entity={entity} id={id} />;

  const failed = record === undefined && query.isError;
  const loading = record === undefined && !failed;
  const subtitle = record ? subtitleOf(record).filter(Boolean).join(" · ") : "";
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
        {t(title)}
      </Link>
      {archived !== null && (
        <div
          role="status"
          className="mt-3 flex flex-wrap items-center gap-2 rounded-(--rayon-moyen) bg-statut-attention-fond py-2 pr-2 pl-4"
        >
          <ArchiveIcon className={cn(ICON, "text-statut-attention")} strokeWidth={1.5} aria-hidden="true" />
          <p className="corps min-w-0 flex-1 text-foreground">
            {t(`contacts.${entity}.banner`, { date: formatDate(asUtcInstant(archived)) })}
          </p>
          <button
            type="button"
            className={ON_TINT_SECONDARY_BUTTON}
            onClick={() => {
              focusName.current = true;
              void archiving.restore();
            }}
          >
            {t("contacts.action.restore")}
          </button>
        </div>
      )}
      <header className="mt-3 mb-6 flex items-start gap-2">
        <div className="min-w-0 flex-1">
          {/* The same element from loading to loaded: it keeps the focus the navigation gave it. */}
          <h1 ref={headingRef} tabIndex={-1} className="titre-page wrap-anywhere text-foreground outline-none">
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
          {subtitle && <p className="corps mt-1 wrap-anywhere text-muted-foreground">{subtitle}</p>}
        </div>
        {record && (
          <div className="flex min-h-(--coque-controle) shrink-0 items-center gap-2">
            {archived !== null && (
              <span className="etiquette inline-flex h-5 items-center rounded-full border border-surface-bordure-controle px-2 text-muted-foreground">
                {t("contacts.archived.badge")}
              </span>
            )}
            <RecordActions entity={entity} id={id} name={nameOf(record)} archived={archived !== null} />
          </div>
        )}
      </header>
      {failed ? (
        <div className="-mt-3 flex flex-col items-start gap-4">
          <p role="alert" className="corps text-muted-foreground">
            {formatAppError(query.error)}
          </p>
          <Button
            variant="outline"
            className={SECONDARY_BUTTON}
            onClick={() => {
              focusName.current = true;
              void query.refetch();
            }}
          >
            {t("table.error.retry")}
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {record
            ? children(record)
            : skeleton.map(([section, rows]) => (
                <SettingGroup key={section} title={t(section)} divided={false} spaced={false}>
                  <SkeletonRows count={rows} />
                </SettingGroup>
              ))}
        </div>
      )}
    </div>
  );
}

const WIDTHS = ["w-[13.75rem]", "w-[8.75rem]", "w-[11.25rem]", "w-[7.5rem]"];

/** Grey bars in place of `count` rows. */
export function SkeletonRows({ count }: { count: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col gap-1 px-4 py-2">
      {Array.from({ length: count }, (_, row) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: identical static rows.
        <div key={row} className="flex h-9 items-center gap-[5.5rem]">
          <div className="h-3 w-24 rounded-full bg-surface-separateur" />
          <div className={cn("h-3 rounded-full bg-surface-separateur", WIDTHS[row % WIDTHS.length])} />
        </div>
      ))}
    </div>
  );
}
