import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { commands, type DuplicateCandidate, type DuplicateDraft_Deserialize, type IpcError, unwrap } from "@/lib/ipc";

/** What is being typed, as `contact_find_duplicates` takes it. */
export type DuplicateCheckDraft = DuplicateDraft_Deserialize;

export interface DuplicateCheck {
  /** Those of the draft, or of the previous one (then `checking` turns on) until the new answer. */
  candidates: DuplicateCandidate[];
  /** True once an answer has been awaited for `CHECKING_DELAY_MS`. */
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
 */
export function useDuplicateCheck(draft: DuplicateCheckDraft): DuplicateCheck {
  const matchable = canMatch(draft);
  const typed = matchable ? JSON.stringify(draft) : null;
  const [settled, setSettled] = useState<string | null>(null);
  // Forgotten during the render, so a draft that can match again never brings the old answer back.
  if (typed === null && settled !== null) setSettled(null);

  useEffect(() => {
    if (typed === null) return;
    const timer = setTimeout(() => setSettled(typed), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [typed]);

  const last = matchable && settled !== null ? (JSON.parse(settled) as DuplicateCheckDraft) : null;
  // A form that switches kind asks and keeps nothing of the other one.
  const asked = last?.kind === draft.kind ? last : null;
  // One cache entry per draft: an answer to an older one lands in its own entry, which nothing reads.
  const query = useQuery<DuplicateCandidate[], IpcError>({
    queryKey: [draft.kind, "duplicates", asked],
    queryFn: () => unwrap(commands.contactFindDuplicates(asked as DuplicateCheckDraft)),
    enabled: asked !== null,
    gcTime: 0,
    retry: false,
  });

  const [previous, setPrevious] = useState(NONE);
  const kept = previous[0]?.kind === draft.kind ? previous : NONE;
  const candidates = !matchable || query.isError ? NONE : (query.data ?? kept);
  if (candidates !== previous) setPrevious(candidates);

  const stale = typed !== settled && candidates.length > 0;
  const checking = useLasting(matchable && (stale || query.isFetching), CHECKING_DELAY_MS);
  return { candidates, checking };
}
