import { type QueryKey, useQuery } from "@tanstack/react-query";
import { createContext, type ReactNode, useContext } from "react";
import { type AppError, commands, type IpcError, type RefList, type RefValue_Serialize, unwrap } from "@/lib/ipc";

type Result<T> = { status: "ok"; data: T } | { status: "error"; error: AppError };

/**
 * How a window reads a reference list. Each window is granted its own command (spec decision 2): the main window
 * `main__ref_list`, the settings window `ref_list`. The query key stays `["ref_value", list]` in both.
 */
export type RefListReader = (list: RefList) => Promise<Result<RefValue_Serialize[]>>;

export const MAIN_REF_LIST_READER: RefListReader = (list) => commands.mainRefList(list);
export const SETTINGS_REF_LIST_READER: RefListReader = (list) => commands.refList(list);

const RefListReaderContext = createContext<RefListReader | null>(null);

/** Gives `useRefList` its window's command. Every entry mounts it once. */
export function RefListReaderProvider({ reader, children }: { reader: RefListReader; children: ReactNode }) {
  return <RefListReaderContext value={reader}>{children}</RefListReaderContext>;
}

/** The reference-list reader of the current window (from `RefListReaderProvider`). */
export function useRefListReader(): RefListReader {
  const reader = useContext(RefListReaderContext);
  if (!reader) throw new Error("RefListReaderProvider manquant");
  return reader;
}

/** Query keys of the reference lists. The root is the `change_log.entity` name, so `entity_changed` refetches them. */
export const refValueKeys = {
  all: ["ref_value"] as QueryKey,
  list: (list: RefList) => ["ref_value", list] as const,
} as const;

/** The values of one reference list, ordered by position, inactive ones included. */
export function useRefList(list: RefList, options: { throwOnError?: (error: IpcError) => boolean } = {}) {
  const reader = useRefListReader();
  return useQuery<RefValue_Serialize[], IpcError>({
    queryKey: refValueKeys.list(list),
    queryFn: () => unwrap(reader(list)),
    ...options,
  });
}
