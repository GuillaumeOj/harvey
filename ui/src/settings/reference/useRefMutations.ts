import { useQueryClient } from "@tanstack/react-query";
import { useMemo } from "react";
import { appErrorOf } from "@/lib/errors";
import {
  commands,
  type RefColor,
  type RefList,
  type RefSemantic,
  type RefValue_Serialize as RefValue,
  unwrap,
} from "@/lib/ipc";
import { refValueKeys } from "@/lib/reference/useRefList";

export interface RefCreateInput {
  label: string;
  color: RefColor;
  semantic: RefSemantic | null;
  code: string | null;
}

type RefPatchInput = { label: string } | { color: RefColor } | { code: string } | { is_default: true };

interface RefMutations {
  create(input: RefCreateInput): Promise<RefValue>;
  update(id: string, patch: RefPatchInput): Promise<RefValue>;
  reorder(ids: string[]): Promise<RefValue[]>;
  setActive(id: string, active: boolean): Promise<RefValue>;
  remove(id: string): Promise<void>;
}

/** A failure that means the list changed elsewhere: the cache is refetched (api-contract.md › Errors). */
const changedElsewhere = (err: unknown): boolean => {
  const error = appErrorOf(err);
  return error?.kind === "not_found" || (error?.kind === "validation" && error.key === "ref.reorder_mismatch");
};

/**
 * One function per user action of a list (api-contract.md › What the UI sends). Each sends one command and puts the
 * returned value in the `["ref_value", list]` cache; `entity_changed` then refetches. Make default and reorder are
 * optimistic and roll back on failure. A rejection carries the command's `IpcError` for the caller to place.
 */
export function useRefMutations(list: RefList): RefMutations {
  const client = useQueryClient();

  return useMemo(() => {
    const key = refValueKeys.list(list);
    const read = () => client.getQueryData<RefValue[]>(key);
    const write = (next: RefValue[] | undefined) => client.setQueryData<RefValue[]>(key, next);
    const replace = (value: RefValue) =>
      client.setQueryData<RefValue[]>(key, (values) =>
        values?.some((v) => v.id === value.id)
          ? values.map((v) => (v.id === value.id ? value : v))
          : [...(values ?? []), value],
      );

    /**
     * Runs `call`; on failure puts `previous` back (when given) and refetches if the list changed elsewhere. A rollback
     * also refetches: the snapshot predates any other write of the list that succeeded meanwhile.
     */
    const guarded = async <T>(call: () => Promise<T>, previous?: RefValue[]): Promise<T> => {
      try {
        return await call();
      } catch (err) {
        if (previous) write(previous);
        if (previous || changedElsewhere(err)) void client.invalidateQueries({ queryKey: key });
        throw err;
      }
    };

    return {
      create: (input) =>
        guarded(async () => {
          const created = await unwrap(
            commands.refCreate({
              list,
              label: input.label,
              color: input.color,
              semantic: input.semantic,
              code: input.code,
            }),
          );
          replace(created);
          return created;
        }),

      update: async (id, patch) => {
        let previous: RefValue[] | undefined;
        if ("is_default" in patch) {
          // Optimistic: one ★ moves at once; the previous default is cleared here because the answer only carries the
          // new one (api-contract.md › What the UI sends).
          await client.cancelQueries({ queryKey: key });
          previous = read();
          write(previous?.map((v) => ({ ...v, is_default: v.id === id })));
        }
        return guarded(async () => {
          const updated = await unwrap(commands.refUpdate(id, patch));
          if (updated.is_default)
            client.setQueryData<RefValue[]>(key, (values) =>
              values?.map((v) => (v.id === id ? updated : v.is_default ? { ...v, is_default: false } : v)),
            );
          else replace(updated);
          return updated;
        }, previous);
      },

      reorder: async (ids) => {
        await client.cancelQueries({ queryKey: key });
        const previous = read();
        if (previous) {
          const byId = new Map(previous.map((v) => [v.id, v]));
          write(
            ids.flatMap((id, position) => {
              const value = byId.get(id);
              return value ? [{ ...value, position }] : [];
            }),
          );
        }
        return guarded(async () => {
          const values = await unwrap(commands.refReorder(list, ids));
          write(values);
          return values;
        }, previous);
      },

      setActive: (id, active) =>
        guarded(async () => {
          const updated = await unwrap(commands.refDeactivate(id, active));
          replace(updated);
          return updated;
        }),

      remove: (id) =>
        guarded(async () => {
          await unwrap(commands.refDelete(id));
          client.setQueryData<RefValue[]>(key, (values) => values?.filter((v) => v.id !== id));
        }),
    };
  }, [client, list]);
}
