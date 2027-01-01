import { useCallback, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui-kit/ConfirmDialog";
import { t } from "@/i18n";

export type LeaveAnswer = "save" | "discard" | "cancel";

/**
 * The question before the unsaved changes are left (numbering-ux.md §6). `ask` resolves once the dialog is gone and no
 * longer holds the focus, so that the caller can place it.
 */
export function useLeaveQuestion() {
  const [question, setQuestion] = useState({ open: false, canSave: false });
  const pending = useRef<((answer: LeaveAnswer) => void) | null>(null);
  const answer = useRef<LeaveAnswer>("cancel");
  const open = useRef(false);

  const ask = useCallback((canSave: boolean) => {
    answer.current = "cancel";
    open.current = true;
    setQuestion({ open: true, canSave });
    return new Promise<LeaveAnswer>((resolve) => {
      pending.current = resolve;
    });
  }, []);

  return {
    ...question,
    ask,
    pick: (picked: LeaveAnswer) => {
      answer.current = picked;
    },
    close: () => {
      open.current = false;
      setQuestion((current) => ({ ...current, open: false }));
    },
    closed: () => {
      // Strict mode runs the cleanup of a dialog that stays.
      if (open.current) return;
      pending.current?.(answer.current);
      pending.current = null;
    },
  };
}

export function LeaveDialog({
  question,
  locked,
}: {
  question: ReturnType<typeof useLeaveQuestion>;
  /** Maintenance began under the question: the format can no longer be saved. */
  locked: boolean;
}) {
  const canSave = question.canSave && !locked;
  return (
    <ConfirmDialog
      open={question.open}
      onOpenChange={(open) => !open && question.close()}
      tone="neutral"
      title={t(`settings.numbering.leave.${canSave ? "title" : "invalid_title"}`)}
      consequences={<p>{t(`settings.numbering.leave.${canSave ? "text" : "invalid_text"}`)}</p>}
      {...(canSave && {
        alternative: { label: t("settings.numbering.save"), onSelect: () => question.pick("save") },
      })}
      confirmLabel={t("settings.numbering.leave.discard")}
      onConfirm={() => question.pick("discard")}
      onReturnFocus={question.closed}
    />
  );
}
