import { skipToken, useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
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

  const options = previewQuery(asked);
  const query = useQuery(asked ? options : { ...options, queryFn: skipToken });
  useReportMaintenanceRead(query.error);
  const last = useRef<PreviewOutcome | null>(null);
  if (!asked) last.current = null;
  else if (query.isSuccess) last.current = { kind: "answered", input: asked, preview: query.data };
  else if (query.isError && query.error.error.kind !== "maintenance") last.current = { kind: "failed" };
  return {
    outcome: last.current,
    // Refused in maintenance: the outcome is still the one of older values.
    settled: same && !query.isPending && query.error?.error.kind !== "maintenance",
    /** Asks now, without waiting for the end of the debounce. */
    flush: () => setAsked(input),
    retry: query.refetch,
  };
}
