/** The frame of the two contact lists (contacts-ux.md §1): header, then the table. */
import { useNavigate } from "@tanstack/react-router";
import { Plus } from "lucide-react";
import { useDocumentTitle } from "@/app/shell/pages";
import { usePageNew } from "@/app/shortcuts";
import { Button } from "@/components/ui/button";
import { type ColumnDef, DataTable, type DataTableProps, EmptyState, openQuickCreate } from "@/components/ui-kit";
import { PRIMARY_BUTTON } from "@/components/ui-kit/buttons";
import { isFilterActive } from "@/components/ui-kit/data-table/model";
import type { TableSortState } from "@/components/ui-kit/data-table/types";
import { type MessageKey, t } from "@/i18n";
import { formatAppError } from "@/lib/errors";
import type { ContactEntity } from "../keys";
import type { ListViewState } from "../listViewState";

const DEFAULT_SORT: TableSortState = { column: "name", direction: "asc" };

/** What the table needs to know about the reads behind a list. */
export function listStatus(
  reads: readonly { isError: boolean; data: unknown; error: unknown; refetch: () => unknown }[],
) {
  // A failed refetch keeps what was read; a failed first read, of any page, shows the error and never a partial list.
  const failed = reads.filter((read) => read.isError && read.data === undefined);
  return {
    status: failed.length > 0 ? "error" : reads.some((read) => read.data === undefined) ? "loading" : "ready",
    errorDetail: failed[0] ? formatAppError(failed[0].error) : undefined,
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
  },
  company: {
    title: "nav.societes",
    path: "/societes/$id",
    modal: "contacts.company",
    empty: "societes",
    view: "contacts.companies",
  },
} as const satisfies Record<ContactEntity, object>;

interface ContactListProps<T> {
  entity: ContactEntity;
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
  const asked = view.search.trim() !== "" || Object.values(view.filters).some(isFilterActive);
  const none = status === "ready" && !asked && totalCount === 0 && archivedCount === 0;

  return (
    <div className="flex h-full min-h-0 flex-col gap-4 p-6">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {/* Focused after a navigation (shell-ux.md §5.2). */}
        <h1 tabIndex={-1} className="titre-page text-foreground outline-none">
          {title}
        </h1>
        {!none && (
          <Button className={PRIMARY_BUTTON} onClick={create}>
            <Plus aria-hidden="true" />
            {createLabel}
          </Button>
        )}
      </div>
      <DataTable<T>
        {...table}
        mode="server"
        label={page.title}
        viewId={page.view}
        columns={columns}
        rows={rows}
        getRowId={getRowId}
        isArchived={isArchived}
        defaultSort={DEFAULT_SORT}
        initialQuery={view}
        onQueryChange={({ search, filters, showArchived }) => onViewChange({ search, filters, showArchived })}
        status={status}
        itemNoun={{ ...itemNoun, gender: "feminine" }}
        onOpenRow={(row) => void navigate({ to: page.path, params: { id: row.id } })}
        {...(errorDetail !== undefined && { errorDetail })}
        {...(totalCount !== undefined && { totalCount })}
        {...(archivedCount !== undefined && { archivedCount })}
        empty={
          <EmptyState
            illustration={page.empty}
            title={t(`empty.${page.empty}.title`)}
            text={t(`empty.${page.empty}.text`)}
            action={{ label: createLabel, onClick: create, icon: Plus }}
          />
        }
      />
    </div>
  );
}
