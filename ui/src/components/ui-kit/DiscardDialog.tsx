import { t } from "@/i18n";
import { ConfirmDialog, type ConfirmDialogProps } from "./ConfirmDialog";

/** « Abandonner la saisie ? »: before a changed form is dropped (kit-ux.md §2.4). */
export function DiscardDialog(
  props: Pick<ConfirmDialogProps, "open" | "onOpenChange" | "onConfirm" | "onReturnFocus">,
) {
  return (
    <ConfirmDialog
      {...props}
      tone="neutral"
      title={t("quick_create.discard.title")}
      consequences={<p>{t("quick_create.discard.text")}</p>}
      cancelLabel={t("quick_create.discard.keep")}
      confirmLabel={t("quick_create.discard.confirm")}
    />
  );
}
