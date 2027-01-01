import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback, useEffect, useRef, useState } from "react";
import type { NumberingPreviewInput_Serialize as NumberingPreviewInput } from "@/lib/ipc";
import { useReportMaintenanceRead } from "../loading";
import type { PreviewOutcome } from "./model";
import { previewQuery } from "./query";

/** The preview is asked for this long after the last change (spec decision 9). */
const PREVIEW_DEBOUNCE_MS = 200;

type Input = NumberingPreviewInput | null;

const sameInput = (a: Input, b: Input) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The preview of the values on screen; none is asked for `null`. `outcome` is the last answer or failure, kept until
 * the next one, so that the screen does not flicker; `settled` tells that it is about `input`. Each answer is cached
 * under its own values: a late one never takes the place of a newer one. In maintenance the last outcome stays, and
 * the banner speaks.
 */
export function usePreview(input: Input) {
  const [asked, setAsked] = useState(input);
  const same = sameInput(asked, input);
  useEffect(() => {
    if (same) return;
    const timer = setTimeout(() => setAsked(input), PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [same, input]);

  const client = useQueryClient();
  const latest = useRef(input);
  latest.current = input;
  const check = useCallback(() => {
    setAsked(latest.current);
    return client.fetchQuery(previewQuery(latest.current));
  }, [client]);

  const query = useQuery(previewQuery(asked));
  useReportMaintenanceRead(query.error);
  const last = useRef<PreviewOutcome | null>(null);
  if (!asked) last.current = null;
  else if (query.isSuccess) last.current = { kind: "answered", input: asked, preview: query.data };
  else if (query.isError && query.error.error.kind !== "maintenance") last.current = { kind: "failed" };
  return {
    outcome: last.current,
    // Refused in maintenance: the outcome is still the one of older values.
    settled: same && !query.isPending && query.error?.error.kind !== "maintenance",
    /** Asks now about the values of the latest render, without the end of the debounce; resolves to the answer. */
    check,
    retry: query.refetch,
  };
}
