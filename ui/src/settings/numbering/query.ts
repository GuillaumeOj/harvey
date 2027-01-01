import {
  type QueryClient,
  queryOptions,
  skipToken,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { useState } from "react";
import { todayLocalDate } from "@/lib/format";
import {
  commands,
  type IpcError,
  type NumberingPreview_Serialize as NumberingPreview,
  type NumberingPreviewInput_Serialize as NumberingPreviewInput,
  type NumberingSetNext_Serialize as NumberingSetNext,
  type NumberingState_Serialize as NumberingState,
  type NumberingTarget,
  type NumberingUpdate,
  unwrap,
} from "@/lib/ipc";
import { useDayRefresh } from "@/lib/query/dayRefresh";
import { deriveFrom } from "@/lib/query/entityEvents";
import { throwFirstRead } from "../loading";

const ROOT = "numbering";
const stateKey = (target: NumberingTarget) => [ROOT, "state", target] as const;

// The state and the previews follow the scheme and the counters, the codes of the areas, and the matters, which move
// a counter without an event of its own.
deriveFrom(ROOT, ["numbering_scheme", "numbering_counter", "ref_value", "matter"]);

export function useNumberingState(target: NumberingTarget) {
  return useQuery<NumberingState, IpcError>({
    queryKey: stateKey(target),
    queryFn: () => unwrap(commands.numberingGet(target)),
    throwOnError: throwFirstRead,
  });
}

/** One preview; `null` names none, for a query that does not run. No retry: the screen says that it failed. */
export const previewQuery = (input: NumberingPreviewInput | null) =>
  queryOptions<NumberingPreview, IpcError>({
    queryKey: [ROOT, "preview", input],
    queryFn: input ? () => unwrap(commands.numberingPreview(input)) : skipToken,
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

/** Reads the state and the previews again. */
export const refreshNumbering = (client: QueryClient) => client.invalidateQueries({ queryKey: [ROOT] });

/**
 * Moves the counter to `input.value`, whose next reference is `reference`. `preview` is the one of the saved scheme: it
 * takes the new number at once, and the `entity_changed` reads the rest again.
 */
export function useSetNext() {
  const client = useQueryClient();
  return useMutation<null, IpcError, { input: NumberingSetNext; preview: NumberingPreviewInput; reference: string }>({
    mutationFn: ({ input }) => unwrap(commands.numberingSetNext(input)),
    onSuccess: async (_, { input, preview, reference }) => {
      const { queryKey } = previewQuery(preview);
      await client.cancelQueries({ queryKey });
      client.setQueryData(queryKey, { reference, next_value: input.value, errors: [] });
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
    void refreshNumbering(client);
  });
}
