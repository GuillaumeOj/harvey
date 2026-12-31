import { LoaderCircle } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { useModalOpen } from "@/app/shortcuts";
import type { RefValue_Serialize as RefValue } from "@/bindings";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { DESTRUCTIVE_BUTTON, SECONDARY_BUTTON } from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { FieldError } from "./FieldError";
import { refErrorTarget } from "./model";

export interface DeleteDialogProps {
  value: RefValue | null;
  listName: string;
  onClose: () => void;
  onDelete: (value: RefValue) => Promise<void>;
  /** « Désactiver à la place » after `conflict ref.in_use` (ux §5.10). */
  onDeactivate: (value: RefValue) => void;
  /** `not_found` or `maintenance`: the dialog closes and the notice or the banner speaks. */
  onElsewhere: (target: ReturnType<typeof refErrorTarget>) => void;
  /** Once closed: the caller places the focus (the dialog does not return it to its trigger). */
  onClosed: () => void;
}

/** « Supprimer « {libellé} » ? » (ux §5.10): `role="alertdialog"`, focus on « Annuler », busy and error states. */
export function DeleteDialog({
  value,
  listName,
  onClose,
  onDelete,
  onDeactivate,
  onElsewhere,
  onClosed,
}: DeleteDialogProps) {
  const open = value !== null;
  useModalOpen(open, { confirmation: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ message: string; inUse: boolean } | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  // The value stays shown while the dialog closes.
  const shown = useRef(value);
  if (value) shown.current = value;
  const current = shown.current;

  useEffect(() => {
    if (open) setError(null);
  }, [open]);

  const confirm = async () => {
    if (!value || busy) return;
    setBusy(true);
    setError(null);
    try {
      await onDelete(value);
      setBusy(false);
      onClose();
    } catch (err) {
      setBusy(false);
      const target = refErrorTarget(err);
      if (target.place === "notice" || target.place === "maintenance") {
        onClose();
        onElsewhere(target);
        return;
      }
      setError({ message: target.message, inUse: target.place === "row" && target.inUse });
      cancelRef.current?.focus();
    }
  };

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        if (!next && !busy) onClose();
      }}
    >
      <AlertDialogContent
        aria-busy={busy || undefined}
        className="w-[26rem]"
        onOverlayClick={() => !busy && onClose()}
        onEscapeKeyDown={(event) => busy && event.preventDefault()}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onClosed();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          cancelRef.current?.focus();
        }}
      >
        <AlertDialogTitle>{t("ref.delete.title", { label: current?.label ?? "" })}</AlertDialogTitle>
        <span role="status" className="sr-only">
          {busy ? t("confirm.busy") : ""}
        </span>
        <AlertDialogDescription asChild>
          <div className="flex flex-col gap-3">
            <p>{t("ref.delete.body", { list: listName })}</p>
            {error && <FieldError message={error.message} />}
          </div>
        </AlertDialogDescription>
        <div className="flex flex-wrap justify-end gap-2">
          {error?.inUse && current && (
            <Button
              variant="outline"
              className={SECONDARY_BUTTON}
              onClick={() => {
                onClose();
                onDeactivate(current);
              }}
            >
              {t("ref.delete.deactivate_instead")}
            </Button>
          )}
          <AlertDialogCancel asChild>
            <Button
              ref={cancelRef}
              variant="outline"
              className={SECONDARY_BUTTON}
              aria-disabled={busy || undefined}
              onClick={(event) => busy && event.preventDefault()}
            >
              {t("ref.delete.cancel")}
            </Button>
          </AlertDialogCancel>
          <Button
            className={DESTRUCTIVE_BUTTON}
            aria-busy={busy || undefined}
            aria-disabled={busy || undefined}
            onClick={() => void confirm()}
          >
            {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
            {t("ref.delete.confirm")}
          </Button>
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
