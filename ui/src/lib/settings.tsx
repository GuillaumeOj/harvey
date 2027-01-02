import {
  queryOptions,
  type UseMutationResult,
  type UseQueryResult,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { createContext, type ReactNode, useContext } from "react";
import {
  type AppError,
  commands,
  type JsonValue,
  type RefList,
  type RefValue_Serialize,
  type SettingsValues,
} from "@/bindings";
import { type IpcError, unwrap } from "@/lib/ipc";

type Result<T> = { status: "ok"; data: T } | { status: "error"; error: AppError };

/**
 * The commands a window reads and writes settings (and reads reference lists) with. Each window is granted its own
 * (#43 spec decision 8, #44 spec decision 2): `main` the `main__…` wrappers, the settings window the base commands.
 * Query keys are the same in both windows.
 */
export interface SettingsCommands {
  get(keys: string[] | null): Promise<Result<SettingsValues>>;
  update(key: string, value: JsonValue): Promise<Result<null>>;
  refList(list: RefList): Promise<Result<RefValue_Serialize[]>>;
}

export const MAIN_SETTINGS_COMMANDS: SettingsCommands = {
  get: (keys) => commands.mainSettingsGet(keys),
  update: (key, value) => commands.mainSettingsUpdate(key, value),
  refList: (list) => commands.mainRefList(list),
};

export const SETTINGS_WINDOW_COMMANDS: SettingsCommands = {
  get: (keys) => commands.settingsGet(keys),
  update: (key, value) => commands.settingsUpdate(key, value),
  refList: (list) => commands.refList(list),
};

const SettingsCommandsContext = createContext<SettingsCommands | null>(null);

/** Gives `useSetting`, `useUpdateSetting` and `useRefList` their window's commands. Every entry mounts it once. */
export function SettingsCommandsProvider({
  commands: value,
  children,
}: {
  commands: SettingsCommands;
  children: ReactNode;
}) {
  return <SettingsCommandsContext value={value}>{children}</SettingsCommandsContext>;
}

/** The settings commands of the current window (from `SettingsCommandsProvider`). */
export function useSettingsCommands(): SettingsCommands {
  const value = useContext(SettingsCommandsContext);
  if (!value) throw new Error("SettingsCommandsProvider manquant");
  return value;
}

/** A dotted setting key, e.g. `"display.reference_only"`. */
export type SettingKey = keyof SettingsValues;

/** The value type of setting `K`, never null. */
export type SettingValue<K extends SettingKey> = NonNullable<SettingsValues[K]>;

/** One `{ key, value }` update, typed per key: a wrong value type for a key does not compile. */
export type SettingUpdate = { [K in SettingKey]: { key: K; value: SettingValue<K> } }[SettingKey];

/** The query key of one setting; `entity_changed` on `settings` invalidates the `["settings"]` root. */
export const settingQueryKey = <K extends SettingKey>(key: K) => ["settings", key] as const;

/** The query of one setting, shared by `useSetting` and route loaders that need it before the first paint. */
export function settingQuery<K extends SettingKey>(key: K, source: SettingsCommands) {
  return queryOptions<SettingValue<K>, IpcError>({
    queryKey: settingQueryKey(key),
    queryFn: async () => {
      const values = await unwrap(source.get([key]));
      return values[key] as SettingValue<K>;
    },
  });
}

/** Reads one setting (stored value, or its default). Refreshed by `entity_changed` on `settings` (#36). */
export function useSetting<K extends SettingKey>(
  key: K,
  options: { enabled?: boolean; throwOnError?: (error: IpcError) => boolean } = {},
): UseQueryResult<SettingValue<K>, IpcError> {
  return useQuery({ ...settingQuery(key, useSettingsCommands()), ...options });
}

/**
 * Writes one setting. The new value shows at once (optimistic), so a second write right after reads it. A failed
 * write puts the previous value back and refetches; a successful one needs no refetch (the backend's
 * `entity_changed` still refreshes other views).
 */
export function useUpdateSetting(): UseMutationResult<null, IpcError, SettingUpdate, { previous: unknown }> {
  const client = useQueryClient();
  const source = useSettingsCommands();
  return useMutation<null, IpcError, SettingUpdate, { previous: unknown }>({
    mutationFn: ({ key, value }) => unwrap(source.update(key, value)),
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
