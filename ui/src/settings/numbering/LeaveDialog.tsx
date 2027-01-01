import { type RefObject, useRef, useState } from "react";
import { ConfirmDialog } from "@/components/ui-kit/ConfirmDialog";
import { t } from "@/i18n";
import { canFocus, currentFocus } from "@/lib/focus";
import { useLeaveGuard } from "../leaveGuard";
import type { NumberingFormState } from "./useNumberingForm";

type LeaveAnswer = "save" | "discard" | "cancel";

/**
 * The question before the unsaved changes are left (numbering-ux.md §6). `ask` resolves once the dialog is gone and no
 * longer holds the focus, so that the caller can place it.
 */
function useLeaveQuestion() {
  const [question, setQuestion] = useState({ open: false, canSave: false });
  const pending = useRef<((answer: LeaveAnswer) => void) | null>(null);
  /** `null` while the dialog is open and not answered. */
  const answer = useRef<LeaveAnswer | null>(null);

  const ask = (canSave: boolean) => {
    answer.current = null;
    setQuestion({ open: true, canSave });
    return new Promise<LeaveAnswer>((resolve) => {
      pending.current = resolve;
    });
  };

  return {
    ...question,
    ask,
    pick: (picked: LeaveAnswer) => {
      answer.current = picked;
    },
    close: () => {
      answer.current ??= "cancel";
      setQuestion((current) => ({ ...current, open: false }));
    },
    closed: () => {
      // Strict mode runs the cleanup of a dialog that stays.
      if (answer.current === null) return;
      pending.current?.(answer.current);
      pending.current = null;
    },
  };
}

/**
 * Asks before the unsaved changes of `form` are left, whatever the way out. `confirming`: another question of the
 * section is open, and comes first. Returns what `LeaveDialog` shows.
 */
export function useLeaveUnsaved(
  form: NumberingFormState,
  { confirming, saveButton }: { confirming: boolean; saveButton: RefObject<HTMLButtonElement | null> },
) {
  const question = useLeaveQuestion();
  const focusSave = () => {
    saveButton.current?.focus();
    saveButton.current?.scrollIntoView({ block: "nearest" });
  };
  // A save under way can still turn what is on screen into a change: one that gives back the stored values.
  useLeaveGuard({ unsaved: form.dirty || form.saving, confirming }, async (focusTab) => {
    for (;;) {
      const leave = await form.checkLeave();
      if (leave === "clean") return true;
      const from = currentFocus();
      const answer = await question.ask(leave === "can_save");
      if (answer === "discard") return true;
      if (answer === "cancel") {
        // From the list, the focus may be on the tab that was clicked.
        if (canFocus(from) && from.getAttribute("role") !== "tab") from.focus();
        else focusTab();
        return false;
      }
      focusSave();
      if (!(await form.store())) {
        focusSave();
        return false;
      }
      // What was typed during the save is a new change: it is asked about too.
    }
  });
  return question;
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
