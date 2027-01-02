/**
 * « Référence » of a new matter (matters-ux.md §3): a value line or a field, and the hint that says why. Without editing
 * (a duplication, duplicate-ux.md §3), the line alone.
 */
import { LoaderCircle } from "lucide-react";
import { type Ref, useEffect, useId, useRef, useState } from "react";
import { useController, useFormContext } from "react-hook-form";
import { openSettings } from "@/app/settingsWindow";
import { Input } from "@/components/ui/input";
import { NoteLine, useQuickCreateClose } from "@/components/ui-kit";
import { TEXT_BUTTON } from "@/components/ui-kit/buttons";
import { ErrorLine, useFieldError } from "@/components/ui-kit/form/Field";
import { t } from "@/i18n";
import { ICON, INLINE_LINK } from "@/lib/controlClasses";
import { useLasting } from "@/lib/useLasting";
import { cn } from "@/lib/utils";
import { REFERENCE_MAX_LENGTH } from "../matterFields";
import type { Automatic, Missing, ReferenceDraft, ReferenceState } from "./reference";

/** A calculation shorter than this shows no spinner. */
export const LOADING_DELAY_MS = 400;
export const ANNOUNCE_DELAY_MS = 400;

function missingText(missing: Missing, editable: boolean): string {
  switch (missing.kind) {
    case "area_required":
      return t("matters.reference.area_required");
    case "area_without_code":
      return t(editable ? "matters.reference.area_without_code" : "matters.duplicate.area_without_code", {
        area: missing.label,
      });
    case "client_without_code":
      return t(editable ? "matters.reference.client_without_code" : "matters.duplicate.client_without_code", {
        name: missing.name,
      });
  }
}

/** The hint of the automatic reference, in words: what is shown, and what is announced. */
function hintText(automatic: Automatic, editable: boolean): string[] {
  switch (automatic.kind) {
    case "waiting_client":
      return [t("matters.reference.waiting_client")];
    case "loading":
      return [];
    case "preview":
      return [t("matters.reference.preview_hint")];
    case "missing":
      return automatic.missing.map((missing) => missingText(missing, editable));
    case "failed":
      return [t("matters.reference.failed")];
  }
}

function announced(state: ReferenceState, editable: boolean): string {
  const { automatic } = state;
  if (state.hint === "manual") return t("matters.reference.manual_hint");
  if (automatic.kind === "preview") {
    return automatic.refreshing ? "" : t("matters.reference.preview_announce", { reference: automatic.reference });
  }
  return hintText(automatic, editable).join(" ");
}

export interface ReferenceBlockProps {
  state: ReferenceState;
  /** Asks for the preview again. */
  onRetry: () => void;
  onOpenClient: (clientId: string) => void;
  /** `false`: the reference cannot be typed. The focus of its errors then goes to « Ouvrir sa fiche ». */
  editable?: boolean;
}

export function ReferenceBlock({ state, onRetry, onOpenClient, editable = true }: ReferenceBlockProps) {
  const id = useId();
  const labelId = `${id}-label`;
  const hintId = `${id}-hint`;
  const errorId = `${id}-error`;
  const { control, clearErrors } = useFormContext<{ reference: ReferenceDraft }>();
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

  // Said once the state has settled; what the block opens on is read with its field. Without editing it has none, so
  // what it opens on (a cached preview) is said too.
  const words = announced(state, editable);
  const first = useRef(editable ? words : "");
  const [announcement, setAnnouncement] = useState("");
  useEffect(() => {
    if (words === "" || words === first.current) return;
    first.current = "";
    const timer = setTimeout(() => setAnnouncement(words), ANNOUNCE_DELAY_MS);
    return () => clearTimeout(timer);
  }, [words]);

  const link = (label: string, onClick: () => void, ref?: Ref<HTMLButtonElement>) => (
    <button ref={ref} type="button" className={INLINE_LINK} onClick={onClick}>
      {label}
    </button>
  );
  const actionOf = (missing: Missing) =>
    missing.kind === "area_without_code"
      ? link(t("matters.reference.open_lists"), () => openSettings("reference_lists"))
      : missing.kind === "client_without_code"
        ? link(
            t("matters.reference.open_client"),
            () => requestClose(() => onOpenClient(missing.clientId)),
            editable ? undefined : field.ref,
          )
        : undefined;

  const hint =
    state.hint === "manual" ? (
      <NoteLine>{t("matters.reference.manual_hint")}</NoteLine>
    ) : automatic.kind === "missing" ? (
      automatic.missing.map((missing) => (
        // A new node once refused: an alert is announced when it appears, not when a shown line becomes one.
        <NoteLine key={`${missing.kind}:${automatic.refused}`} refused={automatic.refused} action={actionOf(missing)}>
          {missingText(missing, editable)}
        </NoteLine>
      ))
    ) : automatic.kind === "failed" ? (
      <NoteLine action={link(t("table.error.retry"), onRetry)}>{t("matters.reference.failed")}</NoteLine>
    ) : (
      hintText(automatic, editable).map((text) => <NoteLine key={text}>{text}</NoteLine>)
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
            field.ref(node);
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
          {editable && (
            <button
              ref={(node) => {
                button.current = node;
                field.ref(node);
              }}
              type="button"
              className={cn(TEXT_BUTTON, "ml-auto shrink-0")}
              aria-label={automatic.kind === "preview" ? t("matters.reference.edit_label") : undefined}
              aria-describedby={hintId}
              onClick={edit}
            >
              {automatic.kind === "preview" ? t("clients.billing.edit") : t("matters.reference.enter")}
            </button>
          )}
        </div>
      )}
      {error === undefined ? (
        <div id={hintId} className="flex flex-col gap-1">
          {hint}
        </div>
      ) : (
        <ErrorLine id={errorId} error={error} alert />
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
