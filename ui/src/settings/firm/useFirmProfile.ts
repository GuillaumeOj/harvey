import { type Query, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";
import type {
  FirmProfile_Serialize as FirmProfile,
  FirmProfilePatch_Deserialize as FirmProfilePatch,
} from "@/bindings";
import { commands, IpcError, unwrap } from "@/lib/ipc";

/** `entity_changed { entity: "firm_profile" }` invalidates this root (lib/query/entityEvents.ts). */
export const firmProfileQueryKey = ["firm_profile"] as const;

/** Reads the firm profile. */
export function useFirmProfile(
  options: { throwOnError?: (error: IpcError, query: Query<FirmProfile, IpcError>) => boolean } = {},
) {
  return useQuery<FirmProfile, IpcError>({
    queryKey: firmProfileQueryKey,
    queryFn: () => unwrap(commands.firmProfileGet()),
    ...options,
  });
}

/**
 * Saves a patch of the firm profile. Saves run one at a time (one mutation scope): each sends the `updated_at` of the
 * cached profile when it starts, so the next save uses the version the previous one returned and the window never
 * conflicts with itself. The response replaces the cache. A `Conflict` (another window wrote meanwhile) refetches the
 * profile, so the next save goes against the fresh version. A refetch still in flight when a save returns (an
 * `entity_changed` of the previous save) is cancelled first: it may have read the row before this save, and would put
 * the older version back in the cache.
 */
export function useSaveFirmProfile(): (patch: FirmProfilePatch) => Promise<FirmProfile> {
  const client = useQueryClient();
  const { mutateAsync } = useMutation<FirmProfile, IpcError, FirmProfilePatch>({
    scope: { id: "firm_profile" },
    mutationFn: async (patch) => {
      const current = client.getQueryData<FirmProfile>(firmProfileQueryKey);
      // The form only saves a profile it shows, so the cache holds it; anything else is a bug.
      if (!current) throw new IpcError({ kind: "internal" });
      return unwrap(commands.firmProfileUpdate(patch, current.updated_at));
    },
    onSuccess: async (profile) => {
      await client.cancelQueries({ queryKey: firmProfileQueryKey });
      client.setQueryData(firmProfileQueryKey, profile);
    },
    onError: (error) => {
      if (error.error.kind === "conflict") void client.invalidateQueries({ queryKey: firmProfileQueryKey });
    },
  });
  return useCallback((patch) => mutateAsync(patch), [mutateAsync]);
}
