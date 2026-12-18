import { useQueryClient } from "@tanstack/react-query";
import { useCallback, useState } from "react";
import type { TableSort } from "@/bindings";
import { settingQuery, settingQueryKey, useSetting, useSettingsCommands, useUpdateSetting } from "@/lib/settings";
import { sameSort } from "./model";
import type { TableSortState } from "./types";

type SortMap = { [key in string]: TableSort };

const KEY = "ui.table_sorts" as const;

/** Writes are chained so two tables changing their sort back to back each start from the other's result. */
let writes: Promise<unknown> = Promise.resolve();

/** What the backend accepts for a view id and a column id (`validate_table_sorts`). */
const VALID_ID = /^[a-z0-9_.-]{1,64}$/;

/**
 * The sort of one list view, persisted in the device setting `ui.table_sorts` (one map for all views).
 *
 * - No `viewId`: plain local state, nothing persisted.
 * - A stored column the table no longer has (`columnIds`) is ignored: the fallback applies.
 * - Setting the fallback sort, or `null`, deletes the view's entry.
 * - Every write rebuilds the map from the latest cached value (read first if not cached yet), changing only its own
 *   `viewId`.
 *
 * Returns `[sort, setSort, ready]`; `ready` is false until the stored map is read, so a table can hold back its rows
 * instead of flashing the default order.
 */
export function useTableSort(
  viewId: string | undefined,
  fallback: TableSortState,
  columnIds?: readonly string[],
): [TableSortState, (sort: TableSortState) => void, boolean] {
  if (viewId !== undefined) {
    const bad = [viewId, ...(columnIds ?? [])].find((id) => !VALID_ID.test(id));
    if (bad !== undefined) throw new Error(`DataTable view/column id "${bad}" must match ${VALID_ID} to be persisted`);
  }
  const client = useQueryClient();
  // Only a persisted view reads the stored map: a table without `viewId` asks the backend for nothing.
  const setting = useSetting(KEY, { enabled: viewId !== undefined });
  const update = useUpdateSetting();
  const source = useSettingsCommands();
  // The sort the user chose this session wins over the stored one: persisting is best effort.
  const [local, setLocal] = useState<TableSortState>(fallback);
  const [chosen, setChosen] = useState<{ viewId: string; sort: TableSortState } | null>(null);

  const { mutateAsync } = update;
  const setSort = useCallback(
    (sort: TableSortState) => {
      if (viewId === undefined) {
        setLocal(sort);
        return;
      }
      setChosen({ viewId, sort });
      writes = writes
        .then(async () => {
          // Never rebuild from `{}` while the map is unread (or failed to load): that would erase the other views.
          const latest =
            client.getQueryData<SortMap>(settingQueryKey(KEY)) ?? (await client.fetchQuery(settingQuery(KEY, source)));
          const { [viewId]: _old, ...others } = latest;
          const value: SortMap = sort === null || sameSort(sort, fallback) ? others : { ...others, [viewId]: sort };
          return mutateAsync({ key: KEY, value });
        })
        .catch(() => undefined); // a failed write is rolled back by `useUpdateSetting`
    },
    [viewId, fallback, client, source, mutateAsync],
  );

  if (viewId === undefined) return [local, setSort, true];
  if (chosen?.viewId === viewId) return [chosen.sort ?? fallback, setSort, true];
  const stored = setting.data?.[viewId];
  const usable = stored !== undefined && (columnIds === undefined || columnIds.includes(stored.column));
  return [usable ? stored : fallback, setSort, !setting.isPending];
}
