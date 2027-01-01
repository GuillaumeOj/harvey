import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState } from "react";
import { useAnnounce } from "@/components/ui-kit/announce";
import { useSavedFeedback } from "@/components/ui-kit/SavedFeedback";
import { t } from "@/i18n";
import { appErrorOf } from "@/lib/errors";
import type { NumberingPreviewInput_Serialize as NumberingPreviewInput } from "@/lib/ipc";
import { useMaintenanceContext } from "../context";
import { issueMessage } from "./model";
import { refreshNumbering, useSetNext } from "./query";
import type { NumberingFormState } from "./useNumberingForm";
import { usePreview } from "./usePreview";
import { ANNOUNCE_AFTER_MS } from "./usePreviewAnnouncement";

/** What is under the field. */
export type NextResult =
  | { kind: "reference"; reference: string }
  | { kind: "errors"; messages: string[] }
  /** `retry`: only for a typed number. The preview above has its own « Réessayer ». */
  | { kind: "failed"; retry: (() => void) | null }
  /** Why the counter cannot be moved now. */
  | { kind: "reason"; message: string };

/** What the confirmation says: the values of when it was asked for. */
export interface NextRequest {
  value: number;
  reference: string;
  /** The practice area of the counter, with a per-area scope. */
  area: string | null;
  /** The saved scheme and the area it was asked for. */
  input: NumberingPreviewInput;
}

/** The whole number typed: `null` for an empty field, `NaN` for anything else. */
function parseNumber(text: string): number | null {
  const compact = text.replace(/\s/g, "");
  if (compact === "") return null;
  return /^-?\d+$/.test(compact) ? Number(compact) : Number.NaN;
}

function spoken(result: NextResult | null): string | null {
  switch (result?.kind) {
    case "reference":
      return t("settings.numbering.next.result", { reference: result.reference });
    case "errors":
      return result.messages.join(" ");
    case "failed":
      return t("settings.numbering.preview.failed");
    default:
      return null;
  }
}

/** « Prochain numéro »: moves the counter of the saved scheme up (numbering-ux.md §5). */
export function useNextNumber(form: NumberingFormState) {
  const client = useQueryClient();
  const announce = useAnnounce();
  const maintenance = useMaintenanceContext();
  const setNext = useSetNext();
  const { saved, showSaved, clearSaved } = useSavedFeedback();
  /** What was typed; `null` while the field follows the counter. */
  const [draft, setDraft] = useState<string | null>(null);
  const [request, setRequest] = useState<NextRequest | null>(null);
  const [confirming, setConfirming] = useState(false);

  // The counter of the saved scheme: an answer about unsaved values says nothing of it. With a per-area scope it is one
  // area's: another area's is not known before its own answer.
  const counterArea = form.scheme.scope === "practice_area" ? form.input.practice_area_id : null;
  const counter = useRef<{ area: string | null; value: number | null }>({ area: counterArea, value: form.nextValue });
  if (!form.dirty && form.settled && form.answer) {
    counter.current = { area: counterArea, value: form.answer.next_value };
  }
  const current = counterArea === null || counter.current.area === counterArea ? counter.current.value : null;

  const noArea = !form.dirty && form.settled && form.view?.kind === "area";
  const reason = form.dirty
    ? t("settings.numbering.next.unsaved")
    : noArea
      ? t(`settings.numbering.next.${form.area ? "no_code" : "no_area"}`)
      : null;
  const disabled = reason !== null || form.disabled;

  const typed = draft === null ? null : parseNumber(draft);
  const moved = typed !== null && !Number.isNaN(typed) && typed !== current ? typed : null;
  const asked = disabled ? null : moved;
  const input = useMemo(() => (asked === null ? null : { ...form.input, start_at: asked }), [form.input, asked]);
  const check = usePreview(input);
  const answer = check.outcome?.kind === "answered" ? check.outcome.preview : null;

  const resultOf = (): NextResult | null => {
    if (reason !== null) return { kind: "reason", message: reason };
    if (draft !== null && typed === null) return null;
    if (Number.isNaN(typed)) return { kind: "errors", messages: [t("settings.numbering.next.not_integer")] };
    if (moved !== null && check.outcome) {
      if (!answer) return { kind: "failed", retry: () => void check.retry() };
      if (answer.reference !== null) return { kind: "reference", reference: answer.reference };
      const next = answer.next_value ?? current ?? "";
      return { kind: "errors", messages: answer.errors.map((issue) => issueMessage(issue, { next })) };
    }
    // The current number, or a typed one before its first answer.
    if (form.view?.kind === "failed") return moved === null ? { kind: "failed", retry: null } : null;
    return form.view?.kind === "reference" ? { kind: "reference", reference: form.view.reference } : null;
  };
  const result = resultOf();
  const reference = check.settled ? (answer?.reference ?? null) : null;
  const canApply = asked !== null && reference !== null;

  // An error is said once while it stays, a reference each time it settles.
  const message = Number.isNaN(typed) || (asked !== null && check.settled) ? spoken(result) : null;
  const isError = result?.kind !== "reference";
  const toldError = useRef<string | null>(null);
  const showsError = result?.kind === "errors" || result?.kind === "failed";
  useEffect(() => {
    if (!showsError) toldError.current = null;
  }, [showsError]);
  useEffect(() => {
    if (message === null || (isError && toldError.current === message)) return;
    const timer = setTimeout(() => {
      toldError.current = isError ? message : null;
      announce(message);
    }, ANNOUNCE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [message, isError, announce]);

  const perArea = form.scheme.scope === "practice_area";
  const area = perArea ? (form.area?.label ?? null) : null;

  return {
    text: noArea ? "" : (draft ?? String(current ?? "")),
    result,
    disabled,
    canApply,
    saved,
    /** The area whose counter it is, with a per-area scope. */
    area,
    type: (text: string) => {
      clearSaved();
      setDraft(text);
    },
    /** An empty field takes the current number back. */
    leave: () => {
      if (typed === null) setDraft(null);
    },
    request,
    confirming,
    ask: () => {
      if (asked === null || reference === null) return;
      setRequest({
        value: asked,
        reference,
        area,
        input: form.input,
      });
      setConfirming(true);
    },
    close: () => setConfirming(false),
    /**
     * Moves the counter. It rejects with what the dialog shows; a counter that moved meanwhile shows at the field. So
     * does a number that no longer gives the confirmed reference (the scheme, the area or the year changed under the
     * question): it is not applied, as the counter could not go back.
     */
    apply: async () => {
      if (!request || request.input !== form.input || request.reference !== reference) return;
      const { value } = request;
      try {
        await setNext.mutateAsync({
          input: {
            target: form.target,
            value,
            practice_area_id: perArea ? form.input.practice_area_id : null,
          },
          preview: form.input,
          reference,
        });
      } catch (error) {
        const refusal = appErrorOf(error);
        if (refusal?.kind === "maintenance") maintenance.markActive();
        if (refusal?.kind !== "validation" || refusal.key !== "numbering.next_below_current") throw error;
        void refreshNumbering(client);
        return;
      }
      setDraft(null);
      showSaved();
      announce(t("settings.numbering.next.applied", { value, reference }));
    },
  };
}

export type NextNumberState = ReturnType<typeof useNextNumber>;
