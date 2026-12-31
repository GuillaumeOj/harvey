/**
 * The one contact form a page may have open (contacts-ux.md §5.3). Opening another one, or leaving the page, asks
 * before dropping a changed form. It also moves the focus once a form or a row has gone.
 */
import { useBlocker } from "@tanstack/react-router";
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { ContactPointKind } from "@/bindings";
import { ConfirmDialog } from "@/components/ui-kit";
import { t } from "@/i18n";

/** A form that adds a point of a kind, that of a stored point, or that of the head office. */
export type FormId = `add:${ContactPointKind}` | `edit:${string}` | "head";

/** What can take the focus: it has `focusId(...)`. */
type FocusTarget = `edit:${string}` | "add" | "head:edit" | "head:add";

export const focusId = (target: FocusTarget) => ({ "data-point-focus": target });

interface PointForms {
  open: FormId | null;
  /** Opens a form, once a changed one is given up. */
  show: (form: FormId) => void;
  /** Closes the form without a question: it was saved or cancelled. */
  close: () => void;
  setChanged: (changed: boolean) => void;
  /** The record is deleted: the page can be left. */
  release: () => void;
  /**
   * Focuses `target` once it is rendered, unless the user has moved the focus: it is only taken from `acted`, the
   * row just acted on, or from nowhere.
   */
  focusAfter: (target: FocusTarget, acted?: Element | null) => void;
  /** Remembers where the focus was in the form, for a return to it. */
  onFormFocus: (element: HTMLElement) => void;
}

const PointFormsContext = createContext<PointForms | null>(null);

export function usePointForms(): PointForms {
  const forms = useContext(PointFormsContext);
  if (!forms) throw new Error("usePointForms must be used inside a <PointFormsProvider>");
  return forms;
}

export function PointFormsProvider({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState<FormId | null>(null);
  const changed = useRef(false);
  const released = useRef(false);

  // ---- « Abandonner la saisie ? » ----
  const [asking, setAsking] = useState(false);
  const answer = useRef<((leave: boolean) => void) | null>(null);
  const confirmed = useRef(false);
  const lastFocus = useRef<HTMLElement | null>(null);
  const settle = useCallback((leave: boolean) => {
    answer.current?.(leave);
    answer.current = null;
  }, []);
  /** Whether the open form may go: at once if it is unchanged, else once the dialog has closed. */
  const ask = useCallback((): Promise<boolean> => {
    if (!changed.current || released.current) return Promise.resolve(true);
    // Another way out was asked for meanwhile: the last one counts.
    settle(false);
    confirmed.current = false;
    setAsking(true);
    return new Promise((resolve) => {
      answer.current = resolve;
    });
  }, [settle]);
  // The page has gone by itself (the record was deleted elsewhere): nothing holds a navigation back.
  useEffect(() => () => settle(true), [settle]);

  useBlocker({
    shouldBlockFn: async ({ current, next }) => current.pathname !== next.pathname && !(await ask()),
    // A reload or a quit drops the form: a point is saved with « Enregistrer » only (spec 17).
    enableBeforeUnload: false,
    disabled: open === null,
  });

  // ---- Focus ----
  const rootRef = useRef<HTMLDivElement>(null);
  const pending = useRef<{ target: FocusTarget; acted: Element | null } | null>(null);
  const [, render] = useState(0);
  // After every render: the target may come with the stored record, later than the form went.
  useLayoutEffect(() => {
    if (!pending.current) return;
    const { target, acted } = pending.current;
    const element = rootRef.current?.querySelector<HTMLElement>(`[data-point-focus="${CSS.escape(target)}"]`);
    const active = document.activeElement;
    const free = active === null || active === document.body || acted?.contains(active);
    if (free && !element) return;
    pending.current = null;
    if (free) element?.focus();
  });

  const forms = useMemo<PointForms>(() => {
    const close = () => {
      changed.current = false;
      setOpen(null);
      // Saved while the question was asked: there is nothing left to lose.
      if (answer.current) {
        confirmed.current = true;
        setAsking(false);
      }
    };
    return {
      open,
      show: (form) =>
        void ask().then((leave) => {
          if (!leave) return;
          changed.current = false;
          pending.current = null;
          setOpen(form);
        }),
      close,
      setChanged: (next) => {
        changed.current = next;
      },
      release: () => {
        released.current = true;
      },
      focusAfter: (target, acted = null) => {
        pending.current = { target, acted };
        render((n) => n + 1);
      },
      onFormFocus: (element) => {
        lastFocus.current = element;
      },
    };
  }, [open, ask]);

  return (
    <PointFormsContext value={forms}>
      <div ref={rootRef} className="contents">
        {children}
      </div>
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        tone="neutral"
        title={t("quick_create.discard.title")}
        consequences={<p>{t("quick_create.discard.text")}</p>}
        cancelLabel={t("quick_create.discard.keep")}
        confirmLabel={t("quick_create.discard.confirm")}
        onConfirm={() => {
          confirmed.current = true;
        }}
        onReturnFocus={() => {
          // Answered once the dialog has closed, so that it does not hold the focus of what comes next.
          const leave = confirmed.current;
          if (!leave && lastFocus.current?.isConnected) lastFocus.current.focus();
          settle(leave);
        }}
      />
    </PointFormsContext>
  );
}
