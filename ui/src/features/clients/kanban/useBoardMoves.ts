/** The moves of the board, by drag and by menu (spec #59 decisions 14 to 16, clients-ux.md §5): one path for both. */
import { notifyManager, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import type { RefValue_Serialize } from "@/bindings";
import { toast, toastError, useAnnounce } from "@/components/ui-kit";
import { t } from "@/i18n";
import { useMounted } from "@/lib/useMounted";
import type { Client } from "../../contacts/keys";
import { inRecordScope, reload } from "../../contacts/writes";
import { targetOf } from "../board";
import { toastConverted, toastRefused } from "../dialogs/outcome";
import { cardOfRow, type MoveOutcome, type MoveTarget, moveProspect, planMove } from "../move";
import type { ClientRow } from "../queries";
import { clientRef } from "../writes";

/** What a move waits for from the user. */
export type Question = { row: ClientRow; status: RefValue_Serialize } & (
  | { kind: "lost" }
  | { kind: "billing"; record: Client; convert: { target: MoveTarget; error: unknown } }
);

const NO_MOVES: ReadonlyMap<string, MoveTarget> = new Map();

export function useBoardMoves(options: {
  openRecord: (id: string) => void;
  /** A move starts, before the card shows where it goes. */
  onStart: (id: string) => void;
  /** The card is where it stays, or gone. */
  onEnd: (id: string) => void;
}) {
  const client = useQueryClient();
  const announce = useAnnounce();
  const latest = useRef(options);
  latest.current = options;
  const [pending, setPending] = useState(NO_MOVES);
  const locked = useRef(new Set<string>());
  /** Asked one at a time: a conversion may be refused while the reason of another card is being typed. */
  const [questions, setQuestions] = useState<readonly Question[]>([]);
  const mounted = useMounted();

  const unlock = (id: string) => {
    locked.current.delete(id);
    // The same map when there is nothing to take out: a new one draws every column again.
    setPending((moves) => (moves.has(id) ? new Map([...moves].filter(([moving]) => moving !== id)) : moves));
  };
  /** After the lists have told the page what the move changed: the card must not show in its old column meanwhile. */
  const settle = (id: string) =>
    notifyManager.schedule(() => {
      unlock(id);
      latest.current.onEnd(id);
    });

  const converted = (row: ClientRow, outcome: MoveOutcome) => {
    if (outcome.kind !== "converted") return;
    const { openRecord } = latest.current;
    toastConverted({ name: row.display_name, run: () => openRecord(row.id) });
  };

  /** `row`: the prospect as the user saw it when they picked the card up or opened its menu. */
  const move = async (row: ClientRow, status: RefValue_Serialize | null) => {
    const card = cardOfRow(row);
    const target = targetOf(status);
    if (!status || !target || locked.current.has(row.id) || planMove(card, target).kind === "none") return;
    const { id, display_name: name } = row;
    const ask = (question: Question) => setQuestions((asked) => [...asked, question]);
    locked.current.add(id);
    latest.current.onStart(id);
    setPending((moves) => new Map(moves).set(id, target));

    const outcome = await moveProspect(client, card, target);
    if (outcome.kind === "reason_required") return ask({ kind: "lost", row, status });
    if (outcome.kind === "billing") {
      // The board is no longer there to ask: what the server said is all there is to tell.
      if (!mounted.current) return void toastError(outcome.error);
      const ref = clientRef(id);
      const record = await inRecordScope(client, ref, () => reload(client, ref)).catch(toastError);
      if (!record) return settle(id);
      // Left during the read.
      if (!mounted.current) return void toastError(outcome.error);
      ask({ kind: "billing", row, status, record, convert: { target, error: outcome.error } });
      // The card goes back, under the dialog.
      return unlock(id);
    }
    if (outcome.kind === "moved") announce(t("clients.move.done", { name, status: status.label }));
    else if (outcome.kind === "changed") toast.error(t("clients.move.changed", { name }));
    else toastRefused(outcome);
    converted(row, outcome);
    settle(id);
  };

  /** The dialog has closed; it has told the user everything but a conversion and a billing profile given up. */
  const answered = (question: Question, outcome: MoveOutcome | null) => {
    setQuestions((asked) => asked.filter((other) => other !== question));
    if (question.kind === "billing" && outcome === null) announce(t("clients.move.cancelled"));
    if (outcome) converted(question.row, outcome);
    settle(question.row.id);
  };

  const cancelled = () => announce(t("clients.move.cancelled"));

  return { pending, question: questions[0] ?? null, move, answered, cancelled };
}
