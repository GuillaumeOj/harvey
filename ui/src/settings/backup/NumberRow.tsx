import { CircleAlertIcon, InfoIcon } from "lucide-react";
import { useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import { SMALL } from "@/components/backup/lines";
import { Input } from "@/components/ui/input";
import { ConfirmDialog } from "@/components/ui-kit/ConfirmDialog";
import { t, tn } from "@/i18n";
import { FOCUS_RING, ICON_14 } from "@/lib/controlClasses";
import { formatInteger } from "@/lib/format";
import type { IpcError } from "@/lib/ipc";
import { type SettingUpdate, useSetting, useUpdateSetting } from "@/lib/settings";
import { cn } from "@/lib/utils";
import { useAnnounce, useMaintenanceContext } from "../context";
import { showsErrorBlock, useReportMaintenanceRead } from "../loading";
import { SavedFeedback, useSavedFeedback } from "../SavedFeedback";
import { ROW_BASE } from "../SettingGroup";
import { SkeletonRow, writeErrorMessage } from "../SettingRow";
import { ReadErrorRow } from "./BackupList";

/** The number settings of the section, with the ranges Rust accepts (`settings/registry.rs`). */
export const RANGES = {
  "backup.interval_hours": { min: 1, max: 168, unit: "hours" },
  "backup.retention.all_hours": { min: 1, max: 8760, unit: "hours" },
  "backup.retention.daily_days": { min: 1, max: 3650, unit: "days" },
  "backup.retention.monthly_months": { min: 1, max: 120, unit: "months" },
} as const;

export type NumberSetting = keyof typeof RANGES;
interface Range {
  min: number;
  max: number;
  unit: "hours" | "days" | "months";
}

const unitOf = (unit: Range["unit"], count: number): string =>
  unit === "months" ? t("settings.backup.unit.months") : tn(`settings.backup.unit.${unit}`, count);

/** The whole number typed, if it is in the range. */
export function parseEntry(text: string, { min, max }: Pick<Range, "min" | "max">): number | null {
  const compact = text.replace(/\s/g, "");
  if (!/^\d+$/.test(compact)) return null;
  const value = Number(compact);
  return value >= min && value <= max ? value : null;
}

/** What « {min} » and « {max} » are in the help of a setting. */
export const rangeParams = (key: NumberSetting) => ({
  min: formatInteger(RANGES[key].min),
  max: formatInteger(RANGES[key].max),
});

export interface NumberRowProps {
  settingKey: NumberSetting;
  label: string;
  help: string;
  /** A note under the help, for some values. */
  noteFor?: (value: number) => string | null;
  /** Asked before a lower value is written. */
  confirmLower?: { title: string; body: string; action: string };
  onSaved?: () => void;
}

/**
 * A whole number with its unit (backup-ux.md §3.2). Written on blur or `↩`. Unlike the rows of #42, an entry that is not
 * valid stays in the field with its message, so that the user sees what to correct; nothing is written until it is.
 */
export function NumberRow({ settingKey, label, help, noteFor, confirmLower, onSaved }: NumberRowProps) {
  const range: Range = RANGES[settingKey];
  const id = useId();
  const announce = useAnnounce();
  const maintenance = useMaintenanceContext();
  const query = useSetting(settingKey);
  const update = useUpdateSetting();
  const { saved, showSaved, clearSaved } = useSavedFeedback();
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** A lower value that waits for its confirmation. */
  const [lower, setLower] = useState<number | null>(null);
  const field = useRef<HTMLInputElement>(null);
  useReportMaintenanceRead(query.error);

  // Maintenance: nothing pending is written.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on the change of `maintenance.active` only.
  useEffect(() => {
    if (!maintenance.active) return;
    setDraft(null);
    setError(null);
    setLower(null);
    clearSaved();
  }, [maintenance.active]);

  const stored = query.data;
  // The query forgets its error while it reads again: the row keeps it, and « Réessayer » its focus.
  const failed = useRef<IpcError | null>(null);
  if (stored !== undefined) failed.current = null;
  else if (query.error) failed.current = showsErrorBlock(query.error) ? query.error : null;
  const retried = useRef(false);
  useLayoutEffect(() => {
    if (stored === undefined || !retried.current) return;
    retried.current = false;
    if (document.activeElement === document.body) field.current?.focus();
  }, [stored]);

  if (stored === undefined) {
    // Not thrown to the section: the export and the restore must stay within reach when a setting cannot be read.
    return failed.current ? (
      <ReadErrorRow
        title={label}
        error={failed.current}
        retrying={query.isFetching}
        onRetry={() => {
          retried.current = true;
          void query.refetch();
        }}
      />
    ) : (
      <SkeletonRow />
    );
  }

  const typed = draft === null ? stored : parseEntry(draft, range);
  const note = (typed !== null ? noteFor?.(typed) : null) ?? noteFor?.(stored);
  const unit = unitOf(range.unit, typed ?? 2);
  const ids = { help: `${id}-help`, note: `${id}-note`, error: `${id}-error` };

  const save = (value: number) => {
    setDraft(null);
    setError(null);
    update.mutate({ key: settingKey, value } as SettingUpdate, {
      onSuccess: () => {
        showSaved();
        announce(t("settings.saved_announce", { label }));
        onSaved?.();
      },
      onError: (failure) => {
        if (failure.error.kind === "maintenance") maintenance.markActive();
        else setError(writeErrorMessage(failure));
      },
    });
  };

  const commit = () => {
    if (draft === null || lower !== null) return;
    if (typed === null) return setError(t("settings.backup.number.range", rangeParams(settingKey)));
    if (typed === stored) {
      setDraft(null);
      setError(null);
    } else if (confirmLower && typed < stored) setLower(typed);
    else save(typed);
  };

  const cancel = () => {
    setDraft(null);
    setError(null);
  };

  return (
    <div className={cn(ROW_BASE, "gap-x-2")}>
      <div className="mt-[0.3125rem] min-w-40 flex-1 @max-[25.5rem]:mt-0 @max-[25.5rem]:min-w-0 @max-[25.5rem]:basis-full">
        <label htmlFor={id} className="corps-fort block text-foreground">
          {label}
        </label>
        <p id={ids.help} className={cn(SMALL, "mt-0.5 text-muted-foreground")}>
          {help}
        </p>
        {note && (
          <p id={ids.note} className={cn(SMALL, "mt-1.5 flex items-start gap-1.5 text-foreground")}>
            <InfoIcon className={cn(ICON_14, "mt-px text-muted-foreground")} strokeWidth={1.5} aria-hidden="true" />
            <span className="min-w-0">{note}</span>
          </p>
        )}
        {error && (
          <p id={ids.error} role="alert" className={cn(SMALL, "mt-1.5 flex items-start gap-1.5 text-destructive")}>
            <CircleAlertIcon className={cn(ICON_14, "mt-px")} strokeWidth={1.5} aria-hidden="true" />
            <span className="min-w-0">{error}</span>
          </p>
        )}
      </div>
      <div className="ml-auto flex max-w-full shrink-0 flex-wrap items-center gap-2 @max-[25.5rem]:ml-0 @max-[25.5rem]:w-full">
        {saved && (
          <SavedFeedback
            label={t("settings.saved")}
            check
            fading={saved === "fading"}
            className="mr-1 @max-[25.5rem]:order-last"
          />
        )}
        <Input
          ref={field}
          id={id}
          inputMode="numeric"
          autoComplete="off"
          aria-label={t("settings.backup.number.label", { label, unit: unitOf(range.unit, 2) })}
          aria-describedby={[ids.help, note && ids.note, error && ids.error].filter(Boolean).join(" ")}
          aria-invalid={error !== null || undefined}
          disabled={maintenance.active}
          value={draft ?? String(stored)}
          className={cn(
            "h-[1.75rem] w-[4.5rem] max-w-[4.5rem] px-2 text-right tabular-nums disabled:border-input disabled:bg-card disabled:opacity-50 @max-[25.5rem]:w-auto @max-[25.5rem]:flex-[1_1_3.5rem]",
            FOCUS_RING,
          )}
          onChange={(event) => {
            const next = event.target.value;
            clearSaved();
            setDraft(next);
            if (parseEntry(next, range) !== null) setError(null);
          }}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === "Enter") {
              event.preventDefault();
              commit();
            } else if (event.key === "Escape" && draft !== null) {
              event.preventDefault();
              cancel();
            }
          }}
        />
        <span aria-hidden="true" className="corps w-[2.75rem] shrink-0 text-foreground">
          {unit}
        </span>
      </div>
      {confirmLower && (
        <ConfirmDialog
          open={lower !== null}
          onOpenChange={(open) => {
            if (open) return;
            setLower(null);
            cancel();
          }}
          title={confirmLower.title}
          consequences={<p>{confirmLower.body}</p>}
          confirmLabel={confirmLower.action}
          onConfirm={() => {
            if (lower !== null) save(lower);
          }}
          onReturnFocus={() => field.current?.focus()}
        />
      )}
    </div>
  );
}
