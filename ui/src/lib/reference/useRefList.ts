import { useQuery } from "@tanstack/react-query";
import { commands, type RefList, unwrap } from "@/lib/ipc";

/** Query keys of the reference lists. The root is the `change_log.entity` name, so `entity_changed` refetches them. */
export const refValueKeys = {
  all: ["ref_value"],
  list: (list: RefList) => ["ref_value", list] as const,
} as const;

/** The values of one reference list, ordered by position. */
export function useRefList(list: RefList) {
  return useQuery({
    queryKey: refValueKeys.list(list),
    queryFn: () => unwrap(commands.refList(list)),
  });
}
