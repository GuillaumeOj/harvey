/** The page of a list of persons, companies, clients, prospects or matters (contacts-ux.md §1): header, then the table. */
import { useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import type { ReactNode } from "react";
import { useDocumentTitle } from "@/app/shell/pages";
import { usePageNew } from "@/app/shortcuts";
import { Button } from "@/components/ui/button";
import { type ColumnDef, DataTable, type DataTableProps, EmptyState, openQuickCreate } from "@/components/ui-kit";
import { PRIMARY_BUTTON } from "@/components/ui-kit/buttons";
import { isQueryFiltered } from "@/components/ui-kit/data-table/model";
import type { TableSortState } from "@/components/ui-kit/data-table/types";
import { type MessageKey, t } from "@/i18n";
import { formatReadError } from "@/lib/errors";
import type { ListView, ListViewState } from "../listViewState";

const DEFAULT_SORT: TableSortState = { column: "name", direction: "asc" };

/** What the table needs to know about the reads behind a list. */
export function listStatus(
  reads: readonly { isError: boolean; data: unknown; error: unknown; refetch: () => unknown }[],
) {
  // A failed refetch keeps what was read; a failed first read, of any page, shows the error and never a partial list.
  const failed = reads.filter((read) => read.isError && read.data === undefined);
  return {
    status: failed.length > 0 ? "error" : reads.some((read) => read.data === undefined) ? "loading" : "ready",
    errorDetail: failed[0] ? formatReadError(failed[0].error) : undefined,
    onRetry: () => {
      for (const read of failed) void read.refetch();
    },
  } as const;
}

const getRowId = (row: { id: string }) => row.id;
const isArchived = (row: { archived_at: string | null }) => row.archived_at !== null;

const PAGES = {
  person: {
    title: "nav.personnes",
    path: "/personnes/$id",
    modal: "contacts.person",
    empty: "personnes",
    view: "contacts.persons",
    gender: "feminine",
  },
  company: {
    title: "nav.societes",
    path: "/societes/$id",
    modal: "contacts.company",
    empty: "societes",
    view: "contacts.companies",
    gender: "feminine",
  },
  client: {
    title: "nav.clients",
    path: "/clients/$id",
    modal: "clients.client",
    empty: "clients",
    view: "clients.clients",
    gender: "masculine",
  },
  prospect: {
    title: "nav.prospects",
    path: "/clients/$id",
    modal: "clients.prospect",
    empty: "prospects",
    view: "clients.prospects",
    gender: "masculine",
  },
  matter: {
    title: "nav.dossiers",
    path: "/dossiers/$id",
    modal: "matters.matter",
    empty: "dossiers",
    view: "matters.matters",
    gender: "masculine",
    // The latest first.
    sort: { column: "reference", direction: "desc" },
  },
} as const satisfies Record<
  string,
  {
    view: ListView;
    sort?: NonNullable<TableSortState>;
    [key: string]: string | NonNullable<TableSortState> | undefined;
  }
>;

/** What the page gives to whatever draws its records. */
export interface ListBodyParts {
  /** No record at all: the drawing and the only « Nouveau … » button. */
  empty: ReactNode;
  openRecord: (id: string) => void;
}

export interface ContactListProps<T> {
  entity: keyof typeof PAGES;
  columns: readonly ColumnDef<T>[];
  rows: readonly T[];
  filters?: NonNullable<DataTableProps<T>["filters"]>;
  /** The search, filters and switch, which outlive the page (decision 11); the table holds the sort. */
  view: ListViewState;
  onViewChange: (view: ListViewState) => void;
  searchPlaceholder: MessageKey;
  itemNoun: { one: MessageKey; other: MessageKey };
  status: "loading" | "error" | "ready";
  errorDetail: string | undefined;
  onRetry: () => void;
  /** Records under the archived switch, before search and filters. */
  totalCount: number | undefined;
  archivedCount: number | undefined;
  /** In the header, before « Nouveau … ». */
  actions?: ReactNode;
  /** Takes the place of the table (the kanban). */
  body?: ((shared: ListBodyParts) => ReactNode) | undefined;
  /** A new key starts the table again from `view`, which it reads once. */
  tableKey?: string | undefined;
}

export function ContactList<T extends { id: string; archived_at: string | null }>({
  entity,
  columns,
  rows,
  view,
  onViewChange,
  status,
  itemNoun,
  errorDetail,
  totalCount,
  archivedCount,
  actions,
  body,
  tableKey,
  ...table
}: ContactListProps<T>) {
  const page = PAGES[entity];
  const title = t(page.title);
  useDocumentTitle(title);
  const navigate = useNavigate();
  const create = () => openQuickCreate(page.modal);
  usePageNew(create);
  const createLabel = t(`empty.${page.empty}.action`);
  // No record at all: the empty state holds the only « Nouvelle … » button. Under a search or a filter the table shows
  // « no result » instead, so the header keeps its own.
  const { filtered } = isQueryFiltered(view, table.filters ?? []);
  const none = status === "ready" && !filtered && totalCount === 0 && archivedCount === 0;

  const openRecord = (id: string) => void navigate({ to: page.path, params: { id } });
  const empty = (
    <EmptyState
      illustration={page.empty}
      title={t(`empty.${page.empty}.title`)}
      text={t(`empty.${page.empty}.text`)}
      action={{ label: createLabel, onClick: create, icon: Plus }}
    />
  );

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Focused after a navigation (shell-ux.md §5.2). */}
        <h1 tabIndex={-1} className="titre-page text-foreground outline-none">
          {title}
        </h1>
        <div className="flex flex-wrap items-center gap-2">
          {actions}
          {!none && (
            <Button className={PRIMARY_BUTTON} onClick={create}>
              <Plus aria-hidden="true" />
              {createLabel}
            </Button>
          )}
        </div>
      </div>
      {body ? (
        body({ empty, openRecord })
      ) : (
        <DataTable<T>
          key={tableKey}
          {...table}
          mode="server"
          label={page.title}
          viewId={page.view}
          columns={columns}
          rows={rows}
          getRowId={getRowId}
          isArchived={isArchived}
          defaultSort={"sort" in page ? page.sort : DEFAULT_SORT}
          initialQuery={view}
          onQueryChange={({ search, filters, showArchived }) => onViewChange({ search, filters, showArchived })}
          status={status}
          itemNoun={{ ...itemNoun, gender: page.gender }}
          onOpenRow={(row) => openRecord(row.id)}
          {...(errorDetail !== undefined && { errorDetail })}
          {...(totalCount !== undefined && { totalCount })}
          {...(archivedCount !== undefined && { archivedCount })}
          empty={empty}
        />
      )}
    </div>
  );
}
