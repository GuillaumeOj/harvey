/** « Référence » in « Nouveau dossier » (matters-ux.md §3): a value line or a field, and the hint that says why. */
import { CircleAlert, Info, LoaderCircle } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { useController, useFormContext } from "react-hook-form";
import { openSettings } from "@/app/settingsWindow";
import { Input } from "@/components/ui/input";
import { useQuickCreateClose } from "@/components/ui-kit";
import { TEXT_BUTTON } from "@/components/ui-kit/buttons";
import { resolveFormMessage, useFieldError } from "@/components/ui-kit/form/Field";
import { t } from "@/i18n";
import { FOCUS_RING, ICON, ICON_14, ICON_SLOT } from "@/lib/controlClasses";
import { useLasting } from "@/lib/useLasting";
import { cn } from "@/lib/utils";
import type { MatterValues } from "./matterForm";
import type { Automatic, Missing, ReferenceState } from "./reference";

/** A calculation shorter than this shows no spinner. */
export const LOADING_DELAY_MS = 400;
export const ANNOUNCE_DELAY_MS = 400;
const REFERENCE_MAX_LENGTH = 200;

const LINK = cn("corps rounded-(--rayon-petit) text-marque-primaire underline", FOCUS_RING);

function missingText(missing: Missing): string {
  switch (missing.kind) {
    case "area_required":
      return t("matters.reference.area_required");
    case "area_without_code":
      return t("matters.reference.area_without_code", { area: missing.label });
    case "client_without_code":
      return t("matters.reference.client_without_code", { name: missing.name });
  }
}

/** The hint of the automatic reference, in words: what is shown, and what is announced. */
function hintText(automatic: Automatic): string[] {
  switch (automatic.kind) {
    case "waiting_client":
      return [t("matters.reference.waiting_client")];
    case "loading":
      return [];
    case "preview":
      return [t("matters.reference.preview_hint")];
    case "missing":
      return automatic.missing.map(missingText);
    case "failed":
      return [t("matters.reference.failed")];
  }
}

function announced(state: ReferenceState): string {
  const { automatic } = state;
  if (state.hint === "manual") return t("matters.reference.manual_hint");
  if (automatic.kind === "preview") {
    return automatic.refreshing ? "" : t("matters.reference.preview_announce", { reference: automatic.reference });
  }
  return hintText(automatic).join(" ");
}

function Hint({ refused, children, action }: { refused: boolean; children: ReactNode; action?: ReactNode }) {
  const Icon = refused ? CircleAlert : Info;
  return (
    <div
      role={refused ? "alert" : undefined}
      className={cn("corps flex items-start gap-1.5", refused ? "text-destructive" : "text-muted-foreground")}
    >
      <span className={ICON_SLOT}>
        <Icon className={ICON_14} aria-hidden="true" />
      </span>
      <div className="flex min-w-0 flex-col items-start">
        <span>{children}</span>
        {action}
      </div>
    </div>
  );
}

export interface ReferenceBlockProps {
  state: ReferenceState;
  /** Asks for the preview again. */
  onRetry: () => void;
  onOpenClient: (clientId: string) => void;
}

export function ReferenceBlock({ state, onRetry, onOpenClient }: ReferenceBlockProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const { control, clearErrors } = useFormContext<MatterValues>();
  // Registered here: `setFocus("reference")` reaches the field, or the button of the line.
  const { field } = useController({ control, name: "reference" });
  const error = useFieldError("reference");
  const requestClose = useQuickCreateClose();
  const input = useRef<HTMLInputElement>(null);
  const button = useRef<HTMLButtonElement>(null);
  /** What takes the focus once the block has changed shape. */
  const wanted = useRef<"input" | "button" | null>(null);
  const manual = state.field !== null;

  // biome-ignore lint/correctness/useExhaustiveDependencies: runs when the field appears or leaves.
  useEffect(() => {
    if (wanted.current === "input") {
      input.current?.focus();
      input.current?.select();
    } else if (wanted.current === "button") button.current?.focus();
    wanted.current = null;
  }, [manual]);

  const { automatic } = state;
  const loading = useLasting(automatic.kind === "loading", LOADING_DELAY_MS);
  const refreshing = useLasting(automatic.kind === "preview" && automatic.refreshing, LOADING_DELAY_MS);

  // Said once the state has settled; what the block opens on is read with its field.
  const words = announced(state);
  const first = useRef(words);
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    if (words === "" || words === first.current) return;
    first.current = "";
    const timer = setTimeout(() => setAnnouncement(words), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [words]);

  const setRef = (node: HTMLInputElement | HTMLButtonElement | null) => field.ref(node);

  const link = (label: string, onClick: () => void) => (
    <button type="button" className={LINK} onClick={onClick}>
      {label}
    </button>
  );
  const actionOf = (missing: Missing) =>
    missing.kind === "area_without_code"
      ? link(t("matters.reference.open_lists"), () => openSettings("reference_lists"))
      : missing.kind === "client_without_code"
        ? link(t("matters.reference.open_client"), () => requestClose(() => onOpenClient(missing.clientId)))
        : undefined;

  const hint =
    state.hint === "manual" ? (
      <Hint refused={false}>{t("matters.reference.manual_hint")}</Hint>
    ) : automatic.kind === "missing" ? (
      automatic.missing.map((missing) => (
        // A new node once refused: an alert is announced when it appears, not when a shown line becomes one.
        <Hint key={`${missing.kind}:${automatic.refused}`} refused={automatic.refused} action={actionOf(missing)}>
          {missingText(missing)}
        </Hint>
      ))
    ) : automatic.kind === "failed" ? (
      <Hint refused={false} action={link(t("table.error.retry"), onRetry)}>
        {t("matters.reference.failed")}
      </Hint>
    ) : (
      hintText(automatic).map((text) => (
        <Hint key={text} refused={false}>
          {text}
        </Hint>
      ))
    );

  const edit = () => {
    wanted.current = "input";
    field.onChange({ mode: "manual", text: null });
  };
  const revert = () => {
    wanted.current = "button";
    clearErrors("reference");
    field.onChange({ mode: "automatic" });
  };

  const spinner = <LoaderCircle className={cn(ICON, "animate-spin motion-reduce:animate-none")} aria-hidden="true" />;

  return (
    // biome-ignore lint/a11y/useSemanticElements: a value line or a field, with its hint.
    <div role="group" aria-labelledby={labelId} className="flex flex-col gap-1">
      {state.field ? (
        <label id={labelId} htmlFor={id} className="libelle text-foreground">
          {t("matters.column.reference")}
        </label>
      ) : (
        <span id={labelId} className="libelle text-foreground">
          {t("matters.column.reference")}
        </span>
      )}
      {state.field ? (
        <Input
          id={id}
          ref={(node) => {
            input.current = node;
            setRef(node);
          }}
          className="mono"
          autoComplete="off"
          spellCheck={false}
          maxLength={REFERENCE_MAX_LENGTH}
          value={state.field.text}
          aria-invalid={error !== undefined || undefined}
          aria-describedby={error === undefined ? hintId : errorId}
          onChange={(event) => {
            clearErrors("reference");
            field.onChange({ mode: "manual", text: event.target.value });
          }}
          onBlur={field.onBlur}
        />
      ) : (
        <div className="flex h-[2.25rem] items-center gap-2 rounded-(--rayon-petit) border border-border bg-background pr-2 pl-3">
          {automatic.kind === "preview" ? (
            <>
              <span className={cn("mono truncate", refreshing && "opacity-60")}>{automatic.reference}</span>
              {refreshing && spinner}
            </>
          ) : loading ? (
            <span className="corps flex items-center gap-2 text-muted-foreground">
              {spinner}
              {t("matters.reference.loading")}
            </span>
          ) : (
            <span className="mono text-muted-foreground">{automatic.kind === "loading" ? "" : "—"}</span>
          )}
          <button
            ref={(node) => {
              button.current = node;
              setRef(node);
            }}
            type="button"
            className={cn(TEXT_BUTTON, "ml-auto shrink-0")}
            aria-label={automatic.kind === "preview" ? t("matters.reference.edit_label") : undefined}
            aria-describedby={hintId}
            onClick={edit}
          >
            {automatic.kind === "preview" ? t("clients.billing.edit") : t("matters.reference.enter")}
          </button>
        </div>
      )}
      {error === undefined ? (
        <div id={hintId} className="flex flex-col gap-1">
          {hint}
        </div>
      ) : (
        <p id={errorId} role="alert" className="corps flex items-start gap-1 text-destructive">
          <CircleAlert className={cn(ICON_14, "mt-0.5")} aria-hidden="true" />
          <span>
            <span className="sr-only">{t("form.error_prefix")} </span>
            {resolveFormMessage(error)}
          </span>
        </p>
      )}
      {state.field && (
        <button type="button" className={cn(TEXT_BUTTON, "-ml-1 self-start")} onClick={revert}>
          {t("matters.reference.automatic")}
        </button>
      )}
      <p role="status" className="sr-only">
        {announcement}
      </p>
    </div>
  );
}
