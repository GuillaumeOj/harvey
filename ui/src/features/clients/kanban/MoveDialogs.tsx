/** What a move asks before it is done: the reason of a loss, or the billing profile of a refused conversion. */
import { BillingDialog } from "../dialogs/BillingDialog";
import { LostDialog } from "../dialogs/LostDialog";
import { cardOfRow, type MoveOutcome } from "../move";
import { useClient } from "../queries";
import type { Question } from "./useBoardMoves";

interface DialogProps<Q extends Question = Question> {
  question: Q;
  onAnswer: (question: Question, outcome: MoveOutcome | null) => void;
}

/** The board moves the focus once the card is where it stays. */
const boardFocuses = () => {};

export function MoveDialog({ question, onAnswer }: DialogProps) {
  if (question.kind === "billing") return <Billing question={question} onAnswer={onAnswer} />;
  return (
    <LostDialog
      card={cardOfRow(question.row)}
      name={question.row.display_name}
      status={question.status}
      onClose={(outcome) => onAnswer(question, outcome)}
      afterMove={boardFocuses}
    />
  );
}

function Billing({ question, onAnswer }: DialogProps<Extract<Question, { kind: "billing" }>>) {
  const stored = useClient(question.row.id).data;
  return (
    <BillingDialog
      record={stored ?? question.record}
      convert={question.convert}
      onClose={(outcome) => onAnswer(question, outcome)}
      afterConvert={boardFocuses}
    />
  );
}
