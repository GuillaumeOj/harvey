import { type ReactNode, useState } from "react";
import type { FieldValues } from "react-hook-form";
import { type QuickCreateModalProps, useQuickCreateClose } from "@/components/ui-kit";
import {
  type DuplicateCheckDraft,
  DuplicateChecking,
  DuplicateWarning,
  type DuplicateWarningProps,
  useDuplicateCheck,
} from "../duplicates";
import { useOpenRecord } from "./useOpenRecord";

/** The panel, inside the modal: « Ouvrir la fiche » leaves it by its usual way out. */
function DuplicatePanel(props: Pick<DuplicateWarningProps, "candidates" | "checking">) {
  const requestClose = useQuickCreateClose();
  const openRecord = useOpenRecord();
  return (
    <DuplicateWarning {...props} onOpen={({ kind, id }) => requestClose(() => openRecord({ entity: kind, id }))} />
  );
}

interface DuplicateAdvice<V extends FieldValues> {
  modalProps: Pick<QuickCreateModalProps<V>, "onSubmit" | "submitLabel" | "statusLine">;
  /** The last child of the modal. */
  panel: ReactNode;
}

/**
 * The duplicate check of a quick-create modal (#60). It never holds a creation back. It is paused from the submission
 * on, for good once it succeeds: the record just created matches the draft.
 */
export function useDuplicateAdvice<V extends FieldValues>(
  draft: DuplicateCheckDraft,
  submit: (values: V) => Promise<() => void>,
): DuplicateAdvice<V> {
  const [paused, setPaused] = useState(false);
  const { candidates, checking } = useDuplicateCheck(draft, { paused });
  const found = candidates.length > 0;

  const onSubmit = async (values: V) => {
    setPaused(true);
    try {
      return await submit(values);
    } catch (error) {
      setPaused(false);
      throw error;
    }
  };

  return {
    modalProps: {
      onSubmit,
      submitLabel: found ? "contacts.duplicates.submit" : undefined,
      statusLine: checking && !found ? <DuplicateChecking /> : null,
    },
    panel: <DuplicatePanel candidates={candidates} checking={checking} />,
  };
}
