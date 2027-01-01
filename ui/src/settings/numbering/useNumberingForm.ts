import { zodResolver } from "@hookform/resolvers/zod";
import { useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { useForm, useWatch } from "react-hook-form";
import { useAnnounce } from "@/components/ui-kit/announce";
import { savedAnnouncement } from "@/components/ui-kit/form/savedAnnouncement";
import { SAVING_VISIBLE_AFTER_MS } from "@/components/ui-kit/form/saveTiming";
import { useSavedFeedback } from "@/components/ui-kit/SavedFeedback";
import { t } from "@/i18n";
import { appErrorOf, formatAppError } from "@/lib/errors";
import type {
  NumberingPreviewInput_Serialize as NumberingPreviewInput,
  NumberingState_Serialize as NumberingState,
  NumberingTarget,
  RefValue_Serialize as RefValue,
} from "@/lib/ipc";
import { useLasting } from "@/lib/useLasting";
import { useMounted } from "@/lib/useMounted";
import { useMaintenanceContext } from "../context";
import {
  type FormatChoice,
  formOf,
  has,
  isSchemeValid,
  SAMPLE_CLIENT_CODE,
  type Scheme,
  type SchemeForm,
  sameScheme,
  schemeFormSchema,
  schemeMessages,
  viewOf,
} from "./model";
import { readPattern } from "./pattern";
import { previewQuery, useSaveScheme } from "./query";
import { usePreview } from "./usePreview";
import { usePreviewAnnouncement } from "./usePreviewAnnouncement";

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

  /** The save under way, or the one that waits for its preview. */
  const pendingSave = useRef<Promise<unknown> | null>(null);
  const track = <T>(running: Promise<T>): Promise<T> => {
    pendingSave.current = running;
    void running.finally(() => {
      if (pendingSave.current === running) pendingSave.current = null;
    });
    return running;
  };

  const submit = async (scheme: Scheme): Promise<boolean> => {
    feedback.clearSaved();
    setSaveError(null);
    try {
      const next = await save.mutateAsync({ target, ...scheme, pattern: scheme.pattern.trim() });
      if (!mounted.current) return true;
      // The form follows this scheme below, or keeps what was typed: the former one, chosen again, is a change too.
      baseline.current = next.scheme;
      // What was typed during the save is a new change, and stays.
      if (sameScheme(form.getValues(), scheme)) {
        form.reset(formOf(next.scheme, next.presets));
        feedback.showSaved();
      }
      announce(savedAnnouncement([t("onboarding.step.numbering.label")]));
      return true;
    } catch (error) {
      if (!mounted.current) return false;
      const kind = appErrorOf(error)?.kind;
      if (kind === "maintenance") {
        maintenance.markActive();
        return false;
      }
      if (kind === "validation") {
        // The scheme was refused although its preview passed: a new one shows the errors, under their fields.
        const asked = revision.current;
        const { data } = await preview.retry();
        if (!mounted.current || revision.current !== asked) return false;
        if (data && !isSchemeValid(data)) {
          announce(schemeMessages(data).join(" "));
          return false;
        }
      }
      setSaveError(formatAppError(error));
      return false;
    }
  };
  /** Saves what is typed; resolves to whether it was. */
  const store = (): Promise<boolean> =>
    track(
      (async () => {
        let done = false;
        await form.handleSubmit(async ({ choice: _, ...scheme }) => {
          done = await submit(scheme);
        })();
        return done;
      })(),
    );

  const saving = save.isPending;
  const savingShown = useLasting(saving, SAVING_VISIBLE_AFTER_MS);
  const answer = outcome?.kind === "answered" ? outcome.preview : undefined;
  /** The last preview refused the scheme. Until the next answer, so that the status does not flicker. */
  const invalid = view?.kind === "invalid";
  const canSave = dirty && answer !== undefined && !invalid && preview.settled && !saving && !maintenance.active;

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
    const saveOnceChecked = async () => {
      try {
        const checked = await client.fetchQuery(previewQuery(input));
        if (mounted.current && !locked.current && revision.current === asked && isSchemeValid(checked)) await store();
      } catch {
        // The preview shows its own failure.
      } finally {
        if (waiting.current === asked) waiting.current = null;
      }
    };
    await track(saveOnceChecked());
  };

  const latest = useRef({ input, flush: preview.flush });
  latest.current = { input, flush: preview.flush };
  const isDirty = () => !sameScheme(form.getValues(), baseline.current);
  /** What leaving now means, once the save and the preview still on their way have ended (numbering-ux.md §6). */
  const checkLeave = async (): Promise<"clean" | "can_save" | "cannot_save"> => {
    for (;;) {
      while (pendingSave.current) await pendingSave.current;
      if (!isDirty()) return "clean";
      const asked = revision.current;
      latest.current.flush();
      const valid = await client.fetchQuery(previewQuery(latest.current.input)).then(isSchemeValid, () => false);
      if (revision.current === asked && !pendingSave.current) {
        return valid && !locked.current ? "can_save" : "cannot_save";
      }
    }
  };

  return {
    target,
    /** The saved scheme, and the counter it was read with. */
    scheme: stored,
    nextValue: state.next_value,
    draft,
    segments,
    presets,
    disabled: maintenance.active,
    edit,
    choose: (choice: FormatChoice) => {
      const preset = presets.find(({ id }) => id === choice);
      edit(preset ? { choice, pattern: preset.pattern, reset: preset.reset, scope: preset.scope } : { choice });
    },
    /** What the preview was asked with. */
    input,
    settled: preview.settled,
    answer,
    view,
    /** The practice area of the sample reference, when the scheme has a use for it. */
    area: needsArea ? area : null,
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
    invalid,
    canSave,
    saving,
    savingShown,
    saved: feedback.saved,
    saveError,
    save: () => {
      if (canSave) void store();
    },
    saveWhenChecked,
    store,
    checkLeave,
    cancel: () => {
      revision.current += 1;
      setSaveError(null);
      form.reset(formOf(stored, presets));
      announce(t("settings.numbering.cancelled"));
    },
  };
}

export type NumberingFormState = ReturnType<typeof useNumberingForm>;
