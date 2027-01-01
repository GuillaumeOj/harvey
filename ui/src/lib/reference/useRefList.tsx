import { type Query, type QueryKey, useQuery } from "@tanstack/react-query";
import { type IpcError, type RefList, type RefValue_Serialize, unwrap } from "@/lib/ipc";
import { useSettingsCommands } from "@/lib/settings";

/** Query keys of the reference lists. The root is the `change_log.entity` name, so `entity_changed` refetches them. */
export const refValueKeys = {
  all: ["ref_value"] as QueryKey,
  list: (list: RefList) => ["ref_value", list] as const,
} as const;

/**
 * The values of one reference list, ordered by position, inactive ones included. Read with the window's own command
 * (`SettingsCommands.refList`: `main__ref_list` in the main window, `ref_list` in the settings window).
 */
export function useRefList(
  list: RefList,
  options: { throwOnError?: (error: IpcError, query: Query<RefValue_Serialize[], IpcError>) => boolean } = {},
) {
  const { refList } = useSettingsCommands();
  return useQuery<RefValue_Serialize[], IpcError>({
    queryKey: refValueKeys.list(list),
    queryFn: () => unwrap(refList(list)),
    ...options,
  });
}
