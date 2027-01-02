import * as DialogPrimitive from "@radix-ui/react-dialog";
import { LoaderCircle, XIcon } from "lucide-react";
import {
  createContext,
  type FocusEvent,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type FieldValues, type Path, type UseFormReturn, useFormState } from "react-hook-form";
import { Keycap } from "@/app/shell/Keycap";
import { useModalOpen } from "@/app/shortcuts";
import { Button } from "@/components/ui/button";
import { DialogOverlay, DialogPortal } from "@/components/ui/dialog";
import { type MessageKey, t } from "@/i18n";
import { ICON, ICON_BUTTON } from "@/lib/controlClasses";
import { formatAppError } from "@/lib/errors";
import { currentFocus } from "@/lib/focus";
import { cn } from "@/lib/utils";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "../buttons";
import { DiscardDialog } from "../DiscardDialog";
import { FormBanner } from "../FormBanner";
import { Form } from "../form/Form";
import { mapAppErrorToForm } from "../form/mapAppErrorToForm";
import { openQuickCreate, QuickCreateReturnTo } from "./host";

/** Thrown by `onSubmit` for a failure its own fields already show: no banner. */
export class ShownError extends Error {}

/** Thrown by `onSubmit` for a failure that no `AppError` key words: its message goes in the banner. */
export class BannerError extends Error {}

export interface QuickCreateModalProps<V extends FieldValues> {
  title: MessageKey;
  form: UseFormReturn<V>;
  /**
   * Resolves once created: the modal closes. A rejection keeps it open, with the error on its field or in the banner.
   * A returned function runs once the modal has closed, in place of giving the focus back to the opener (a navigation,
   * a focus move).
   */
  onSubmit: (values: V) => Promise<undefined | (() => void)> | Promise<void>;
  onOpenChange: (open: boolean) => void;
  open: boolean;
  /** The submit button's verb, while idle and while submitting. Default « Créer », « Création… ». */
  submitVerb?: { label: MessageKey; busy: MessageKey };
  /** Replaces the idle label of the submit button alone: the footer hint keeps `submitVerb`. */
  submitLabel?: MessageKey | undefined;
  /**
   * One line of small text drawn over the bottom padding of the body, so nothing moves when it appears. `null` while
   * there is nothing to say; left out by a modal that never has one.
   */
  statusLine?: ReactNode;
  /** The submit button is `aria-disabled` and submitting does nothing. */
  submitDisabled?: boolean;
  /** The id of what says why the submit button is disabled. */
  submitDescribedBy?: string | undefined;
  /** Whether the footer shows « ↩ » with the verb; a long one leaves no room for it. */
  submitHint?: boolean;
  /** The id of the text that says what the dialog is for. */
  describedBy?: string | undefined;
  /** What a submit made before the modal opened was refused with: shown at once, as that of its own submit. */
  initialError?: unknown;
  /** The field focused as the modal opens. Default: the first control. */
  initialFocus?: Path<V> | undefined;
  /** What the focus goes back to, for a modal opened by code that knows it. Default: what had it. */
  opener?: HTMLElement | null | undefined;
  /** The fields. */
  children: ReactNode;
}

/** Asks the modal to close as « Annuler » does; `afterClose` runs once closed, in place of the focus return. */
type RequestClose = (afterClose: () => void) => void;

const RequestCloseContext = createContext<RequestClose | null>(null);

/**
 * For the content of a `QuickCreateModal`: closes it, then runs something. Nothing happens while submitting, and a
 * dirty form asks first; if the user keeps typing, `afterClose` is forgotten.
 */
export function useQuickCreateClose(): RequestClose {
  const requestClose = useContext(RequestCloseContext);
  if (!requestClose) throw new Error("useQuickCreateClose must be used inside a QuickCreateModal");
  return requestClose;
}

/** For the content of a `QuickCreateModal`: another one in its place, which returns the focus to the same control. */
export function useReplaceQuickCreate() {
  const requestClose = useQuickCreateClose();
  const returnTo = useContext(QuickCreateReturnTo);
  return (id: Parameters<typeof openQuickCreate>[0]) => requestClose(() => openQuickCreate(id, returnTo ?? undefined));
}

function isMultiline(target: EventTarget | null): boolean {
  return (
    target instanceof HTMLTextAreaElement ||
    (target instanceof HTMLElement && target.closest("[contenteditable]:not([contenteditable='false'])") !== null)
  );
}

/**
 * The quick-create dialog (spec decision 8, kit-ux.md §2): focus on the first field, `↩` / `⌘↩` submit, `Échap` and
 * the other close routes ask before dropping a dirty form, the form is locked while the command runs, a server error
 * that maps to no field shows in a banner.
 */
export function QuickCreateModal<V extends FieldValues>({
  title,
  form,
  onSubmit,
  onOpenChange,
  open,
  submitVerb = { label: "quick_create.submit", busy: "quick_create.submitting" },
  submitLabel = submitVerb.label,
  statusLine,
  submitDisabled = false,
  submitDescribedBy,
  submitHint = true,
  describedBy,
  initialError,
  initialFocus,
  opener,
  children,
}: QuickCreateModalProps<V>) {
  useModalOpen(open);
  const formId = useId();
  const bodyRef = useRef<HTMLDivElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const busy = useRef(false);
  const [banner, setBanner] = useState<string | null>(null);
  /** « Abandonner la saisie ? » is open, with what to run if the answer is yes. */
  const [discard, setDiscard] = useState<{ afterClose: (() => void) | null } | null>(null);
  const [multiline, setMultiline] = useState(false);
  /** The last field with the focus: where it goes back after « Continuer la saisie ». */
  const lastField = useRef<HTMLElement | null>(null);
  const abandoned = useRef(false);
  // Read during render: react-hook-form tracks `isDirty` only once something subscribes to it.
  const { isDirty } = useFormState({ control: form.control });

  // The element to give focus back to on close: Radix would send it to its own trigger, and there is none. The host
  // names it (the « + » button when opened from its menu); a modal used on its own takes what had focus.
  const hostReturnTo = useContext(QuickCreateReturnTo);
  const returnTo = useRef<HTMLElement | null>(null);
  /** What the last successful submit, or the content that asked for the close, runs instead of returning the focus. */
  const afterClose = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    if (open) returnTo.current = opener ?? hostReturnTo ?? currentFocus();
  }, [open, hostReturnTo, opener]);

  // Each opening starts clean.
  useEffect(() => {
    if (open) {
      setBanner(null);
      setDiscard(null);
      abandoned.current = false;
      afterClose.current = null;
    }
  }, [open]);

  // The banner is the first line of the body, which the content may have scrolled: without this it can appear out of view.
  useLayoutEffect(() => {
    if (banner !== null && bodyRef.current) bodyRef.current.scrollTop = 0;
  }, [banner]);

  // Locked while submitting: fields read-only (not disabled, so focus stays where it was).
  useEffect(() => {
    if (!submitting) return;
    const locked = [
      ...(bodyRef.current?.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea") ?? []),
    ].filter((el) => !el.readOnly);
    for (const el of locked) el.readOnly = true;
    return () => {
      for (const el of locked) el.readOnly = false;
    };
  }, [submitting]);

  const submit = async (values: V) => {
    if (busy.current || submitDisabled) return;
    busy.current = true;
    setSubmitting(true);
    setBanner(null);
    try {
      afterClose.current = (await onSubmit(values)) || null;
      onOpenChange(false);
    } catch (error) {
      if (!(error instanceof ShownError) && !mapAppErrorToForm(error, form)) {
        setBanner(error instanceof BannerError ? error.message : formatAppError(error));
        // After the unlock re-renders the footer.
        setTimeout(() => submitRef.current?.focus(), 0);
      }
    } finally {
      busy.current = false;
      setSubmitting(false);
    }
  };

  const requestSubmit = () => {
    if (busy.current) return;
    (document.getElementById(formId) as HTMLFormElement | null)?.requestSubmit();
  };

  const close = (run: (() => void) | null) => {
    afterClose.current = run;
    onOpenChange(false);
  };

  /**
   * `Échap`, « Annuler », ×, outside click and the content: never while submitting; a dirty form asks first
   * (kit-ux.md §2.4).
   */
  const requestClose = (run: (() => void) | null = null) => {
    if (busy.current) return;
    if (isDirty) setDiscard({ afterClose: run });
    else close(run);
  };

  const onFocusCapture = (event: FocusEvent<HTMLDivElement>) => {
    setMultiline(isMultiline(event.target));
    // Not what a list portalled out of the body holds, whose focus events React sends here too.
    if (bodyRef.current?.contains(event.target)) lastField.current = event.target;
  };

  /** The discard dialog has no trigger to give the focus back to. Abandoned, the modal closes and places it itself. */
  const returnToField = () => {
    if (abandoned.current) return;
    const field = lastField.current?.isConnected
      ? lastField.current
      : bodyRef.current?.querySelector<HTMLElement>("input, textarea, button");
    field?.focus();
  };

  return (
    <DialogPrimitive.Root open={open} onOpenChange={(next) => (next ? onOpenChange(true) : requestClose())}>
      <DialogPortal>
        <DialogOverlay />
        <DialogPrimitive.Content
          aria-describedby={describedBy}
          aria-modal="true"
          className="fixed top-1/2 left-1/2 z-50 flex max-h-[85vh] w-(--kit-modale-largeur) min-w-80 max-w-[90vw] -translate-x-1/2 -translate-y-1/2 animate-[kit-modal-in_var(--duree)_ease-out] flex-col rounded-(--rayon-grand) border border-border bg-card shadow-flottant outline-none"
          onOpenAutoFocus={(event) => {
            if (initialError === undefined) {
              if (initialFocus === undefined) return;
              event.preventDefault();
              form.setFocus(initialFocus);
              return;
            }
            // The field with the error takes the focus.
            if (mapAppErrorToForm(initialError, form)) event.preventDefault();
            else setBanner(formatAppError(initialError));
          }}
          onEscapeKeyDown={(event) => {
            event.preventDefault();
            requestClose();
          }}
          onInteractOutside={(event) => {
            event.preventDefault();
            if (event.type === "dismissableLayer.pointerDownOutside") requestClose();
          }}
          onCloseAutoFocus={(event) => {
            const run = afterClose.current;
            if (run) {
              event.preventDefault();
              run();
              return;
            }
            if (!returnTo.current?.isConnected) return;
            event.preventDefault();
            returnTo.current.focus();
          }}
          onFocusCapture={onFocusCapture}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            if (busy.current) {
              event.preventDefault();
              return;
            }
            if (event.metaKey) {
              event.preventDefault();
              requestSubmit();
            }
          }}
          onBeforeInput={(event) => busy.current && event.preventDefault()}
        >
          <div className="flex pt-4 pr-4 pb-2 pl-6">
            <DialogPrimitive.Title className="titre-section flex min-h-(--coque-controle) flex-1 items-center">
              {t(title)}
            </DialogPrimitive.Title>
          </div>
          <Form form={form} onSubmit={submit} id={formId} className="flex min-h-0 flex-col">
            <div
              ref={bodyRef}
              className={cn(
                "flex min-h-0 flex-col gap-4 overflow-y-auto px-6 pt-2",
                // `pb-6` is in px: the status line grows with the text, so the room it is drawn in must too.
                statusLine === undefined ? "pb-6" : "pb-[1.5rem]",
                submitting && "opacity-60",
              )}
            >
              {banner !== null && <FormBanner message={banner} />}
              <RequestCloseContext.Provider value={requestClose}>{children}</RequestCloseContext.Provider>
              {/* Takes no room: no height, and its margin cancels the gap. */}
              {statusLine != null && (
                <div className="relative -mt-4 h-0 shrink-0">
                  <div className="absolute inset-x-0 top-0 flex h-[1.5rem] items-center">{statusLine}</div>
                </div>
              )}
            </div>
            <div className="flex items-center gap-2 border-surface-separateur border-t px-6 py-4">
              <div aria-hidden="true" className="corps flex flex-1 items-center gap-4 text-muted-foreground">
                {submitHint && (
                  <span className="flex items-center gap-1">
                    <Keycap>{multiline ? "⌘↩" : "↩"}</Keycap>
                    {t(submitVerb.label)}
                  </span>
                )}
                <span className="flex items-center gap-1">
                  <Keycap>{t("quick_create.hint.escape_key")}</Keycap>
                  {t("quick_create.hint.close")}
                </span>
              </div>
              <Button
                type="button"
                variant="outline"
                className={SECONDARY_BUTTON}
                aria-disabled={submitting || undefined}
                onClick={() => requestClose()}
              >
                {t("quick_create.cancel")}
              </Button>
              <Button
                ref={submitRef}
                type="submit"
                className={cn(PRIMARY_BUTTON, "aria-disabled:opacity-50")}
                aria-busy={submitting || undefined}
                aria-disabled={submitDisabled || undefined}
                aria-describedby={submitDescribedBy}
                aria-keyshortcuts="Meta+Enter"
                onClick={(event) => busy.current && event.preventDefault()}
              >
                {submitting && <LoaderCircle className="animate-spin" aria-hidden="true" />}
                {t(submitting ? submitVerb.busy : submitLabel)}
              </Button>
            </div>
          </Form>
          {/* Last in DOM so Tab never opens on a dismiss button (kit-ux.md §2.3). */}
          <button
            type="button"
            aria-label={t("quick_create.close")}
            aria-disabled={submitting || undefined}
            className={cn(ICON_BUTTON, "absolute top-4 right-4 aria-disabled:opacity-50")}
            onClick={() => requestClose()}
          >
            <XIcon className={ICON} aria-hidden="true" />
          </button>
          <DiscardDialog
            open={discard !== null}
            onOpenChange={(next) => !next && setDiscard(null)}
            onConfirm={() => {
              abandoned.current = true;
              close(discard?.afterClose ?? null);
            }}
            onReturnFocus={returnToField}
          />
        </DialogPrimitive.Content>
      </DialogPortal>
    </DialogPrimitive.Root>
  );
}
