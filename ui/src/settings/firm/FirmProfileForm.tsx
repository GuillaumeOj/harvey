import { CheckIcon, CircleDashedIcon, InfoIcon, LoaderCircleIcon } from "lucide-react";
import { type KeyboardEvent, type ReactNode, useCallback, useEffect, useId, useRef, useState } from "react";
import { FormProvider, useController, useForm, useFormContext, useWatch } from "react-hook-form";
import type {
  FirmProfile_Serialize as FirmProfile,
  FirmProfilePatch_Deserialize as FirmProfilePatch,
} from "@/bindings";
import { Input, Textarea } from "@/components/ui/input";
import { Field, useFieldControl } from "@/components/ui-kit/form/Field";
import { mapAppErrorToForm, validationMessageKey } from "@/components/ui-kit/form/mapAppErrorToForm";
import { type MessageKey, t } from "@/i18n";
import { formatAppError, isAppError } from "@/lib/errors";
import { cn } from "@/lib/utils";
import { useAnnounce } from "../context";
import { SAVED_FADE_MS, SAVED_VISIBLE_MS } from "../SettingRow";
import {
  changedPatch,
  display,
  FIRM_FIELDS,
  type FirmField,
  type FirmValues,
  fieldsToSave,
  IDENTIFIERS,
  isDirty,
  isFirmField,
  isIdentifier,
  MAX_LENGTH,
  normalize,
  patchOf,
  reformat,
  valuesOf,
} from "./fields";

/** A text field (not an identifier) saves this long after the last keystroke (spec decision 8, as `SettingRow`). */
export const FIRM_DEBOUNCE_MS = 600;
/** « Enregistrement… » shows only for a save slower than this (general-ux.md §6.4). */
export const SAVING_VISIBLE_AFTER_MS = 400;
/** The counter shows from 80 % of the limit (#41). */
const COUNTER_FROM = 0.8;

export type FirmProfileFormVariant = "settings" | "onboarding";

export interface FirmProfileFormProps {
  /** The stored profile. A new one (a save, a refetch) refreshes every field the user has not changed. */
  profile: FirmProfile;
  /** `settings`: cards and autosave. `onboarding`: plain groups; values are reported through `onChange` (§9). */
  variant: FirmProfileFormVariant;
  /** Settings: saves a patch of the changed fields; resolves with the stored profile, rejects with the command's error. */
  onSave?: (patch: FirmProfilePatch) => Promise<FirmProfile>;
  /** Onboarding: the patch of every field that differs from `profile`, after each change. */
  onChange?: (patch: FirmProfilePatch) => void;
  /** Onboarding: the error of the last « Continuer »; a validation error shows under its field, which takes focus. */
  serverError?: unknown;
  /** Maintenance: every control is disabled. */
  disabled?: boolean;
}

/** A note under a field: held after a failed group save or by maintenance, or the conflict notice. */
type Note = "held" | "maintenance" | "conflict";
type Feedback = "saving" | "shown" | "fading";

const LABEL: Record<FirmField, MessageKey> = {
  name: "firm.field.name",
  bar: "firm.field.bar",
  address_line1: "firm.field.address_line1",
  address_line2: "firm.field.address_line2",
  postal_code: "firm.field.postal_code",
  city: "firm.field.city",
  siren: "firm.field.siren",
  siret: "firm.field.siret",
  vat_number: "firm.field.vat_number",
};

const HELP: Partial<Record<FirmField, MessageKey>> = {
  name: "firm.help.name",
  bar: "firm.help.bar",
  siren: "firm.help.siren",
  siret: "firm.help.siret",
  vat_number: "firm.help.vat_number",
};

const PLACEHOLDER: Record<FirmField, MessageKey> = {
  name: "firm.placeholder.name",
  bar: "firm.placeholder.bar",
  address_line1: "firm.placeholder.address_line1",
  address_line2: "firm.placeholder.address_line2",
  postal_code: "firm.placeholder.postal_code",
  city: "firm.placeholder.city",
  siren: "firm.placeholder.siren",
  siret: "firm.placeholder.siret",
  vat_number: "firm.placeholder.vat_number",
};

/** Control widths (design/README.md « Control widths »); every one clamps to the column. */
const WIDTH: Record<FirmField, string> = {
  name: "w-full",
  bar: "w-60",
  address_line1: "w-full",
  address_line2: "w-full",
  postal_code: "w-full",
  city: "w-full",
  siren: "w-40",
  siret: "w-56",
  vat_number: "w-56",
};

const ICON_14 = "size-[0.875rem] shrink-0";

/** What the fields need from the form, shared through a context-free prop bag. */
interface FieldHandlers {
  variant: FirmProfileFormVariant;
  disabled: boolean;
  notes: Partial<Record<FirmField, Note>>;
  feedback: Partial<Record<FirmField, Feedback>>;
  onEdit: (field: FirmField) => void;
  onCommit: (field: FirmField) => void;
  onRevert: (field: FirmField) => boolean;
  /** The field that has focus, or `null` once it loses it. */
  onFocusChange: (field: FirmField | null) => void;
}

function FeedbackSlot({ state }: { state: Feedback | undefined }) {
  if (!state) return null;
  const saving = state === "saving";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "etiquette inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-texte-secondaire transition-opacity duration-150 motion-reduce:transition-none",
        state === "fading" && "opacity-0",
      )}
    >
      {saving ? (
        <LoaderCircleIcon className={cn(ICON_14, "animate-spin motion-reduce:animate-none")} strokeWidth={1.5} />
      ) : (
        <CheckIcon className={cn(ICON_14, "text-statut-succes")} strokeWidth={1.5} />
      )}
      {t(saving ? "firm.saving" : "settings.saved")}
    </span>
  );
}

function HeldNote({ id, maintenance }: { id: string; maintenance: boolean }) {
  return (
    <p id={id} role="status" className="etiquette flex items-start gap-2 text-texte-secondaire">
      <CircleDashedIcon className={cn(ICON_14, "mt-0.5")} strokeWidth={1.5} aria-hidden="true" />
      <span>{t(maintenance ? "firm.held.maintenance" : "firm.held")}</span>
    </p>
  );
}

function ConflictNotice({ id, onRetry, disabled }: { id: string; onRetry: () => void; disabled: boolean }) {
  return (
    <div id={id} className="flex gap-2 rounded-(--rayon-petit) bg-statut-attention-fond px-2.5 py-2">
      <InfoIcon className={cn(ICON_14, "mt-0.5 text-statut-attention")} strokeWidth={1.5} aria-hidden="true" />
      <div className="min-w-0">
        <p role="alert" className="etiquette text-texte-principal">
          {t("error.conflict")}
        </p>
        <p className="etiquette flex flex-wrap gap-x-6 text-texte-secondaire">
          <span>{t("firm.conflict.held")}</span>
          <button
            type="button"
            disabled={disabled}
            onClick={onRetry}
            className="etiquette text-marque-primaire underline disabled:opacity-50"
          >
            {t("firm.conflict.retry")}
          </button>
        </p>
      </div>
    </div>
  );
}

/** The input (or, for the name, a 1–3 line auto-growing textarea) of one field. */
function FirmControl({ field, handlers, conflict }: { field: FirmField; handlers: FieldHandlers; conflict: boolean }) {
  const { control } = useFormContext<FirmValues>();
  const { field: rhf } = useController({ control, name: field });
  const attrs = useFieldControl();
  const area = useRef<HTMLTextAreaElement | null>(null);
  const max = MAX_LENGTH[field];
  const value = rhf.value;

  // The name grows to 3 lines, then scrolls (general-ux.md D12).
  // biome-ignore lint/correctness/useExhaustiveDependencies: resizes on each value change.
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    el.style.height = "auto";
    if (el.scrollHeight > 0) el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
  }, [value]);

  const onChange = (next: string, pasted: boolean) => {
    // Typing past the limit is blocked; a paste goes through and is flagged on save (#41).
    if (max !== undefined && next.length > max && next.length > value.length && !pasted) return;
    rhf.onChange(next);
    handlers.onEdit(field);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLElement>) => {
    if (event.key === "Enter") {
      // `↩` saves the field, never inserts a line break; in onboarding it is inert (a stray one must not skip the step).
      event.preventDefault();
      if (handlers.variant === "settings") handlers.onCommit(field);
    } else if (event.key === "Escape" && handlers.variant === "settings") {
      if (handlers.onRevert(field)) event.preventDefault();
    }
  };

  const onBlur = () => {
    handlers.onFocusChange(null);
    const formatted = reformat(field, rhf.value);
    if (formatted !== rhf.value) rhf.onChange(formatted);
    rhf.onBlur();
    if (handlers.variant === "settings") handlers.onCommit(field);
  };

  const shared = {
    ...attrs,
    name: rhf.name,
    value,
    disabled: handlers.disabled,
    placeholder: t(PLACEHOLDER[field]),
    autoComplete: "off",
    spellCheck: isIdentifier(field) ? false : undefined,
    onKeyDown,
    onFocus: () => handlers.onFocusChange(field),
    onBlur,
    className: cn(
      WIDTH[field],
      "max-w-full disabled:opacity-50 enabled:hover:bg-surface-survol",
      conflict && !attrs["aria-invalid"] && "border-statut-attention",
    ),
  };

  if (field === "name") {
    return (
      <Textarea
        {...shared}
        ref={(el) => {
          area.current = el;
          rhf.ref(el);
        }}
        rows={1}
        className={cn(shared.className, "h-auto max-h-[4.5rem] min-h-(--kit-champ-hauteur) resize-none py-2")}
        onChange={(e) =>
          onChange(
            e.target.value.replace(/[\r\n]+/g, " "),
            (e.nativeEvent as InputEvent).inputType === "insertFromPaste",
          )
        }
      />
    );
  }
  return (
    <Input
      {...shared}
      ref={rhf.ref}
      inputMode={field === "siren" || field === "siret" ? "numeric" : undefined}
      onChange={(e) => onChange(e.target.value, (e.nativeEvent as InputEvent).inputType === "insertFromPaste")}
    />
  );
}

function FirmTextField({ field, handlers }: { field: FirmField; handlers: FieldHandlers }) {
  const id = useId();
  const { control } = useFormContext<FirmValues>();
  const value = useWatch({ control, name: field });
  const note = handlers.variant === "settings" ? handlers.notes[field] : undefined;
  const noteId = `${id}-note`;
  const max = MAX_LENGTH[field];
  const help = HELP[field];
  const counter =
    max !== undefined && value.length >= max * COUNTER_FROM
      ? t("form.counter", { count: value.length, max })
      : undefined;
  return (
    <Field
      name={field}
      label={t(LABEL[field])}
      {...(help && { help: t(help) })}
      counter={counter}
      marker={false}
      alertError={handlers.variant === "settings"}
      labelAside={handlers.variant === "settings" ? <FeedbackSlot state={handlers.feedback[field]} /> : undefined}
      notes={
        note
          ? {
              ids: [noteId],
              content:
                note === "conflict" ? (
                  <ConflictNotice id={noteId} disabled={handlers.disabled} onRetry={() => handlers.onCommit(field)} />
                ) : (
                  <HeldNote id={noteId} maintenance={note === "maintenance"} />
                ),
            }
          : undefined
      }
    >
      <FirmControl field={field} handlers={handlers} conflict={note === "conflict"} />
    </Field>
  );
}

function CountryField() {
  return (
    <Field name="country" label={t("firm.field.country")} help={t("firm.help.country")} marker={false} readOnly>
      <CountryControl />
    </Field>
  );
}

function CountryControl() {
  const attrs = useFieldControl();
  return (
    <Input
      {...attrs}
      value={t("firm.country_value")}
      readOnly
      aria-readonly="true"
      className="w-60 max-w-full read-only:bg-surface-barre-laterale"
    />
  );
}

function FirmGroup({
  variant,
  title,
  description,
  children,
}: {
  variant: FirmProfileFormVariant;
  title: string;
  description?: string;
  children: ReactNode;
}) {
  const id = useId();
  const titleId = `${id}-title`;
  const descriptionId = `${id}-description`;
  const settings = variant === "settings";
  const descriptionNode = description && (
    <p id={descriptionId} className="corps text-texte-secondaire">
      {description}
    </p>
  );
  return (
    <section className={cn("flex flex-col", settings ? "gap-2" : "gap-4")}>
      {settings ? (
        <>
          <h2 id={titleId} className="legende text-texte-secondaire uppercase">
            {title}
          </h2>
          {descriptionNode}
        </>
      ) : (
        <div className="flex flex-col gap-1 border-b border-surface-separateur pb-2">
          <h2 id={titleId} className="corps-fort text-texte-principal">
            {title}
          </h2>
          {descriptionNode}
        </div>
      )}
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be the rounded card of the design. */}
      <div
        role="group"
        aria-labelledby={titleId}
        aria-describedby={description ? descriptionId : undefined}
        className={cn(
          "@container flex flex-col gap-4",
          settings && "rounded-(--rayon-moyen) border border-surface-bordure bg-surface-surface p-4",
        )}
      >
        {children}
      </div>
    </section>
  );
}

const errorOf = (err: unknown) => {
  if (isAppError(err)) return err;
  if (err instanceof Error && "error" in err && isAppError(err.error)) return err.error;
  return null;
};

/**
 * The firm's identity fields (name, barreau, address, SIREN, SIRET, VAT number), from a `FirmProfile`. It knows no
 * command: the settings variant reports each save through `onSave`, the onboarding one its values through `onChange`.
 */
export function FirmProfileForm({
  profile,
  variant,
  onSave,
  onChange,
  serverError,
  disabled = false,
}: FirmProfileFormProps) {
  const form = useForm<FirmValues>({ defaultValues: valuesOf(profile) });
  const { getValues, setValue, setError, clearErrors } = form;
  const announce = useAnnounce();
  const [notes, setNotes] = useState<Partial<Record<FirmField, Note>>>({});
  const [feedback, setFeedback] = useState<Partial<Record<FirmField, Feedback>>>({});
  const profileRef = useRef(profile);
  const disabledRef = useRef(disabled);
  disabledRef.current = disabled;
  /** The field being edited: a section switch by shortcut unmounts it with no blur, so the unmount saves it. */
  const focused = useRef<FirmField | null>(null);
  const debounces = useRef<Partial<Record<FirmField, ReturnType<typeof setTimeout>>>>({});
  const feedbackTimers = useRef<Partial<Record<FirmField, ReturnType<typeof setTimeout>[]>>>({});

  const setNote = (fields: readonly FirmField[], note: Note | null) =>
    setNotes((prev) => {
      const next = { ...prev };
      for (const f of fields) {
        if (note) next[f] = note;
        else delete next[f];
      }
      return next;
    });

  const setFeedbackOf = (field: FirmField, state: Feedback | null, timers: ReturnType<typeof setTimeout>[] = []) => {
    for (const timer of feedbackTimers.current[field] ?? []) clearTimeout(timer);
    feedbackTimers.current[field] = timers;
    setFeedback((prev) => {
      const next = { ...prev };
      if (state) next[field] = state;
      else delete next[field];
      return next;
    });
  };

  const showSaved = (field: FirmField) =>
    setFeedbackOf(field, "shown", [
      setTimeout(() => setFeedback((prev) => ({ ...prev, [field]: "fading" })), SAVED_VISIBLE_MS),
      setTimeout(() => setFeedbackOf(field, null), SAVED_VISIBLE_MS + SAVED_FADE_MS),
    ]);

  const cancelDebounce = (field: FirmField) => {
    clearTimeout(debounces.current[field]);
    delete debounces.current[field];
  };

  const commit = (field: FirmField) => {
    cancelDebounce(field);
    if (disabledRef.current || !onSave) return;
    const values = getValues();
    const max = MAX_LENGTH[field];
    // A pasted overflow is caught here, not sent (#41 « Ce champ ne peut pas dépasser … »).
    if (max !== undefined && normalize(field, values[field]).length > max) {
      setError(field, { type: "maxLength", message: t("form.too_long", { max }) });
      return;
    }
    const before = profileRef.current;
    const fields = fieldsToSave(field, values, before);
    if (fields.length === 0) return;
    const sent = patchOf(fields, values);
    /** The fields whose text is still the one sent (a newer keystroke makes its own save). */
    const unchanged = () => fields.filter((f) => normalize(f, getValues(f)) === sent[f]);

    const slow = setTimeout(() => {
      for (const f of unchanged()) setFeedbackOf(f, "saving");
    }, SAVING_VISIBLE_AFTER_MS);
    const settle = () => {
      clearTimeout(slow);
      for (const f of fields) setFeedback((prev) => dropSaving(prev, f));
    };

    onSave(sent).then(
      (stored) => {
        settle();
        // `profileRef` moves when the new profile renders (the effect below), so untouched fields refresh from it.
        const done = unchanged();
        for (const f of done) {
          setValue(f, display(f, stored[f]));
          clearErrors(f);
        }
        // The save passed the checks: the group's untouched fields are consistent again.
        const group = isIdentifier(field) ? IDENTIFIERS : [];
        for (const f of group) if (!isDirty(f, getValues(f), stored)) clearErrors(f);
        setNote([...done, ...group.filter((f) => !isDirty(f, getValues(f), stored))], null);
        if (stored.updated_at === before.updated_at || done.length === 0) return;
        for (const f of done) showSaved(f);
        const labels = done.map((f) => t(LABEL[f]));
        announce(
          labels.length === 1
            ? t("settings.saved_announce", { label: labels[0] as string })
            : t("firm.saved_announce_many", { labels: labels.join(", ") }),
        );
      },
      (err: unknown) => {
        settle();
        const error = errorOf(err);
        const pending = unchanged();
        if (error?.kind === "validation" && isFirmField(error.field)) {
          setError(error.field, { type: "server", message: t(validationMessageKey(error.key)) });
          setNote([error.field], null);
          setNote(
            pending.filter((f) => f !== error.field),
            "held",
          );
        } else if (error?.kind === "conflict") {
          const first = pending[0];
          if (first) setNote([first], "conflict");
        } else if (error?.kind === "maintenance") {
          setNote(pending, "maintenance");
        } else {
          const first = fields[0] as FirmField;
          setError(first, { type: "server", message: formatAppError(err) });
          setNote(
            pending.filter((f) => f !== first),
            "held",
          );
        }
      },
    );
  };

  // `commit` reads the latest render's state through refs; the unmount flush needs the latest one too.
  const commitRef = useRef(commit);
  commitRef.current = commit;

  const report = useCallback(() => {
    onChange?.(changedPatch(getValues(), profileRef.current));
  }, [onChange, getValues]);

  const onEdit = (field: FirmField) => {
    clearErrors(field);
    if (variant === "onboarding") return report();
    setFeedbackOf(field, null);
    cancelDebounce(field);
    if (!isIdentifier(field)) debounces.current[field] = setTimeout(() => commitRef.current(field), FIRM_DEBOUNCE_MS);
  };

  const onRevert = (field: FirmField): boolean => {
    const current = getValues(field);
    const stored = display(field, profileRef.current[field]);
    const touched = current !== stored || notes[field] !== undefined || form.getFieldState(field).invalid;
    if (!touched) return false;
    cancelDebounce(field);
    setValue(field, stored);
    clearErrors(field);
    setNote([field], null);
    return true;
  };

  // A new profile (a save, a refetch after a conflict or an `entity_changed`) refreshes the fields the user has not
  // changed; a changed one keeps its text, and loses its note if the stored value now equals it.
  useEffect(() => {
    const previous = profileRef.current;
    profileRef.current = profile;
    if (previous === profile) return;
    for (const f of FIRM_FIELDS) {
      if (!isDirty(f, getValues(f), previous)) setValue(f, display(f, profile[f]));
    }
    setNotes((prev) => {
      const next = { ...prev };
      for (const f of FIRM_FIELDS) if (next[f] && !isDirty(f, getValues(f), profile)) delete next[f];
      return next;
    });
    if (variant === "onboarding") report();
  }, [profile, getValues, setValue, variant, report]);

  // Maintenance: nothing pending is sent; errors and notices go; a typed value stays, held (general-ux.md §6.7).
  useEffect(() => {
    if (!disabled || variant !== "settings") return;
    for (const timer of Object.values(debounces.current)) clearTimeout(timer);
    debounces.current = {};
    clearErrors();
    const values = getValues();
    setNotes(
      Object.fromEntries(
        FIRM_FIELDS.filter((f) => isDirty(f, values[f], profileRef.current)).map((f) => [f, "maintenance" as Note]),
      ),
    );
    setFeedback({});
  }, [disabled, variant, clearErrors, getValues]);

  // Onboarding: the error of « Continuer » shows under its field, which takes focus; one at a time (§9).
  useEffect(() => {
    if (serverError === undefined || serverError === null) return;
    clearErrors();
    mapAppErrorToForm(serverError, form);
  }, [serverError, clearErrors, form]);

  // Leaving the section saves what waits for its debounce, and the focused field as its blur would (a section switch
  // by shortcut has no blur; an identifier has no debounce).
  useEffect(
    () => () => {
      const editing = focused.current;
      for (const f of FIRM_FIELDS) if (debounces.current[f] !== undefined || f === editing) commitRef.current(f);
      for (const timers of Object.values(feedbackTimers.current)) for (const timer of timers ?? []) clearTimeout(timer);
    },
    [],
  );

  const onFocusChange = (field: FirmField | null) => {
    focused.current = field;
  };

  const handlers: FieldHandlers = {
    variant,
    disabled,
    notes,
    feedback,
    onEdit,
    onCommit: commit,
    onRevert,
    onFocusChange,
  };
  const text = (field: FirmField) => <FirmTextField field={field} handlers={handlers} />;

  return (
    <FormProvider {...form}>
      <div className={cn("flex flex-col gap-6", variant === "onboarding" && "mx-auto w-full max-w-[480px]")}>
        {variant === "onboarding" && (
          <div className="flex flex-col gap-2">
            <h1 className="titre-page text-texte-principal">{t("firm.onboarding.title")}</h1>
            <p className="corps text-texte-secondaire">{t("firm.onboarding.intro")}</p>
          </div>
        )}
        <FirmGroup variant={variant} title={t("settings.general.group.firm")}>
          {text("name")}
          {text("bar")}
        </FirmGroup>
        <FirmGroup variant={variant} title={t("settings.general.group.address")}>
          {text("address_line1")}
          {text("address_line2")}
          {/* Postal code and city stack only when the card cannot hold 112 + 12 + 160 px (general-ux.md §2). */}
          <div className="flex gap-3 @max-[17.75rem]:flex-col">
            <div
              className={cn(
                "shrink-0 @max-[17.75rem]:w-full",
                variant === "settings" ? "w-32 @max-[22.5rem]:w-28" : "w-32",
              )}
            >
              {text("postal_code")}
            </div>
            <div className="min-w-40 flex-1">{text("city")}</div>
          </div>
          <CountryField />
        </FirmGroup>
        <FirmGroup
          variant={variant}
          title={t("settings.general.group.identifiers")}
          description={t("settings.general.group.identifiers.description")}
        >
          {text("siren")}
          {text("siret")}
          {text("vat_number")}
        </FirmGroup>
      </div>
    </FormProvider>
  );
}

function dropSaving(prev: Partial<Record<FirmField, Feedback>>, field: FirmField) {
  if (prev[field] !== "saving") return prev;
  const next = { ...prev };
  delete next[field];
  return next;
}
