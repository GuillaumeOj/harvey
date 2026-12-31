import { CircleAlertIcon, CircleCheckIcon, TriangleAlertIcon } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ProgressBar } from "@/components/ui-kit/ProgressBar";
import { t } from "@/i18n";
import { type RestoreErrorName, restoreErrorCopy } from "@/lib/backup/messages";
import { formatWhenDate } from "@/lib/backup/when";
import { ICON, ICON_SLOT } from "@/lib/controlClasses";
import { formatPercentBp } from "@/lib/format";
import { cn } from "@/lib/utils";
import { useAnnounce } from "../../context";
import { useBackup } from "../BackupProvider";
import { KeyField } from "../KeyField";
import { KeyModal } from "../KeyModal";
import { ChooseStep } from "./ChooseStep";
import { useRestoreDone } from "./doneSlot";
import {
  type ConfirmStep as ConfirmState,
  type ErrorStep as ErrorState,
  type KeyError,
  type KeyStep as KeyState,
  type PrepareStep as PrepareState,
  type PreviewStep as PreviewState,
  type RestoreState,
  type RestoringStep as RestoringState,
  visibleStep,
} from "./machine";
import { countLines, LostInvoices, WarningNotice, warningTitle } from "./PreviewParts";
import type { RestoreController } from "./useRestore";
import { WizardButton, WizardLayout } from "./WizardLayout";

/** A phase is said only once it has lasted. */
export const SAY_PHASE_MS = 2000;

interface StepProps<S> {
  step: S;
  restore: RestoreController;
}

function Cancel({ restore, ...props }: { restore: RestoreController; "data-initial-focus"?: boolean }) {
  return (
    <WizardButton look="secondary" onClick={restore.close} {...props}>
      {t("confirm.cancel")}
    </WizardButton>
  );
}

function Other({ restore }: { restore: RestoreController }) {
  return (
    <WizardButton look="ghost" onClick={restore.other}>
      {t("settings.backup.restore.anotherBackup")}
    </WizardButton>
  );
}

function PrepareStep({ step, restore }: StepProps<PrepareState>) {
  const announce = useAnnounce();
  const sentence = t(`settings.backup.restore.prepare.${step.phase ?? "start"}`);
  useEffect(() => {
    const timer = setTimeout(() => announce(sentence), SAY_PHASE_MS);
    return () => clearTimeout(timer);
  }, [sentence, announce]);
  return (
    <WizardLayout title={t("settings.backup.restore.prepare.title")} actions={<Cancel restore={restore} />}>
      <p className="truncate text-muted-foreground tabular-nums" title={step.chosen.label}>
        {step.chosen.label}
      </p>
      <div className="flex flex-col gap-2">
        <div className="flex justify-between gap-4">
          <p>{sentence}</p>
          {step.phase === "download" && step.pct !== null && (
            <p className="shrink-0 text-muted-foreground tabular-nums">{formatPercentBp(step.pct * 100)}</p>
          )}
        </div>
        <ProgressBar label={sentence} value={step.pct} />
      </div>
    </WizardLayout>
  );
}

const KEY_ERRORS: Record<KeyError["kind"], () => string> = {
  required: () => t("form.required"),
  invalid: () => t("validation.backup.recovery_key_invalid"),
  wrong: () => t("settings.backup.restore.key.wrong"),
};

function KeyStep({ step, busy, restore }: StepProps<KeyState> & { busy: boolean }) {
  // The key lives here only, and goes as soon as it is accepted: not in the wizard's state, a query or a mutation.
  const [text, setText] = useState("");
  const field = useRef<HTMLTextAreaElement>(null);
  const refusal = useRef<HTMLParagraphElement>(null);
  const { error } = step;
  const running = busy || step.importing !== null;
  // biome-ignore lint/correctness/useExhaustiveDependencies: `error` is a new object for each refusal.
  useLayoutEffect(() => {
    field.current?.focus();
    // Larger text leaves room for the field or the refusal: typing brings the field back.
    refusal.current?.scrollIntoView({ block: "nearest" });
  }, [error?.id]);

  const submit = async () => {
    if (!running && (await restore.submitKey(text))) setText("");
  };
  return (
    <WizardLayout
      title={t("settings.backup.restore.key.title")}
      start={<Other restore={restore} />}
      actions={
        <>
          <Cancel restore={restore} />
          <WizardButton look="primary" busy={running} onClick={() => void submit()}>
            {t("settings.backup.restore.continue")}
          </WizardButton>
        </>
      }
    >
      <p>{t(`settings.backup.restore.key.${step.reason}`)}</p>
      <KeyField
        ref={field}
        errorRef={refusal}
        text={text}
        error={error && KEY_ERRORS[error.kind]()}
        errorId={error?.id}
        busy={running}
        onChange={(next) => {
          setText(next);
          restore.editKey();
        }}
        onSubmit={() => void submit()}
      />
    </WizardLayout>
  );
}

const previewTitle = (createdAt: string) =>
  t("settings.backup.restore.preview.title", { when: formatWhenDate(createdAt) });

function PreviewStep({ step: { preview }, restore }: StepProps<PreviewState>) {
  const lines = countLines(preview.record_counts);
  const version = t("settings.backup.restore.preview.version", { version: preview.app_version });
  return (
    <WizardLayout
      title={previewTitle(preview.created_at)}
      start={<Other restore={restore} />}
      actions={
        <>
          <Cancel restore={restore} />
          <WizardButton look="primary" onClick={restore.toConfirm}>
            {t("settings.backup.restore.continue")}
          </WizardButton>
        </>
      }
    >
      {preview.warnings.map((warning) => (
        <WarningNotice key={warning.kind} warning={warning} />
      ))}
      <p>{preview.will_migrate ? `${version} ${t("settings.backup.restore.preview.migrate")}` : version}</p>
      {lines.length > 0 ? (
        <section className="flex flex-col gap-1">
          <h3 className="corps-fort">{t("settings.backup.restore.preview.contents")}</h3>
          <ul className="flex flex-col gap-1 tabular-nums">
            {lines.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ) : (
        <p>{t("settings.backup.restore.preview.empty")}</p>
      )}
    </WizardLayout>
  );
}

function ConfirmStep({ step: { preview }, restore }: StepProps<ConfirmState>) {
  return (
    <WizardLayout
      title={t("settings.backup.restore.confirm.title")}
      start={
        <WizardButton look="ghost" onClick={restore.back}>
          {t("settings.backup.restore.back")}
        </WizardButton>
      }
      actions={
        <>
          <Cancel restore={restore} data-initial-focus />
          <WizardButton look="destructive" onClick={restore.commit}>
            {t("settings.backup.restore.confirm.action")}
          </WizardButton>
        </>
      }
    >
      <p>{t("settings.backup.restore.confirm.body")}</p>
      <div className="flex flex-col gap-2">
        <p className="corps-fort">{previewTitle(preview.created_at)}</p>
        {preview.warnings.map((warning) => (
          <p key={warning.kind} className="flex items-start gap-2">
            <span className={ICON_SLOT}>
              <TriangleAlertIcon className={cn(ICON, "text-statut-attention")} strokeWidth={1.5} aria-hidden="true" />
            </span>
            <span className="min-w-0">{warningTitle(warning)}</span>
          </p>
        ))}
      </div>
      <p>{t("settings.backup.restore.confirm.typing")}</p>
    </WizardLayout>
  );
}

function RestoringStep({ step }: { step: RestoringState }) {
  const title = t("backup.restoring.title");
  return (
    <WizardLayout title={title}>
      <ProgressBar label={title} value={null} />
      <div className="flex flex-col gap-1">
        <p>{t("settings.backup.restore.running.body")}</p>
        {/* Its line is kept, so that the dialog does not grow when it comes. */}
        <p style={{ visibility: step.locked ? "visible" : "hidden" }}>{t("settings.backup.restore.running.close")}</p>
      </div>
    </WizardLayout>
  );
}

function Close({ restore, look }: { restore: RestoreController; look: "primary" | "secondary" }) {
  return (
    <WizardButton look={look} onClick={restore.close}>
      {t("a11y.close")}
    </WizardButton>
  );
}

function DoneStep({ step: { preview }, restore }: StepProps<Extract<RestoreState, { name: "done" }>>) {
  const slots = useRestoreDone();
  return (
    <WizardLayout
      title={t("settings.backup.restore.done.title")}
      icon={CircleCheckIcon}
      iconClassName="text-statut-succes"
      actions={<Close restore={restore} look="primary" />}
    >
      <p>{t("settings.backup.restore.done.body", { when: formatWhenDate(preview.created_at) })}</p>
      <LostInvoices warnings={preview.warnings} />
      {slots.map(({ id, component: Slot }) => (
        <Slot key={id} preview={preview} />
      ))}
    </WizardLayout>
  );
}

function RestartStep({ step: { preview, succeeded }, restore }: StepProps<Extract<RestoreState, { name: "restart" }>>) {
  return (
    <WizardLayout
      title={t("backup.restart.title")}
      icon={TriangleAlertIcon}
      iconClassName="text-statut-attention"
      alert
      actions={<Close restore={restore} look="primary" />}
    >
      <p>{t(`settings.backup.restore.restart.${succeeded ? "body_done" : "body_failed"}`)}</p>
      {succeeded && <LostInvoices warnings={preview.warnings} />}
    </WizardLayout>
  );
}

/** Trying again cannot help: another backup can. */
const NEEDS_ANOTHER: ReadonlySet<RestoreErrorName> = new Set(["not_found", "damaged", "schema_mismatch"]);

function ErrorStep({ step, busy, restore }: StepProps<ErrorState> & { busy: boolean }) {
  const { name, title, body } = restoreErrorCopy(step.error, step.call);
  const [label, wayOut] = NEEDS_ANOTHER.has(name)
    ? [t("settings.backup.restore.anotherBackup"), restore.other]
    : name === "restore_expired"
      ? [t("settings.backup.restore.error.again"), restore.prepareAgain]
      : [t("settings.error.retry"), restore.retry];
  return (
    <WizardLayout
      title={title}
      icon={CircleAlertIcon}
      iconClassName="text-statut-erreur"
      alert
      actions={
        <>
          <Close restore={restore} look="secondary" />
          <WizardButton look="primary" busy={busy} onClick={wayOut}>
            {label}
          </WizardButton>
        </>
      }
    >
      <p>{body}</p>
    </WizardLayout>
  );
}

function Step({ restore }: { restore: RestoreController }) {
  const { state } = restore;
  const step = visibleStep(state);
  // What runs behind the step on screen, until it has lasted long enough to be shown.
  const pending = state.name === "prepare" && !state.shown ? state : null;
  switch (step?.name) {
    case "choose": {
      const busy = pending && (pending.chosen.source.kind === "picked" ? "file" : "list");
      return <ChooseStep step={step} busy={busy} restore={restore} />;
    }
    case "prepare":
      return <PrepareStep step={step} restore={restore} />;
    case "key":
      return <KeyStep step={step} busy={pending !== null} restore={restore} />;
    case "preview":
      return <PreviewStep step={step} restore={restore} />;
    case "confirm":
      return <ConfirmStep step={step} restore={restore} />;
    case "restoring":
      return <RestoringStep step={step} />;
    case "done":
      return <DoneStep step={step} restore={restore} />;
    case "restart":
      return <RestartStep step={step} restore={restore} />;
    case "error":
      // Another failure is another screen: read again, with the focus on its title.
      return <ErrorStep key={step.id} step={step} busy={pending !== null} restore={restore} />;
    default:
      return null;
  }
}

/** The restore wizard (backup-ux.md §8), over whatever section is shown. */
export function RestoreWizard({ focusSection }: { focusSection: () => void }) {
  const { restore, openerRef, restoreRef } = useBackup();
  const step = visibleStep(restore.state);
  // Once the data is restored, the row that opened the wizard may be gone: back to the status card.
  const finished = useRef(false);
  if (step) finished.current = step.name === "done" || step.name === "restart";

  return (
    <KeyModal
      open={step !== null}
      onClose={restore.close}
      // A stray click must not drop a long download.
      scrimCloses={false}
      className="w-[34rem]"
      onReturnFocus={() => {
        const usable = (element: HTMLElement | null) => element?.isConnected && !element.matches(":disabled");
        const target = [finished.current ? null : openerRef.current, restoreRef.current].find(usable);
        if (target) target.focus();
        else focusSection();
      }}
    >
      <Step restore={restore} />
    </KeyModal>
  );
}
