/** « Marquer comme perdu » (clients-ux.md §5.1): the reason a prospect goes to a `lost` status with. */
import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useId, useRef } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";
import { QuickCreateModal, TextareaField, useAnnounce } from "@/components/ui-kit";
import { t } from "@/i18n";
import { isNotFound } from "../../contacts/errors";
import { cardOfClient, type MoveCard, type MoveOutcome, moveProspect } from "../move";
import { conflictError } from "./errors";
import { toastRefused } from "./outcome";

/** The server's limit. */
export const LOST_REASON_MAX = 500;

const TITLE = "clients.lost.title";

const schema = z.object({
  lost_reason: z.string().trim().min(1, "validation.prospect.lost_reason_required"),
});

export interface LostDialogProps {
  /** The prospect as the user saw it when they chose the status. */
  card: MoveCard;
  name: string;
  status: { id: string; label: string };
  /** What the focus goes back to on close. */
  opener?: HTMLElement | null | undefined;
  /** It closes: with what came of the move, already told to the user, or `null` when it was cancelled. */
  onClose: (outcome: MoveOutcome | null) => void;
  /** Once closed after a move, in place of giving the focus back. */
  afterMove?: ((outcome: MoveOutcome) => void) | undefined;
}

export function LostDialog({ card, name, status, opener, onClose, afterMove }: LostDialogProps) {
  const client = useQueryClient();
  const announce = useAnnounce();
  const textId = useId();
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { lost_reason: "" } });
  /** What the move is checked against: the stored prospect once a change made elsewhere has been shown. */
  const seen = useRef(card);
  const outcome = useRef<MoveOutcome | null>(null);

  const submit = async ({ lost_reason }: { lost_reason: string }) => {
    const result = await moveProspect(
      client,
      seen.current,
      { id: status.id, semantic: "lost" },
      { reason: lost_reason },
    );
    if (result.kind === "changed") {
      seen.current = cardOfClient(result.record);
      throw conflictError();
    }
    // The typed reason is worth keeping, unless there is no prospect left to give it to.
    if (result.kind === "failed" && !isNotFound(result.error)) throw result.error;
    if (result.kind === "moved") announce(t("clients.move.done", { name, status: status.label }));
    else toastRefused(result);
    outcome.current = result;
    return afterMove && (() => afterMove(result));
  };

  return (
    <QuickCreateModal
      open
      title={TITLE}
      form={form}
      onSubmit={submit}
      onOpenChange={(open) => {
        if (open) return;
        if (outcome.current === null) announce(t("clients.move.cancelled"));
        onClose(outcome.current);
      }}
      submitVerb={{ label: TITLE, busy: "firm.saving" }}
      submitHint={false}
      describedBy={textId}
      opener={opener}
    >
      <p id={textId} className="corps wrap-anywhere text-foreground">
        {t("clients.lost.text", { name, status: status.label })}
      </p>
      <TextareaField name="lost_reason" label={t("clients.field.lost_reason")} required maxLength={LOST_REASON_MAX} />
    </QuickCreateModal>
  );
}
