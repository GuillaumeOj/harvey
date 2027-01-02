/** The six columns of the matters (matters-ux.md §1.1, widths of design/README.md). */
import type { RefValue_Serialize } from "@/bindings";
import { type ColumnDef, StatusBadge } from "@/components/ui-kit";
import { asLocalDate, formatDate } from "@/lib/format";
import { Value } from "../../contacts/lists/cells";
import type { MatterRow } from "../queries";

/** Numbers compare by their value, whatever their width: « 2026-9 » comes before « 2026-10 ». */
const referenceOrder = (reference: string): string => reference.replace(/\d+/g, (digits) => digits.padStart(12, "0"));

/** `statuses`: the list the status column sorts by. */
export function matterColumns(statuses: readonly RefValue_Serialize[]): readonly ColumnDef<MatterRow>[] {
  const positions = new Map(statuses.map((status) => [status.id, status.position]));
  return [
    {
      id: "reference",
      header: "matters.column.reference",
      width: "9rem",
      cell: (row) => <span className="mono">{row.reference}</span>,
      sortValue: (row) => referenceOrder(row.reference),
    },
    {
      id: "title",
      header: "matters.column.title",
      width: "minmax(12rem, 2.5fr)",
      main: true,
      cell: (row) => row.title,
      sortValue: (row) => row.title,
    },
    {
      id: "client",
      header: "clients.stage.client",
      width: "minmax(9rem, 1.5fr)",
      hideBelow: 30,
      cell: (row) => row.client.list_name,
      sortValue: (row) => row.client.list_name,
    },
    {
      id: "status",
      header: "clients.field.status",
      width: "11.25rem",
      hideBelow: 41.25,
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
      width: "minmax(9rem, 1fr)",
      hideBelow: 50.25,
      cell: (row) => <Value text={row.practice_area?.label ?? null} />,
      sortValue: (row) => row.practice_area?.label ?? null,
    },
    {
      id: "opened",
      header: "matters.column.opened",
      width: "6.5rem",
      hideBelow: 56.75,
      tabular: true,
      cell: (row) => formatDate(asLocalDate(row.opened_date)),
      sortValue: (row) => row.opened_date,
    },
  ];
}
