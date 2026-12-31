import { LoaderCircleIcon } from "lucide-react";
import {
  createContext,
  type ReactNode,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useId,
  useMemo,
  useRef,
  useState,
} from "react";
import { openSettings } from "@/app/settingsWindow";
import { useDocumentTitle } from "@/app/shell/pages";
import { isModalOpen, useMenuActions, useShortcutHandler, useShortcutListener } from "@/app/shortcuts";
import type { OnboardingStep, OnboardingStepInfo_Serialize as OnboardingStepInfo } from "@/bindings";
import { Button } from "@/components/ui/button";
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from "@/components/ui/tooltip";
import { GHOST_BUTTON, PRIMARY_BUTTON } from "@/components/ui-kit/buttons";
import { t, tn } from "@/i18n";
import { ICON } from "@/lib/controlClasses";
import { appErrorOf } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { SAVING_VISIBLE_AFTER_MS } from "@/settings/firm/FirmProfileForm";
import { errorSlot, MessageSlot, type SlotMessage } from "./MessageSlot";
import { Progress, type ProgressItem } from "./Progress";
import { type OnboardingPayload, type OnboardingState, useOnboardingActions } from "./query";
import { type OnboardingStepDef, type StepActions, StepError, type StepProps } from "./registry";

/** « Enregistrement… » shows only for a save slower than this (ux §2.3): the #43 form's rule. */
export { SAVING_VISIBLE_AFTER_MS };

/** The 480 px column, in rem so it grows with the text, never wider than the window minus 2 × 24 px. */
const COLUMN = "mx-auto w-[min(30rem,calc(100%-3rem))]";

/** Errors a step shows under its own field; `step` / `payload` name a wrong call, not a field. */
const NOT_FIELDS = new Set(["step", "payload"]);

export interface OnboardingContainerProps {
  /** The steps shown, in order: the whole flow on a first run (done last), or only the offered new steps. */
  flow: readonly OnboardingStepDef[];
  /** `new_steps`: no done screen, the last primary action is « Terminer » (ux §7.2). */
  mode: "first_run" | "new_steps";
  /** The live `onboarding_state`. */
  state: OnboardingState;
  /** The last step was completed or skipped: the app shows. */
  onFinished: () => void;
}

const infoOf = (state: OnboardingState, step: OnboardingStep): OnboardingStepInfo =>
  state.steps.find((s) => s.step === step) ?? {
    step,
    state: "pending",
    settings_section: null,
    needs_attention: false,
  };

/** The step shown first: the server's `current` on a first run (resume), else the first one. */
function initialIndex(flow: readonly OnboardingStepDef[], state: OnboardingState, mode: string): number {
  if (mode !== "first_run") return 0;
  const at = flow.findIndex((def) => def.id === state.current);
  if (at >= 0) return at;
  const pending = flow.findIndex((def) => infoOf(state, def.id).state === "pending");
  return pending >= 0 ? pending : flow.length - 1;
}

/** A focused button, link or field keeps its own `↩`. */
function ownsEnter(target: EventTarget | null): boolean {
  return (
    target instanceof Element &&
    target.closest("button, a, input, textarea, select, [contenteditable], [role='button'], [role='link']") !== null
  );
}

/** What the step's `h1` needs from the container: its ref (focus on step change) and the « Étape n sur N » id. */
const HeadingContext = createContext<{ ref: RefObject<HTMLHeadingElement | null>; describedBy: string } | null>(null);

/** The step's `h1` (D13): focused on step change without an outline, described by « Étape n sur N ». */
function StepHeading({ children, className }: { children: ReactNode; className?: string }) {
  const ctx = useContext(HeadingContext);
  return (
    <h1
      ref={ctx?.ref}
      tabIndex={-1}
      aria-describedby={ctx?.describedBy}
      className={cn("titre-page text-texte-principal outline-none", className)}
    >
      {children}
    </h1>
  );
}

/** A ghost button that, while the step is dirty, says the typed values will be dropped (D15). */
function DirtyHintButton({
  dirty,
  busy,
  onClick,
  className,
  children,
}: {
  dirty: boolean;
  busy: boolean;
  onClick: () => void;
  className?: string;
  children: ReactNode;
}) {
  const hintId = useId();
  const [open, setOpen] = useState(false);
  return (
    <Tooltip open={dirty && open} onOpenChange={setOpen}>
      <TooltipTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          aria-disabled={busy || undefined}
          aria-describedby={dirty ? hintId : undefined}
          onClick={onClick}
          className={cn(GHOST_BUTTON, className)}
        >
          {children}
        </Button>
      </TooltipTrigger>
      <TooltipContent className="max-w-[20rem] py-1 whitespace-normal">{t("onboarding.action.dirty")}</TooltipContent>
      {/* Outside the button, so it describes it without joining its name. */}
      {dirty && (
        <span id={hintId} hidden>
          {t("onboarding.action.dirty")}
        </span>
      )}
    </Tooltip>
  );
}

/** While the container shows: `⌘,` opens Réglages; every other app chord and menu shortcut is swallowed (D14). */
function useContainerShortcuts(): void {
  useShortcutListener();
  useShortcutHandler("settings", () => openSettings());
  useMenuActions();
}

/**
 * The full-window onboarding (ux §2): drag header, progress, the step under its `h1`, the message slot and the pied.
 * It keeps its own step index, set from the server's `current` when it mounts; refetches never move it, so
 * « Retour » holds.
 */
export function OnboardingContainer({ flow, mode, state, onFinished }: OnboardingContainerProps) {
  const { completeStep } = useOnboardingActions();
  const [index, setIndex] = useState(() => initialIndex(flow, state, mode));
  const [busy, setBusy] = useState(false);
  const [slow, setSlow] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [stepError, setStepError] = useState<unknown>(undefined);
  const [slot, setSlot] = useState<SlotMessage | null>(null);
  const [announcement, setAnnouncement] = useState("");
  // Of the step's screen, what the pied shows; the functions stay in the ref.
  const [innerBack, setInnerBack] = useState(false);
  const [continues, setContinues] = useState(false);
  const actions = useRef<StepActions | null>(null);
  const busyRef = useRef(false);
  const payload = useRef<OnboardingPayload | null>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);
  const textId = useId();
  useContainerShortcuts();

  const def = flow[index] as OnboardingStepDef;
  const last = index === flow.length - 1;
  const canSkip = def.id !== "done";
  const primaryLabel = t(
    def.id === "done"
      ? "onboarding.action.start"
      : mode === "new_steps" && last && !continues
        ? "onboarding.action.finish"
        : "onboarding.action.continue",
  );

  const goTo = useCallback((next: number) => {
    payload.current = null;
    actions.current = null;
    setInnerBack(false);
    setContinues(false);
    setDirty(false);
    setStepError(undefined);
    setSlot(null);
    setIndex(next);
  }, []);

  useDocumentTitle(t("onboarding.title"));

  // The summary is spoken once per failed save: clear it so the same text can be announced again (the #43 form's rule).
  useEffect(() => {
    if (!announcement) return;
    const handle = setTimeout(() => setAnnouncement(""), 3000);
    return () => clearTimeout(handle);
  }, [announcement]);

  const focusHeading = useCallback(() => {
    if (bodyRef.current) bodyRef.current.scrollTop = 0;
    headingRef.current?.focus();
  }, []);

  // A new step: back to the top, focus on its `h1` (D13). Also on mount.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on the step change only.
  useEffect(focusHeading, [index]);

  const send = async (sent: OnboardingPayload) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setSlot(null);
    setStepError(undefined);
    const timer = setTimeout(() => setSlow(true), SAVING_VISIBLE_AFTER_MS);
    try {
      if (sent.kind !== "skip" && (await actions.current?.next()) === false) return;
      await completeStep(def.id, sent);
      if (last) onFinished();
      else goTo(index + 1);
    } catch (error) {
      const app = appErrorOf(error);
      if (error instanceof StepError) {
        setSlot({ kind: "error", title: t("onboarding.error.save"), detail: error.message });
      } else if (app?.kind === "validation" && !NOT_FIELDS.has(app.field)) {
        setStepError(error);
        setAnnouncement(tn("form.errors_summary", 1));
      } else if (app?.kind === "conflict") {
        setSlot({ kind: "conflict", title: t("onboarding.conflict.title"), detail: t("onboarding.conflict.body") });
      } else {
        setSlot(errorSlot(error, t("onboarding.error.save")));
      }
    } finally {
      clearTimeout(timer);
      busyRef.current = false;
      setBusy(false);
      setSlow(false);
    }
  };

  const primary = () => void send(payload.current ?? { kind: "complete" });
  const skip = () => void send({ kind: "skip" });
  const back = () => {
    if (busyRef.current) return;
    if (actions.current?.back) actions.current.back();
    else if (index > 0) goTo(index - 1);
  };

  // ⌘↩ from anywhere, ⌘[ back, ↩ on the page of a step that takes it; Échap does nothing (D10, D11, D12).
  const onKeyDown = useEffectEvent((event: KeyboardEvent) => {
    if (event.defaultPrevented || event.isComposing || event.repeat) return;
    // The restore screen (#66) covers the flow without unmounting it.
    if (isModalOpen()) return;
    const plain = !event.shiftKey && !event.altKey && !event.ctrlKey;
    if (event.key === "Enter" && event.metaKey && plain) {
      event.preventDefault();
      primary();
    } else if (event.metaKey && plain && (event.code === "BracketLeft" || event.key === "[")) {
      event.preventDefault();
      back();
    } else if (event.key === "Enter" && !event.metaKey && plain && def.enterSubmits && !ownsEnter(event.target)) {
      event.preventDefault();
      primary();
    }
  });
  useEffect(() => {
    const listener = (event: KeyboardEvent) => onKeyDown(event);
    window.addEventListener("keydown", listener);
    return () => window.removeEventListener("keydown", listener);
  }, []);

  const heading = useMemo(() => ({ ref: headingRef, describedBy: textId }), [textId]);

  const setPayload = useCallback((next: OnboardingPayload | null) => {
    payload.current = next;
  }, []);

  const setActions = useCallback((next: StepActions | null) => {
    actions.current = next;
    setInnerBack(Boolean(next?.back));
    setContinues(Boolean(next?.continues));
  }, []);

  const items: ProgressItem[] = flow.map((d, i) => ({
    label: t(d.labelKey),
    state: i === index ? "current" : infoOf(state, d.id).state,
  }));

  const stepProps: StepProps = {
    state,
    Heading: StepHeading,
    error: stepError,
    setPayload,
    setDirty,
    setActions,
    announce: setAnnouncement,
    focusHeading,
  };
  const Step = def.component;

  const content = (
    <TooltipProvider>
      <main aria-label={t("onboarding.title")} className="flex h-screen flex-col bg-surface-fond text-texte-principal">
        <div data-tauri-drag-region className="h-[52px] shrink-0" />
        <div ref={bodyRef} className="flex-1 overflow-y-auto py-6">
          <div className={cn(COLUMN, "flex flex-col gap-8")}>
            <Progress items={items} textId={textId} />
            <HeadingContext value={heading}>
              <Step key={def.id} {...stepProps} />
            </HeadingContext>
          </div>
        </div>
        {slot && (
          <div className={cn(COLUMN, "shrink-0 pb-6")}>
            <MessageSlot message={slot} />
          </div>
        )}
        <div className="min-h-16 shrink-0 border-t border-surface-bordure bg-surface-fond p-3">
          {/* biome-ignore lint/a11y/useSemanticElements: a named group of buttons (ux §12), not a form. */}
          <div role="group" aria-label={t("onboarding.actions.label")} className={cn(COLUMN, "@container")}>
            <div className="flex flex-wrap items-center justify-end gap-2 @max-[28rem]:justify-start">
              {(index > 0 || innerBack) && (
                <DirtyHintButton dirty={dirty} busy={busy} onClick={back} className="me-auto @max-[28rem]:me-0">
                  {t("onboarding.action.back")}
                </DirtyHintButton>
              )}
              {canSkip && (
                <DirtyHintButton dirty={dirty} busy={busy} onClick={skip}>
                  {t("onboarding.action.skip")}
                </DirtyHintButton>
              )}
              <Button type="button" aria-disabled={busy || undefined} onClick={primary} className={PRIMARY_BUTTON}>
                {slow ? (
                  <>
                    <LoaderCircleIcon
                      className={cn(ICON, "animate-spin motion-reduce:animate-none")}
                      aria-hidden="true"
                    />
                    {t("onboarding.action.saving")}
                  </>
                ) : (
                  primaryLabel
                )}
              </Button>
            </div>
          </div>
        </div>
        <div aria-live="polite" className="sr-only">
          {announcement}
        </div>
      </main>
    </TooltipProvider>
  );

  return flow.reduce<ReactNode>(
    (children, { id, Provider }) => (Provider ? <Provider key={id}>{children}</Provider> : children),
    content,
  );
}
