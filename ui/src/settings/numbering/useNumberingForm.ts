import { zodResolver } from "@hookform/resolvers/zod";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useAnnounce } from "@/components/ui-kit/announce";
import { savedAnnouncement } from "@/components/ui-kit/form/savedAnnouncement";
import { SAVING_VISIBLE_AFTER_MS } from "@/components/ui-kit/form/saveTiming";
import { useSavedFeedback } from "@/components/ui-kit/SavedFeedback";
import { t } from "@/i18n";
import { formatAppError } from "@/lib/errors";
import {
  IpcError,
  type NumberingPreviewInput_Serialize as NumberingPreviewInput,
  type NumberingState_Serialize as NumberingState,
  type NumberingTarget,
  type RefValue_Serialize as RefValue,
} from "@/lib/ipc";
import { useMounted } from "@/lib/useMounted";
import { useMaintenanceContext } from "../context";
import { useReportMaintenanceRead } from "../loading";
import {
  type FormatChoice,
  formOf,
  has,
  isSchemeValid,
  type PreviewOutcome,
  SAMPLE_CLIENT_CODE,
  type SchemeForm,
  sameScheme,
  schemeFormSchema,
  schemeMessages,
  viewOf,
} from "./model";
import { readPattern } from "./pattern";
import { previewQuery, useSaveScheme } from "./query";
import { usePreviewAnnouncement } from "./usePreviewAnnouncement";

/** The preview is asked for this long after the last change (spec decision 9). */
export const PREVIEW_DEBOUNCE_MS = 200;

const sameInput = (a: NumberingPreviewInput, b: NumberingPreviewInput) => JSON.stringify(a) === JSON.stringify(b);

/**
 * The preview of the values on screen. `outcome` is the last answer or failure, kept until the next one, so that the
 * screen does not flicker; `settled` tells that it is about `input`. Each answer is cached under its own values: a
 * late one never takes the place of a newer one. In maintenance the last outcome stays, and the banner speaks.
 */
function usePreview(input: NumberingPreviewInput) {
  const [asked, setAsked] = useState(input);
  const same = sameInput(asked, input);
  useEffect(() => {
    if (same) return;
    const timer = setTimeout(() => setAsked(input), PREVIEW_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [same, input]);

  const query = useQuery(previewQuery(asked));
  useReportMaintenanceRead(query.error);
  const last = useRef<PreviewOutcome | null>(null);
  if (query.isSuccess) last.current = { kind: "answered", input: asked, preview: query.data };
  else if (query.isError && query.error.error.kind !== "maintenance") last.current = { kind: "failed" };
  return {
    outcome: last.current,
    // Refused in maintenance: the outcome is still the one of older values.
    settled: same && !query.isPending && query.error?.error.kind !== "maintenance",
    ok: same && query.isSuccess,
    /** Asks now, without waiting for the end of the debounce. */
    flush: () => setAsked(input),
    retry: query.refetch,
  };
}

/** « Enregistrement… » shows only for a save slower than `SAVING_VISIBLE_AFTER_MS`. */
function useSlow(active: boolean): boolean {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    if (!active) return;
    const timer = setTimeout(() => setSlow(true), SAVING_VISIBLE_AFTER_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [active]);
  return slow;
}

/**
 * The format of `target`: what is typed, its preview and its save. The form never changes a choice by itself; it
 * follows the stored scheme only while it holds no change (spec decision 18).
 */
export function useNumberingForm(target: NumberingTarget, state: NumberingState, areas: readonly RefValue[]) {
  const client = useQueryClient();
  const announce = useAnnounce();
  const maintenance = useMaintenanceContext();
  const mounted = useMounted();
  const save = useSaveScheme();
  const feedback = useSavedFeedback();
  const [saveError, setSaveError] = useState<string | null>(null);
  const { scheme: stored, presets } = state;

  const form = useForm<SchemeForm>({
    resolver: zodResolver(schemeFormSchema),
    defaultValues: formOf(stored, presets),
  });
  const draft = useWatch({ control: form.control }) as SchemeForm;
  const { pattern, reset, scope } = draft;
  const segments = useMemo(() => readPattern(pattern), [pattern]);
  const dirty = !sameScheme(draft, stored);

  const baseline = useRef(stored);
  useLayoutEffect(() => {
    const previous = baseline.current;
    baseline.current = stored;
    // A read that brings the same scheme does not take « Personnalisé » back from who just picked it.
    if (sameScheme(previous, stored) || !sameScheme(form.getValues(), previous)) return;
    form.reset(formOf(stored, presets));
  }, [stored, presets, form]);

  const activeAreas = areas.filter(({ active }) => active);
  const [pickedArea, setPickedArea] = useState<string | null>(null);
  const area =
    activeAreas.find(({ id }) => id === pickedArea) ??
    activeAreas.find(({ id }) => id === state.practice_area_id) ??
    activeAreas[0] ??
    null;
  const needsArea = has(segments, "area") || scope === "practice_area";
  const areaId = needsArea ? (area?.id ?? null) : null;
  const clientCode = has(segments, "client") ? SAMPLE_CLIENT_CODE : null;
  const input = useMemo<NumberingPreviewInput>(
    () => ({
      target,
      pattern: pattern.trim(),
      reset,
      scope,
      practice_area_id: areaId,
      client_short_code: clientCode,
      start_at: null,
    }),
    [target, pattern, reset, scope, areaId, clientCode],
  );
  const preview = usePreview(input);
  const { outcome } = preview;
  const view = outcome && viewOf(outcome, areas);

  /** Counts the changes of the scheme: a save that waits for its preview is given up after one. */
  const revision = useRef(0);
  /** Counts the changes the user made, of the sample area too: they are what the announcer speaks about. */
  const [edits, setEdits] = useState(0);
  usePreviewAnnouncement(view, { settled: preview.settled, edits });

  const edit = (patch: Partial<SchemeForm>) => {
    const before = form.getValues();
    for (const [name, value] of Object.entries(patch)) form.setValue(name as keyof SchemeForm, value);
    if (sameScheme(before, form.getValues())) return;
    revision.current += 1;
    setEdits((count) => count + 1);
    feedback.clearSaved();
    setSaveError(null);
  };

  const store = form.handleSubmit(async ({ choice: _, ...scheme }) => {
    feedback.clearSaved();
    setSaveError(null);
    try {
      const next = await save.mutateAsync({ target, ...scheme, pattern: scheme.pattern.trim() });
      if (!mounted.current) return;
      // The form follows this scheme below, or keeps what was typed: the former one, chosen again, is a change too.
      baseline.current = next.scheme;
      // What was typed during the save is a new change, and stays.
      if (sameScheme(form.getValues(), scheme)) {
        form.reset(formOf(next.scheme, next.presets));
        feedback.showSaved();
      }
      announce(savedAnnouncement([t("onboarding.step.numbering.label")]));
    } catch (error) {
      if (!mounted.current) return;
      const kind = error instanceof IpcError ? error.error.kind : "internal";
      if (kind === "maintenance") return maintenance.markActive();
      if (kind === "validation") {
        // The scheme was refused although its preview passed: a new one shows the errors, under their fields.
        const asked = revision.current;
        const { data } = await preview.retry();
        if (!mounted.current || revision.current !== asked) return;
        if (data && !isSchemeValid(data)) return announce(schemeMessages(data).join(" "));
      }
      setSaveError(formatAppError(error));
    }
  });

  const saving = save.isPending;
  const savingShown = useSlow(saving);
  const valid = outcome?.kind === "answered" && isSchemeValid(outcome.preview);
  const canSave = dirty && valid && preview.ok && !saving && !maintenance.active;

  /** The revision whose save waits for its preview. */
  const waiting = useRef<number | null>(null);
  const locked = useRef(maintenance.active);
  locked.current = maintenance.active;
  /** `⌘S`, and `↩` in the pattern: a preview still on its way is waited for (numbering-ux.md §4.2). */
  const saveWhenChecked = async () => {
    if (canSave) return void store();
    const asked = revision.current;
    if (!dirty || saving || maintenance.active || preview.settled || waiting.current === asked) return;
    waiting.current = asked;
    preview.flush();
    try {
      const answer = await client.fetchQuery(previewQuery(input));
      if (mounted.current && !locked.current && revision.current === asked && isSchemeValid(answer)) void store();
    } catch {
      // The preview shows its own failure.
    } finally {
      if (waiting.current === asked) waiting.current = null;
    }
  };

  return {
    draft,
    segments,
    presets,
    disabled: maintenance.active,
    edit,
    choose: (choice: FormatChoice) => {
      const preset = presets.find(({ id }) => id === choice);
      edit(preset ? { choice, pattern: preset.pattern, reset: preset.reset, scope: preset.scope } : { choice });
    },
    answer: outcome?.kind === "answered" ? outcome.preview : undefined,
    view,
    retryPreview: () => void preview.retry(),
    /** The picker of the sample area: `null` when the scheme has no use for it. */
    areaPicker:
      needsArea && area
        ? {
            areas: activeAreas,
            value: area.id,
            onChange: (id: string) => {
              setPickedArea(id);
              setEdits((count) => count + 1);
            },
          }
        : null,
    dirty,
    /** The last preview refused the scheme. Until the next answer, so that the status does not flicker. */
    invalid: outcome?.kind === "answered" && !valid,
    canSave,
    saving,
    savingShown,
    saved: feedback.saved,
    saveError,
    save: () => {
      if (canSave) void store();
    },
    saveWhenChecked,
    cancel: () => {
      revision.current += 1;
      setSaveError(null);
      form.reset(formOf(stored, presets));
      announce(t("settings.numbering.cancelled"));
    },
  };
}

export type NumberingFormState = ReturnType<typeof useNumberingForm>;
