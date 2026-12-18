import { CheckIcon, CircleAlertIcon } from "lucide-react";
import { type ReactNode, useEffect, useId, useRef, useState } from "react";
import { catalogs, type MessageKey, t } from "@/i18n";
import { formatAppError } from "@/lib/errors";
import type { IpcError } from "@/lib/ipc";
import { type SettingKey, type SettingUpdate, type SettingValue, useSetting, useUpdateSetting } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { useAnnounce, useMaintenanceContext } from "./context";
import { showsErrorBlock, useReportMaintenanceRead } from "./loading";
import { ROW_BASE } from "./SettingGroup";

/** A text field saves this long after the last keystroke (spec decision 9). */
export const DEBOUNCE_MS = 600;
/** « Enregistré » stays this long, then fades (ux §3.2). */
export const SAVED_VISIBLE_MS = 2000;
export const SAVED_FADE_MS = 150;

/** What the control of a row receives. */
export interface RowControl<V> {
  /** The id the row's `<label>` points at. */
  id: string;
  value: V;
  /** The user changed the value: a toggle or select saves at once, a text field after the debounce. */
  onChange: (value: V) => void;
  /** Blur or `↩` in a text field: saves now. */
  onCommit: () => void;
  disabled: boolean;
  invalid: boolean;
  /** The ids of the help text (and error) for `aria-describedby`. */
  describedBy: string | undefined;
}

export interface SettingRowProps<K extends SettingKey> {
  settingKey: K;
  label: string;
  help?: string;
  /** `instant`: save on each change (toggle, select). `text`: save on blur, `↩` or after the debounce. */
  mode?: "instant" | "text";
  /** The control's height decides the label's offset (design/README.md, « Row padding »). */
  controlKind?: "toggle" | "field";
  children: (control: RowControl<SettingValue<K>>) => ReactNode;
}

const KNOWN_VALIDATION: Record<string, MessageKey> = {
  "settings.unknown_key": "settings.error.unknown_key",
  "settings.invalid_type": "settings.error.invalid_type",
};

/** The catalog message of a failed write: a validation key from the catalog, else the generic one (api-contract.md). */
export function writeErrorMessage(error: IpcError): string {
  const e = error.error;
  if (e.kind === "validation") {
    const known = KNOWN_VALIDATION[e.key];
    if (known) return t(known);
    if (Object.hasOwn(catalogs.fr, e.key)) return t(e.key as MessageKey);
    return t("settings.row.invalid");
  }
  return formatAppError(error);
}

type Saved = "shown" | "fading" | null;

/**
 * One setting: label, help text and a control, bound to `settingKey`. It reads with `useSetting`, writes with
 * `useUpdateSetting`, shows « Enregistré » after a write, the catalog message under the control when the write fails
 * (the value rolls back), and disables the control while the database is in maintenance.
 */
export function SettingRow<K extends SettingKey>({
  settingKey,
  label,
  help,
  mode = "instant",
  controlKind = "field",
  children,
}: SettingRowProps<K>) {
  const id = useId();
  const helpId = `${id}-help`;
  const errorId = `${id}-error`;
  const announce = useAnnounce();
  const maintenance = useMaintenanceContext();
  const query = useSetting(settingKey, { throwOnError: showsErrorBlock });
  const update = useUpdateSetting();
  const [draft, setDraft] = useState<{ value: SettingValue<K> } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<Saved>(null);
  const timers = useRef<{ debounce?: ReturnType<typeof setTimeout>; saved: ReturnType<typeof setTimeout>[] }>({
    saved: [],
  });
  const draftRef = useRef(draft);
  draftRef.current = draft;
  // Counts the user's edits: a save that settles after a newer keystroke must not wipe that keystroke.
  const edits = useRef(0);

  useReportMaintenanceRead(query.error);

  const clearSaved = () => {
    for (const timer of timers.current.saved) clearTimeout(timer);
    timers.current.saved = [];
    setSaved(null);
  };

  const showSaved = () => {
    clearSaved();
    setSaved("shown");
    timers.current.saved = [
      setTimeout(() => setSaved("fading"), SAVED_VISIBLE_MS),
      setTimeout(() => setSaved(null), SAVED_VISIBLE_MS + SAVED_FADE_MS),
    ];
  };

  const save = (value: SettingValue<K>) => {
    clearTimeout(timers.current.debounce);
    const edit = edits.current;
    update.mutate({ key: settingKey, value } as SettingUpdate, {
      onSuccess: () => {
        if (edits.current === edit) setDraft(null);
        showSaved();
        announce(t("settings.saved_announce", { label }));
      },
      onError: (failure) => {
        // A newer edit is still waiting to be saved: it keeps its draft and reports its own outcome.
        if (edits.current !== edit) return;
        setDraft(null);
        if (failure.error.kind === "maintenance") maintenance.markActive();
        else setError(writeErrorMessage(failure));
      },
    });
  };

  const onChange = (value: SettingValue<K>) => {
    setError(null);
    clearSaved();
    edits.current += 1;
    if (mode === "instant") return save(value);
    setDraft({ value });
    clearTimeout(timers.current.debounce);
    timers.current.debounce = setTimeout(() => {
      if (draftRef.current) save(draftRef.current.value);
    }, DEBOUNCE_MS);
  };

  const onCommit = () => {
    if (draftRef.current) save(draftRef.current.value);
  };

  // Maintenance: nothing pending is written, feedback goes away, the value rolls back.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on the change of `maintenance.active` only.
  useEffect(() => {
    if (!maintenance.active) return;
    clearTimeout(timers.current.debounce);
    setDraft(null);
    setError(null);
    clearSaved();
  }, [maintenance.active]);

  useEffect(
    () => () => {
      clearTimeout(timers.current.debounce);
      for (const timer of timers.current.saved) clearTimeout(timer);
    },
    [],
  );

  if (query.isPending || query.data === undefined) return <SkeletonRow />;

  const value = draft ? draft.value : query.data;
  const describedBy = [help ? helpId : null, error ? errorId : null].filter(Boolean).join(" ") || undefined;
  // A select or a field drops under its label when the card is narrow (25.5rem): no label offset, full-width left control.
  const field = controlKind === "field";
  const offset = field ? "mt-[0.3125rem] @max-[25.5rem]:mt-0" : "mt-[0.0625rem]";

  return (
    // Leaving the row clears an error that has been read (ux §3.1).
    // biome-ignore lint/a11y/noStaticElementInteractions: focusout only clears a message, the controls are the interactive part.
    <div
      className={ROW_BASE}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget)) setError(null);
      }}
    >
      <div className={cn("min-w-40 flex-1", offset, field && "@max-[25.5rem]:basis-full")}>
        <label htmlFor={id} className="corps-fort block text-foreground">
          {label}
        </label>
        {help && (
          <p id={helpId} className="mt-0.5 text-[0.75rem]/[1rem] text-muted-foreground">
            {help}
          </p>
        )}
      </div>
      <div
        className={cn(
          "ml-auto min-w-[min(var(--reglages-controle-colonne-min),100%)] max-w-(--reglages-controle-colonne-max) shrink-0 self-start",
          field && "@max-[25.5rem]:ml-0 @max-[25.5rem]:w-full @max-[25.5rem]:max-w-none",
        )}
      >
        <div className={cn("relative flex justify-end", field && "@max-[25.5rem]:justify-start")}>
          {saved && (
            <span
              aria-hidden="true"
              className={cn(
                "absolute top-0 right-full bottom-0 mr-3 @max-[25.5rem]:top-full @max-[25.5rem]:right-0 @max-[25.5rem]:bottom-auto @max-[25.5rem]:mt-1 @max-[25.5rem]:mr-0 flex items-center gap-1 whitespace-nowrap text-[0.75rem]/[1rem] text-muted-foreground transition-opacity duration-150 motion-reduce:transition-none",
                saved === "fading" && "opacity-0",
              )}
            >
              <CheckIcon className="size-[0.875rem] text-statut-succes" strokeWidth={1.5} />
              {t("settings.saved")}
            </span>
          )}
          {children({
            id,
            value,
            onChange,
            onCommit,
            disabled: maintenance.active,
            invalid: error !== null,
            describedBy,
          })}
        </div>
        {error && (
          <p
            id={errorId}
            role="alert"
            className="mt-1.5 ml-auto flex max-w-(--reglages-message-largeur-max) items-start justify-end gap-1.5 text-[0.75rem]/[1rem] text-destructive"
          >
            <CircleAlertIcon className="mt-px size-[0.875rem] shrink-0" strokeWidth={1.5} aria-hidden="true" />
            <span>{error}</span>
          </p>
        )}
      </div>
    </div>
  );
}

/** The row while its value loads: three muted bars (ux §6.4). */
export function SkeletonRow() {
  return (
    <div aria-busy="true" className={ROW_BASE}>
      <span className="sr-only">{t("settings.a11y.loading")}</span>
      <div aria-hidden="true" className="min-w-40 flex-1 space-y-2.5 pt-px">
        <div className="h-2.5 w-[8.75rem] rounded-full bg-surface-separateur motion-safe:animate-pulse" />
        <div className="h-2 w-[13.75rem] max-w-full rounded-full bg-surface-separateur motion-safe:animate-pulse" />
      </div>
      <div
        aria-hidden="true"
        className="ml-auto h-3 w-24 rounded-full bg-surface-separateur motion-safe:animate-pulse"
      />
    </div>
  );
}
