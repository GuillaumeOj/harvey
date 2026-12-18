import {
  queryOptions,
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

/** The query key of one setting; `entity_changed` on `settings` invalidates the `["settings"]` root. */
export const settingQueryKey = <K extends SettingKey>(key: K) => ["settings", key] as const;

/** The query of one setting, shared by `useSetting` and route loaders that need it before the first paint. */
export function settingQuery<K extends SettingKey>(key: K) {
  return queryOptions<SettingValue<K>, IpcError>({
    queryKey: settingQueryKey(key),
    queryFn: async () => {
      const values = await unwrap(commands.settingsGet([key]));
      return values[key] as SettingValue<K>;
    },
  });
}

/** Reads one setting (stored value, or its default). Refreshed by `entity_changed` on `settings` (#36). */
export function useSetting<K extends SettingKey>(key: K): UseQueryResult<SettingValue<K>, IpcError> {
  return useQuery(settingQuery(key));
}

/**
 * Writes one setting. The new value shows at once (optimistic), so a second write right after reads it. A failed
 * write puts the previous value back and refetches; a successful one needs no refetch (the backend's
 * `entity_changed` still refreshes other views).
 */
export function useUpdateSetting(): UseMutationResult<null, IpcError, SettingUpdate, { previous: unknown }> {
  const client = useQueryClient();
  return useMutation<null, IpcError, SettingUpdate, { previous: unknown }>({
    mutationFn: ({ key, value }) => unwrap(commands.settingsUpdate(key, value)),
    onMutate: async ({ key, value }) => {
      await client.cancelQueries({ queryKey: settingQueryKey(key) });
      const previous = client.getQueryData(settingQueryKey(key));
      client.setQueryData(settingQueryKey(key), value);
      return { previous };
    },
    onError: (_error, { key }, context) => {
      client.setQueryData(settingQueryKey(key), context?.previous);
      void client.invalidateQueries({ queryKey: settingQueryKey(key) });
    },
  });
}
