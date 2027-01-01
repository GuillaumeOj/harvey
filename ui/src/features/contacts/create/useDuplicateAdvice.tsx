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
function DuplicatePanel(props: Pick<DuplicateWarningProps, "candidates" | "checking" | "onUse">) {
  const requestClose = useQuickCreateClose();
  const openRecord = useOpenRecord();
  return (
    <DuplicateWarning {...props} onOpen={({ kind, id }) => requestClose(() => openRecord({ entity: kind, id }))} />
  );
}

interface DuplicateAdvice<V extends FieldValues> {
  modalProps: Pick<QuickCreateModalProps<V>, "onSubmit" | "submitLabel" | "statusLine">;
  /** Goes under the fields of the contact. Mounted as long as they are: it announces the candidates. */
  panel: ReactNode;
  /** From the submission on, until it is refused. */
  creating: boolean;
}

/**
 * The duplicate check of a quick-create modal (#60). It never holds a creation back. It is paused from the submission
 * on, for good once it succeeds: the record just created matches the draft.
 *
 * `draft`: `null` while no contact is being typed. `onUse`: offers « Utiliser ce contact », which does nothing during the
 * creation, as the other ways out.
 */
export function useDuplicateAdvice<V extends FieldValues>(
  draft: DuplicateCheckDraft | null,
  submit: (values: V) => Promise<() => void>,
  { onUse }: Pick<DuplicateWarningProps, "onUse"> = {},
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
    creating: paused,
    modalProps: {
      onSubmit,
      submitLabel: found ? "contacts.duplicates.submit" : undefined,
      statusLine: checking && !found ? <DuplicateChecking /> : null,
    },
    panel: (
      <DuplicatePanel
        candidates={candidates}
        checking={checking}
        onUse={onUse && ((candidate) => !paused && onUse(candidate))}
      />
    ),
  };
}
