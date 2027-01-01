import { type Query, queryOptions, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { todayLocalDate } from "@/lib/format";
import {
  commands,
  type IpcError,
  type NumberingPreview_Serialize as NumberingPreview,
  type NumberingPreviewInput_Serialize as NumberingPreviewInput,
  type NumberingState_Serialize as NumberingState,
  type NumberingTarget,
  type NumberingUpdate,
  unwrap,
} from "@/lib/ipc";
import { useDayRefresh } from "@/lib/query/dayRefresh";
import { DERIVED } from "@/lib/query/entityEvents";
import { showsErrorBlock } from "../loading";

const ROOT = "numbering";
const stateKey = (target: NumberingTarget) => [ROOT, "state", target] as const;

// The state and the previews follow the scheme and the counters, the codes of the areas, and the matters, which move
// a counter without an event of its own. Idempotent: a re-evaluated module (HMR) must not list the root twice.
for (const entity of ["numbering_scheme", "numbering_counter", "ref_value", "matter"]) {
  const roots = DERIVED[entity] ?? [];
  if (!roots.includes(ROOT)) DERIVED[entity] = [...roots, ROOT];
}

/** A failed first read goes to the section's error block. A later one keeps the form, and what was typed in it. */
export const throwFirstRead = <T>(error: IpcError, query: Query<T, IpcError>): boolean =>
  query.state.data === undefined && showsErrorBlock(error);

export function useNumberingState(target: NumberingTarget) {
  return useQuery<NumberingState, IpcError>({
    queryKey: stateKey(target),
    queryFn: () => unwrap(commands.numberingGet(target)),
    throwOnError: throwFirstRead,
  });
}

/** One preview. No retry: the block says that it failed, with « Réessayer ». */
export const previewQuery = (input: NumberingPreviewInput) =>
  queryOptions<NumberingPreview, IpcError>({
    queryKey: [ROOT, "preview", input],
    queryFn: () => unwrap(commands.numberingPreview(input)),
    retry: false,
  });

/** Saves a scheme. The answer is the new state; what else changes is read again once, by the `entity_changed`. */
export function useSaveScheme() {
  const client = useQueryClient();
  return useMutation<NumberingState, IpcError, NumberingUpdate>({
    mutationFn: (input) => unwrap(commands.numberingUpdate(input)),
    onSuccess: async (state, { target }) => {
      // A read still in flight may hold the scheme from before this save.
      await client.cancelQueries({ queryKey: stateKey(target) });
      client.setQueryData(stateKey(target), state);
    },
  });
}

/** Reads the state and the previews again when the local day changes: the year, the month and the counter follow it. */
export function useNumberingDayRefresh(): void {
  const client = useQueryClient();
  // The payloads carry no day: this is the one they were last read on.
  const [day, setDay] = useState<string>(todayLocalDate);
  useDayRefresh(day, () => {
    setDay(todayLocalDate());
    void client.invalidateQueries({ queryKey: [ROOT] });
  });
}
