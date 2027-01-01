import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { commands, type DuplicateCandidate, type DuplicateDraft_Deserialize, type IpcError, unwrap } from "@/lib/ipc";

/** What is being typed, as `contact_find_duplicates` takes it. */
export type DuplicateCheckDraft = DuplicateDraft_Deserialize;

export interface DuplicateCheck {
  /** Those of the draft, or of the previous one until the new answer. */
  candidates: DuplicateCandidate[];
  /** True once a call has run for `CHECKING_DELAY_MS`; the debounce before it does not count. */
  checking: boolean;
}

export const DEBOUNCE_MS = 300;
export const CHECKING_DELAY_MS = 200;

const NONE: DuplicateCandidate[] = [];

const digits = (value: string): string => value.replace(/\s/g, "");

/** Whether the draft has enough to be compared with a stored record (spec decision 15). */
export function canMatch(draft: DuplicateCheckDraft): boolean {
  if (
    draft.kind === "company" &&
    (/^\d{9}$/.test(digits(draft.siren ?? "")) || /^\d{14}$/.test(digits(draft.siret ?? "")))
  )
    return true;
  const name = draft.kind === "person" ? draft.last_name : draft.name;
  if (name.trim() === "") return false;
  return (
    (draft.emails ?? []).some((email) => email.includes("@")) ||
    (draft.phones ?? []).some((phone) => phone.replace(/\D/g, "").length >= 6)
  );
}

/** True once `pending` has lasted `delay` ms without a break. */
function useLasting(pending: boolean, delay: number): boolean {
  const [lasting, setLasting] = useState(false);
  useEffect(() => {
    if (!pending) return;
    const timer = setTimeout(() => setLasting(true), delay);
    return () => {
      clearTimeout(timer);
      setLasting(false);
    };
  }, [pending, delay]);
  return pending && lasting;
}

/**
 * Looks for records that may be the one being typed, `DEBOUNCE_MS` after the last change. A failure gives nothing:
 * the warning is advice, so it is neither retried nor reported.
 *
 * While `paused`, no check starts and the candidates stay as they are, whatever is answered or invalidated: a record
 * being created must not show up as its own duplicate.
 *
 * `null` while nothing is being typed: no check, no candidates, even `paused`.
 */
export function useDuplicateCheck(draft: DuplicateCheckDraft | null, { paused = false } = {}): DuplicateCheck {
  const typed = draft !== null && canMatch(draft) ? JSON.stringify(draft) : null;
  const [settled, setSettled] = useState<string | null>(null);
  // Forgotten during the render, so a draft that can match again never brings the old answer back.
  if (typed === null && settled !== null) setSettled(null);

  useEffect(() => {
    if (typed === null) return;
    const timer = setTimeout(() => setSettled(typed), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const last = settled !== null ? (JSON.parse(settled) as DuplicateCheckDraft) : null;
  // A form that switches kind asks and keeps nothing of the other one.
  const asked = last?.kind === draft?.kind ? last : null;
  // One cache entry per draft: an answer to an older one lands in its own entry, which nothing reads.
  const query = useQuery<DuplicateCandidate[], IpcError>({
    queryKey: [draft?.kind ?? "person", "duplicates", asked],
    queryFn: () => unwrap(commands.contactFindDuplicates(asked as DuplicateCheckDraft)),
    enabled: asked !== null && !paused,
    gcTime: 0,
    retry: false,
  });

  const [previous, setPrevious] = useState(NONE);
  const answered = asked === null || query.isError ? NONE : (query.data ?? previous);
  const candidates = paused && draft !== null ? previous : answered;
  if (candidates !== previous) setPrevious(candidates);

  const checking = useLasting(query.isFetching && !paused, CHECKING_DELAY_MS);
  return { candidates, checking };
}
