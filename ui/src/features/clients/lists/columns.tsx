/** The five columns of Clients and Prospects (clients-ux.md §1.1). */
import type { RefValue_Serialize } from "@/bindings";
import { type ColumnDef, StatusBadge } from "@/components/ui-kit";
import { t } from "@/i18n";
import { ICON } from "@/lib/controlClasses";
import { asLocalDate, formatDate } from "@/lib/format";
import { cn } from "@/lib/utils";
import { Value } from "../../contacts/lists/cells";
import { KIND } from "../kind";
import type { ClientRow } from "../queries";

function Kind({ kind }: { kind: ClientRow["kind"] }) {
  const { icon: Icon, label } = KIND[kind];
  return (
    <span className="flex items-center gap-2">
      <Icon className={cn(ICON, "text-muted-foreground")} aria-hidden="true" />
      {t(label)}
    </span>
  );
}

/** `statuses`: the list the status column sorts by. */
export function clientColumns(statuses: readonly RefValue_Serialize[]): readonly ColumnDef<ClientRow>[] {
  const positions = new Map(statuses.map((status) => [status.id, status.position]));
  return [
    {
      id: "name",
      header: "contacts.field.name",
      width: "minmax(12rem, 2fr)",
      cell: (row) => row.list_name,
      sortValue: (row) => row.list_name,
    },
    {
      id: "kind",
      header: "clients.column.kind",
      // The heading and its sort arrow fit.
      width: "10rem",
      hideBelow: 42,
      cell: (row) => <Kind kind={row.kind} />,
      sortValue: (row) => t(KIND[row.kind].label),
    },
    {
      id: "status",
      header: "clients.field.status",
      // The longest default status fits at any width of the window.
      width: "minmax(10rem, 1fr)",
      cell: ({ status }) => (
        // The track lets the badge shrink, so that a long label is cut inside it.
        <span className="grid grid-cols-[minmax(0,max-content)]">
          <StatusBadge color={status.color} label={status.label} inactive={!status.active} />
        </span>
      ),
      sortValue: (row) => positions.get(row.status.id) ?? null,
    },
    {
      id: "area",
      header: "clients.column.area",
      width: "minmax(10rem, 1.5fr)",
      hideBelow: 32,
      cell: (row) => <Value text={row.expected_area?.label ?? null} />,
      sortValue: (row) => row.expected_area?.label ?? null,
    },
    {
      id: "last_activity",
      header: "clients.column.last_activity",
      width: "10rem",
      tabular: true,
      hideBelow: 52,
      cell: (row) => (
        <Value text={row.last_activity && formatDate(asLocalDate(row.last_activity))} missing="clients.no_activity" />
      ),
      sortValue: (row) => row.last_activity,
    },
  ];
}
