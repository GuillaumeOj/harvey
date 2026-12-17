import {
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { commands, type SettingsValues } from "@/bindings";
import { type IpcError, unwrap } from "@/lib/ipc";

/** A dotted setting key, e.g. `"widget.reference_only"`. */
export type SettingKey = keyof SettingsValues;

/** The value type of setting `K`, never null. */
export type SettingValue<K extends SettingKey> = NonNullable<SettingsValues[K]>;

/** One `{ key, value }` update, typed per key: a wrong value type for a key does not compile. */
export type SettingUpdate = { [K in SettingKey]: { key: K; value: SettingValue<K> } }[SettingKey];

/** Reads one setting (stored value, or its default). Refreshed by `entity_changed` on `settings` (#36). */
export function useSetting<K extends SettingKey>(key: K): UseQueryResult<SettingValue<K>, IpcError> {
  return useQuery<SettingValue<K>, IpcError>({
    queryKey: ["settings", key],
    queryFn: async () => {
      const values = await unwrap(commands.settingsGet([key]));
      return values[key] as SettingValue<K>;
    },
  });
}

/** Writes one setting, then invalidates its query. */
export function useUpdateSetting(): UseMutationResult<null, IpcError, SettingUpdate> {
  const client = useQueryClient();
  return useMutation<null, IpcError, SettingUpdate>({
    mutationFn: ({ key, value }) => unwrap(commands.settingsUpdate(key, value)),
    onSuccess: (_data, { key }) => client.invalidateQueries({ queryKey: ["settings", key] }),
  });
}
