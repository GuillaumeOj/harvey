import { CircleAlert, LoaderCircle } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { useModalOpen } from "@/app/shortcuts";
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { formatAppError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { DESTRUCTIVE_BUTTON, PRIMARY_BUTTON, SECONDARY_BUTTON, WRAPPING_BUTTON } from "./buttons";
import { FormBanner } from "./FormBanner";

/** Trimmed, spaces collapsed, accents and case ignored: « societe  durand » confirms « Société Durand » (kit-ux.md §4.3). */
export function normalizeConfirmText(text: string): string {
  return text.normalize("NFD").replace(/\p{M}/gu, "").replace(/\s+/g, " ").trim().toLocaleLowerCase("fr");
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  /** What is lost and that it cannot be undone. */
  consequences: ReactNode;
  /**
   * A choice between the text and the buttons; `busy` while `onConfirm` is pending, when it must not change. A refusal
   * then shows as a banner under it.
   */
  extra?: (busy: boolean) => ReactNode;
  /** Default « Annuler ». */
  cancelLabel?: string;
  /** `neutral` for a confirmation that destroys nothing (« Abandonner la saisie ? »). Default `destructive`. */
  tone?: "destructive" | "neutral";
  /**
   * A third, safer way out, shown as the primary button. The buttons are then stacked at full width: this one,
   * « Annuler », and the confirmation, which is not encouraged (secondary, whatever `tone`). It closes the dialog.
   */
  alternative?: { label: string; onSelect: () => void };
  /** Moves focus when the dialog closes (there is no Radix trigger to return to). */
  onReturnFocus?: () => void;
  /** Without it and `onConfirm` there is nothing to confirm (a refusal): the dialog only closes. */
  confirmLabel?: string;
  /** The confirmation is not possible for now: its button is disabled, the dialog stays. */
  confirmDisabled?: boolean;
  /** The typed-confirmation variant: the button stays disabled until this text is typed. */
  confirmText?: string;
  /** Busy while pending; a rejection keeps the dialog open with the error under the consequences. */
  onConfirm?: () => void | Promise<void>;
}

/** The confirmation of a destructive action (`role="alertdialog"`, kit-ux.md §4). Initial focus is « Annuler ». */
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  consequences,
  extra,
  confirmLabel,
  confirmDisabled = false,
  confirmText,
  cancelLabel,
  tone = "destructive",
  alternative,
  onReturnFocus,
  onConfirm,
}: ConfirmDialogProps) {
  useModalOpen(open, { confirmation: true });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState("");
  const typedId = useId();
  const cancelRef = useRef<HTMLButtonElement>(null);
  const fieldRef = useRef<HTMLInputElement>(null);
  const typedRequired = confirmText !== undefined;
  const matched = !typedRequired || normalizeConfirmText(typed) === normalizeConfirmText(confirmText);

  // Cleared on each opening.
  useEffect(() => {
    if (open) {
      setTyped("");
      setError(null);
    }
  }, [open]);

  const confirm = async () => {
    if (busy || !matched || confirmDisabled || !onConfirm) return;
    setBusy(true);
    setError(null);
    try {
      await onConfirm();
      onOpenChange(false);
    } catch (reason) {
      setError(formatAppError(reason));
      cancelRef.current?.focus();
    } finally {
      setBusy(false);
    }
  };

  // While the text overflows it is a tab stop, so that the arrow keys can scroll it.
  const [textNode, setTextNode] = useState<HTMLDivElement | null>(null);
  const [overflows, setOverflows] = useState(false);
  useEffect(() => {
    if (!textNode) return;
    const measure = () => setOverflows(textNode.scrollHeight > textNode.clientHeight);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(textNode);
    return () => observer.disconnect();
  }, [textNode]);

  // The error is the last line of the part that scrolls: without this it can appear out of view.
  const showError = useCallback((node: HTMLElement | null) => node?.scrollIntoView({ block: "nearest" }), []);

  const stacked = alternative !== undefined;
  const buttonLayout = stacked ? cn(WRAPPING_BUTTON, "w-full") : undefined;

  const close = (next: boolean) => {
    if (!next && busy) return;
    onOpenChange(next);
  };

  return (
    <AlertDialog open={open} onOpenChange={close}>
      <AlertDialogContent
        aria-busy={busy || undefined}
        onOverlayClick={() => close(false)}
        onEscapeKeyDown={(event) => busy && event.preventDefault()}
        onCloseAutoFocus={(event) => {
          if (!onReturnFocus) return;
          event.preventDefault();
          onReturnFocus();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (typedRequired ? fieldRef : cancelRef).current?.focus();
        }}
      >
        <div
          ref={setTextNode}
          data-slot="confirm-dialog-text"
          tabIndex={overflows ? 0 : undefined}
          // The bottom line says the text goes on: under a large text size only the title may show.
          className={cn(
            "flex min-h-0 flex-col gap-4 overflow-y-auto focus-visible:rounded-(--rayon-petit)",
            overflows && "border-b border-border",
            FOCUS_RING,
          )}
        >
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {/* One polite region: « En cours… » once while onConfirm is pending (the spinner alone is silent), else, in the
            typed variant, that the button is now available. */}
          <span role="status" className="sr-only">
            {busy
              ? t("confirm.busy")
              : typedRequired && matched
                ? t("confirm.typed.ready", { label: confirmLabel ?? "" })
                : ""}
          </span>
          <AlertDialogDescription asChild>
            <div className="flex flex-col gap-4">
              {consequences}
              {error && !extra && (
                <p ref={showError} role="alert" className="flex items-start gap-2 corps text-destructive">
                  <CircleAlert className="mt-0.5 size-[1rem] shrink-0" aria-hidden="true" />
                  {error}
                </p>
              )}
            </div>
          </AlertDialogDescription>
          {extra?.(busy)}
          {error && extra && (
            <div ref={showError}>
              <FormBanner message={error} />
            </div>
          )}
        </div>
        {typedRequired && (
          <div className="flex flex-col gap-1">
            <Label htmlFor={typedId}>{t("confirm.typed.label", { text: confirmText })}</Label>
            <Input
              id={typedId}
              ref={fieldRef}
              value={typed}
              autoComplete="off"
              spellCheck={false}
              readOnly={busy}
              onChange={(event) => setTyped(event.target.value)}
              onKeyDown={(event) => {
                if (event.key !== "Enter") return;
                event.preventDefault();
                void confirm();
              }}
            />
          </div>
        )}
        <div className={cn("flex shrink-0 gap-2", stacked ? "flex-col" : "justify-end")}>
          {alternative && (
            <Button
              className={cn(PRIMARY_BUTTON, buttonLayout)}
              onClick={() => {
                onOpenChange(false);
                alternative.onSelect();
              }}
            >
              {alternative.label}
            </Button>
          )}
          <AlertDialogCancel asChild>
            <Button
              ref={cancelRef}
              variant="outline"
              className={cn(SECONDARY_BUTTON, buttonLayout)}
              aria-disabled={busy || undefined}
              onClick={(event) => busy && event.preventDefault()}
            >
              {cancelLabel ?? t("confirm.cancel")}
            </Button>
          </AlertDialogCancel>
          {confirmLabel !== undefined && onConfirm && (
            <Button
              variant={stacked ? "outline" : "default"}
              className={cn(
                stacked ? SECONDARY_BUTTON : tone === "neutral" ? PRIMARY_BUTTON : DESTRUCTIVE_BUTTON,
                buttonLayout,
              )}
              disabled={!matched || confirmDisabled}
              aria-busy={busy || undefined}
              aria-disabled={busy || undefined}
              onClick={() => void confirm()}
            >
              {busy && <LoaderCircle className="animate-spin" aria-hidden="true" />}
              {confirmLabel}
            </Button>
          )}
        </div>
      </AlertDialogContent>
    </AlertDialog>
  );
}
