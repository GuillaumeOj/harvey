/** What the user is told of a move, on the page and on the kanban (clients-ux.md §5). */
import { toast, toastError } from "@/components/ui-kit";
import { t } from "@/i18n";
import { IpcError } from "@/lib/ipc";
import { isNotFound } from "../../contacts/errors";
import type { MoveOutcome } from "../move";

/** `open`: the way to the record, where its page is not what the user looks at. */
export function toastConverted(open?: { name: string; run: () => void }): void {
  toast.success(
    t("clients.converted"),
    open && {
      action: {
        label: t("clients.open_record"),
        name: t("clients.open_record_of", { name: open.name }),
        run: open.run,
      },
    },
  );
}

/**
 * Throws what keeps a dialog open with what was typed: a record changed elsewhere (submitting again writes over what is
 * stored), a refused billing profile, a failure. Not a record that is gone: there is nothing left to type for.
 */
export function throwToRetry(outcome: MoveOutcome): void {
  if (outcome.kind === "changed") throw new IpcError({ kind: "conflict", key: "conflict.stale" });
  if (outcome.kind === "billing") throw outcome.error;
  if (outcome.kind === "failed" && !isNotFound(outcome.error)) throw outcome.error;
}

/** The toast of a move that was refused; the other outcomes have their own place. */
export function toastRefused(outcome: MoveOutcome): void {
  if (outcome.kind === "already_converted") toast.error(t("conflict.client.already_converted"));
  else if (outcome.kind === "failed") toastError(outcome.error);
}
