/**
 * Autosave of the plain fields of one record (spec #58 decisions 5 to 7), without React: `useFieldAutosave` drives one
 * controller per record. The behaviour is that of `FirmProfileForm`, plus: a field whose stored value changed since
 * the user began to edit it is never saved over. A controller with unsaved text outlives its page and is flushed at
 * quit; it keeps everything in memory and logs nothing.
 */
import { registerFlushable } from "@/components/editor/autosave/registry";
import type { FieldNote } from "@/components/ui-kit/form/fieldNotes";
import { validationMessageKey } from "@/components/ui-kit/form/mapAppErrorToForm";
import type { SaveFeedbackState } from "@/components/ui-kit/form/SaveFeedback";
import {
  DEBOUNCE_MS,
  SAVED_FADE_MS,
  SAVED_VISIBLE_MS,
  SAVING_VISIBLE_AFTER_MS,
} from "@/components/ui-kit/form/saveTiming";
import { t } from "@/i18n";
import { appErrorOf, formatAppError } from "@/lib/errors";
import { ChangedElsewhere, isStale } from "../errors";
import { onForget } from "../gone";

export type { FieldNote };

export type FieldDefinitions<R, F extends string> = {
  /** Fields of one group are saved together, on blur or `↩` only; every field is in exactly one group. */
  groups: readonly (readonly F[])[];
  /** Fields alone in their group that are not saved while typing either. */
  onBlurOnly?: readonly F[];
  /** The stored value in canonical form, `""` for empty. */
  stored: (record: R, field: F) => string;
  /** What a text means once sent, comparable with `stored`. */
  normalize: (field: F, text: string) => string;
  /** How a canonical value shows. */
  display: (field: F, value: string) => string;
  /** A message for a text that must not be sent. */
  check?: (field: F, text: string) => string | undefined;
};

export type FieldAutosaveConfig<R, F extends string> = {
  fields: FieldDefinitions<R, F>;
  /**
   * Writes the canonical `values`. `guard` names those the given record no longer allows to write: call it on the
   * record the write is made against and throw `ChangedElsewhere` when it returns any. Resolves with the stored
   * record, `null` when there is no record any more.
   */
  save: (values: Partial<Record<F, string>>, guard: (current: R) => F[]) => Promise<R | null>;
  /** The fields a save has just stored a new value for. */
  onSaved?: (fields: F[]) => void;
};

/** A field the user has edited and that is not settled yet. */
type Edit = { text: string; base: string };

/** A message under a field; a `transient` one (storage busy) does not keep `flush` from sending the text again. */
type FieldError = { message: string; transient: boolean };

export type FieldState = {
  value: string;
  error: string | undefined;
  note: FieldNote | null;
  feedback: SaveFeedbackState | null;
};

export class FieldAutosave<R, F extends string> {
  config: FieldAutosaveConfig<R, F>;
  private record: R;
  /** The record last given by a caller; `record` may be newer, after a save. */
  private given: R;
  private disabled = false;
  private edits = new Map<F, Edit>();
  private errors = new Map<F, FieldError>();
  private notes = new Map<F, FieldNote>();
  private feedback = new Map<F, SaveFeedbackState>();
  private feedbackTimers = new Map<F, ReturnType<typeof setTimeout>[]>();
  private debounces = new Map<F, ReturnType<typeof setTimeout>>();
  /** The values in flight, per group index: one save at a time per group. */
  private saving = new Map<number, Partial<Record<F, string>>>();
  private again = new Set<number>();
  private waiters: (() => void)[] = [];
  private listeners = new Set<() => void>();
  private version = 0;
  private dropped = false;
  private attached = 0;
  private unregister: (() => void) | undefined;
  /** Called when nothing is left to keep and no page shows the record. */
  onIdle: (() => void) | undefined;

  constructor(record: R, config: FieldAutosaveConfig<R, F>) {
    this.record = record;
    this.given = record;
    this.config = config;
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getVersion = (): number => this.version;

  /** The state of a field, for a page rendered with `record`: the one last given may be from before a save. */
  field(field: F, record: R): FieldState {
    const { stored, display } = this.config.fields;
    const latest = record === this.given ? this.record : record;
    return {
      value: this.edits.get(field)?.text ?? display(field, stored(latest, field)),
      error: this.errors.get(field)?.message,
      note: this.notes.get(field) ?? null,
      feedback: this.feedback.get(field) ?? null,
    };
  }

  /** A page shows the record; returns the detach, which saves what is pending. */
  attach(): () => void {
    this.attached += 1;
    this.unregister ??= registerFlushable(this);
    return () => {
      this.attached -= 1;
      void this.flush();
      // With no page, nothing says when maintenance ends: a later flush tries, and the server refuses while it lasts.
      if (this.attached === 0) this.disabled = false;
      this.release();
    };
  }

  /**
   * A new stored record: untouched fields follow it, edited ones keep their text. The same one given again is not new:
   * after a save, a page may render once more with the record from before it.
   */
  setRecord(record: R): void {
    if (record === this.given) return;
    this.given = record;
    this.record = record;
    let changed = false;
    for (const [field, edit] of this.edits) {
      if (this.inFlight(field) !== undefined) continue;
      const stored = this.config.fields.stored(record, field);
      const mine = this.config.fields.normalize(field, edit.text);
      // Equal to the stored value, or typed back to what it was before another writer changed it: nothing of theirs.
      if (mine === stored) this.accept(field, edit, stored);
      else if (mine === edit.base && stored !== edit.base) this.clear(field);
      else continue;
      changed = true;
    }
    if (changed) this.emit();
  }

  /** Maintenance: nothing is sent; errors and notices go; a typed value stays, held. */
  setDisabled(disabled: boolean): void {
    if (disabled === this.disabled) return;
    this.disabled = disabled;
    if (!disabled) return;
    for (const field of [...this.debounces.keys()]) this.cancelDebounce(field);
    this.clearFeedback();
    this.errors.clear();
    this.notes.clear();
    for (const field of this.edits.keys()) if (this.isDirty(field)) this.notes.set(field, "maintenance");
    this.emit();
  }

  change(field: F, text: string): void {
    if (this.disabled || this.dropped) return;
    const edit = this.edits.get(field);
    const base = edit?.base ?? this.config.fields.stored(this.record, field);
    this.edits.set(field, { text, base });
    this.errors.delete(field);
    // Typed to what is stored: there is no conflict or held text left to point at.
    if (this.config.fields.normalize(field, text) === this.config.fields.stored(this.record, field)) {
      this.notes.delete(field);
    }
    this.setFeedback(field, null);
    this.cancelDebounce(field);
    const group = this.groupOf(field);
    this.clearGroupErrors(group);
    if (this.fieldsOf(group).length === 1 && !this.config.fields.onBlurOnly?.includes(field)) {
      this.debounces.set(
        field,
        setTimeout(() => this.commitGroup(group), DEBOUNCE_MS),
      );
    }
    this.emit();
  }

  /** `↩`, or a choice made at once (a select): saves the field's group. */
  commit(field: F): void {
    this.commitGroup(this.groupOf(field));
  }

  /** Blur: the text takes its display format, then the group is saved and what did not change is forgotten. */
  blur(field: F): void {
    const edit = this.edits.get(field);
    const { normalize, display } = this.config.fields;
    if (edit) edit.text = display(field, normalize(field, edit.text));
    const group = this.groupOf(field);
    // A conflict waits for its button, which a click reaches after this blur: a save refused meanwhile would undo it.
    if (this.hasConflict(group)) this.holdUnsent(group);
    else this.commitGroup(group);
    if (edit && !this.saving.has(group) && !this.isDirty(field) && !this.notes.has(field) && !this.errors.has(field)) {
      this.clear(field);
    }
    this.emit();
  }

  /** `Échap`: back to the stored value. `false` when there was nothing to revert. */
  revert(field: F): boolean {
    if (!this.edits.has(field) && !this.errors.has(field) && !this.notes.has(field)) return false;
    this.cancelDebounce(field);
    this.clear(field);
    this.clearGroupErrors(this.groupOf(field));
    this.emit();
    this.release();
    return true;
  }

  /** The explicit overwrite after a conflict notice: what is stored now becomes what the user edits. */
  retry(field: F): void {
    const group = this.groupOf(field);
    for (const f of this.fieldsOf(group)) {
      const edit = this.edits.get(f);
      if (!edit || (this.notes.get(f) !== "conflict" && f !== field)) continue;
      edit.base = this.config.fields.stored(this.record, f);
      this.notes.delete(f);
    }
    this.commitGroup(group);
    this.emit();
  }

  /**
   * Saves every pending group and resolves when nothing is in flight. A group with a refused or conflicting field is
   * never sent by this: it waits for the user. A save that failed because storage was busy is tried again.
   */
  flush(): Promise<void> {
    this.config.fields.groups.forEach((fields, group) => {
      const waits = (f: F) => this.errors.get(f)?.transient === false || this.notes.get(f) === "conflict";
      if (!fields.some(waits)) this.commitGroup(group);
    });
    return this.idle();
  }

  /** Resolves when nothing is in flight, nor asked for behind what is. Sends nothing by itself. */
  idle(): Promise<void> {
    if (this.saving.size === 0) return Promise.resolve();
    return new Promise((resolve) => this.waiters.push(resolve));
  }

  /** The record is gone: everything held is forgotten. */
  drop(): void {
    this.dropped = true;
    for (const field of [...this.debounces.keys()]) this.cancelDebounce(field);
    this.clearFeedback();
    this.edits.clear();
    this.errors.clear();
    this.notes.clear();
    this.again.clear();
    this.emit();
    this.forgetController();
  }

  // ---- Saving ------------------------------------------------------------------------------------------------

  private commitGroup(group: number): void {
    const fields = this.fieldsOf(group);
    for (const field of fields) this.cancelDebounce(field);
    if (this.disabled || this.dropped) return;
    if (this.saving.has(group)) {
      this.again.add(group);
      return;
    }
    const { normalize, check, stored } = this.config.fields;
    const values: Partial<Record<F, string>> = {};
    const bases = new Map<F, string>();
    let invalid = false;
    for (const field of fields) {
      const edit = this.edits.get(field);
      if (!edit || !this.isDirty(field)) continue;
      const message = check?.(field, edit.text);
      if (message !== undefined) {
        this.errors.set(field, { message, transient: false });
        invalid = true;
      }
      values[field] = normalize(field, edit.text);
      bases.set(field, edit.base);
    }
    const sent = [...bases.keys()];
    if (invalid) {
      this.emit();
      return;
    }
    if (sent.length === 0) return;

    this.saving.set(group, values);
    const slow = setTimeout(() => {
      for (const f of sent) if (this.stillSent(f, values)) this.setFeedback(f, "saving");
      this.emit();
    }, SAVING_VISIBLE_AFTER_MS);
    const settle = () => {
      clearTimeout(slow);
      this.saving.delete(group);
      for (const f of sent) if (this.feedback.get(f) === "saving") this.setFeedback(f, null);
    };
    const before = this.record;
    const guard = (current: R): F[] =>
      sent.filter((f) => {
        const now = stored(current, f);
        return now !== bases.get(f) && now !== values[f];
      });

    this.config.save(values, guard).then(
      (record) => {
        settle();
        if (record !== null) this.saved(sent, values, before, record);
        this.settled(group);
      },
      (error: unknown) => {
        settle();
        this.failed(sent, values, error);
        this.settled(group);
      },
    );
  }

  private saved(sent: F[], values: Partial<Record<F, string>>, before: R, record: R): void {
    if (this.dropped) return;
    this.record = record;
    const { stored } = this.config.fields;
    const done: F[] = [];
    for (const field of sent) {
      const edit = this.edits.get(field);
      if (!edit) continue;
      if (this.stillSent(field, values)) {
        this.accept(field, edit, stored(record, field));
        done.push(field);
      } else {
        // Typed on meanwhile: what was just stored is what the user now edits.
        edit.base = stored(record, field);
      }
    }
    this.clearGroupErrors(this.groupOf(sent[0] as F));
    const moved = done.filter((f) => stored(before, f) !== stored(record, f));
    for (const field of moved) this.showSaved(field);
    if (moved.length > 0) this.config.onSaved?.(moved);
  }

  private failed(sent: F[], values: Partial<Record<F, string>>, error: unknown): void {
    if (this.dropped) return;
    const appError = appErrorOf(error);
    const pending = sent.filter((f) => this.stillSent(f, values));
    const note = (fields: F[], kind: FieldNote) => {
      for (const f of fields) this.notes.set(f, kind);
    };
    const hold = (culprit: F) => {
      for (const f of pending) if (f !== culprit) this.notes.set(f, "held");
      this.notes.delete(culprit);
    };
    if (appError?.kind === "not_found") {
      this.drop();
      return;
    }
    // Everything sent was retyped meanwhile: the newer text makes its own save, which answers for itself.
    const [first] = pending;
    if (first === undefined) return;
    // A validation error goes under the field it names, sent or not: the group is checked as a whole.
    const named =
      appError?.kind === "validation"
        ? this.fieldsOf(this.groupOf(first)).find((f) => f === appError.field)
        : undefined;
    if (appError?.kind === "maintenance") {
      note(pending, "maintenance");
    } else if (isStale(error) || error instanceof ChangedElsewhere) {
      const changed =
        error instanceof ChangedElsewhere ? pending.filter((f) => error.fields.includes(f)) : pending.slice(0, 1);
      note(changed, "conflict");
      note(
        pending.filter((f) => !changed.includes(f)),
        "held",
      );
    } else if (appError?.kind === "validation" && named !== undefined) {
      // Retyped meanwhile: the error is about the old text.
      if (sent.includes(named) && !pending.includes(named)) return;
      this.errors.set(named, { message: t(validationMessageKey(appError.key)), transient: false });
      hold(named);
    } else {
      this.errors.set(first, { message: formatAppError(error), transient: appError?.kind === "storage" });
      hold(first);
    }
  }

  private settled(group: number): void {
    const again = this.again.delete(group);
    // A save asked for meanwhile now waits behind a conflict: what it would have sent says so.
    const conflicted = again && this.hasConflict(group);
    if (conflicted) this.holdUnsent(group);
    this.emit();
    // A newer keystroke waits for its own debounce; a refused one waits for the user.
    if (again && !conflicted && !this.fieldsOf(group).some((f) => this.debounces.has(f) || this.errors.has(f))) {
      this.commitGroup(group);
    }
    if (this.saving.size > 0) return;
    const waiters = this.waiters;
    this.waiters = [];
    for (const resolve of waiters) resolve();
    this.release();
  }

  // ---- Plumbing ----------------------------------------------------------------------------------------------

  private groupOf(field: F): number {
    return this.config.fields.groups.findIndex((fields) => fields.includes(field));
  }

  private fieldsOf(group: number): readonly F[] {
    return this.config.fields.groups[group] ?? [];
  }

  private hasConflict(group: number): boolean {
    return this.fieldsOf(group).some((f) => this.notes.get(f) === "conflict");
  }

  /** Typed beside a conflict: it goes with that notice's button, and says until then that it is not stored. */
  private holdUnsent(group: number): void {
    for (const f of this.fieldsOf(group)) if (this.isDirty(f) && !this.notes.has(f)) this.notes.set(f, "held");
  }

  private inFlight(field: F): string | undefined {
    return this.saving.get(this.groupOf(field))?.[field];
  }

  private isDirty(field: F): boolean {
    const edit = this.edits.get(field);
    if (!edit) return false;
    const { normalize, stored } = this.config.fields;
    const mine = normalize(field, edit.text);
    if (mine === stored(this.record, field)) return false;
    // Typed, then typed back: nothing of the user's to send.
    return mine !== edit.base;
  }

  private stillSent(field: F, values: Partial<Record<F, string>>): boolean {
    const edit = this.edits.get(field);
    return edit !== undefined && this.config.fields.normalize(field, edit.text) === values[field];
  }

  private clear(field: F): void {
    this.edits.delete(field);
    this.errors.delete(field);
    this.notes.delete(field);
  }

  /**
   * `edit` means what is stored: it is forgotten, unless it ends in a space, the start of the next word, which stays
   * until the blur.
   */
  private accept(field: F, edit: Edit, stored: string): void {
    if (edit.text.trimEnd() === edit.text) {
      this.clear(field);
      return;
    }
    edit.base = stored;
    this.errors.delete(field);
    this.notes.delete(field);
  }

  /** Drops the errors of the group's fields that have nothing to send: the values they were about have moved on. */
  private clearGroupErrors(group: number): void {
    for (const field of this.fieldsOf(group)) if (!this.isDirty(field)) this.errors.delete(field);
  }

  private cancelDebounce(field: F): void {
    clearTimeout(this.debounces.get(field));
    this.debounces.delete(field);
  }

  private clearFeedback(): void {
    for (const field of [...this.feedback.keys()]) this.setFeedback(field, null);
  }

  /** Leaves `flushAll` and the registry. */
  private forgetController(): void {
    this.unregister?.();
    this.unregister = undefined;
    this.onIdle?.();
  }

  private setFeedback(field: F, state: SaveFeedbackState | null, timers: ReturnType<typeof setTimeout>[] = []): void {
    for (const timer of this.feedbackTimers.get(field) ?? []) clearTimeout(timer);
    this.feedbackTimers.set(field, timers);
    if (state === null) this.feedback.delete(field);
    else this.feedback.set(field, state);
  }

  private showSaved(field: F): void {
    const set = (state: SaveFeedbackState) => {
      this.feedback.set(field, state);
      this.emit();
    };
    this.setFeedback(field, "shown", [
      setTimeout(() => set("fading"), SAVED_VISIBLE_MS),
      setTimeout(() => {
        this.setFeedback(field, null);
        this.emit();
      }, SAVED_VISIBLE_MS + SAVED_FADE_MS),
    ]);
  }

  /** Forgets the controller once no page shows it and it holds nothing unsaved. */
  private release(): void {
    if (this.attached > 0 || this.saving.size > 0) return;
    const unsaved = [...this.edits.keys()].some((f) => this.isDirty(f) || this.errors.has(f) || this.notes.has(f));
    if (unsaved) return;
    this.clearFeedback();
    this.edits.clear();
    this.forgetController();
  }

  private emit(): void {
    this.version += 1;
    for (const listener of this.listeners) listener();
  }
}

// ---- One controller per record --------------------------------------------------------------------------------

const controllers = new Map<string, FieldAutosave<never, string>>();

/** The controller of `key`: the one still holding text for this record when there is one. */
export function acquireFieldAutosave<R, F extends string>(
  key: string,
  record: R,
  config: FieldAutosaveConfig<R, F>,
): FieldAutosave<R, F> {
  const existing = controllers.get(key) as unknown as FieldAutosave<R, F> | undefined;
  if (existing) return existing;
  const controller = new FieldAutosave(record, config);
  register(key, controller);
  return controller;
}

/** Keeps `controller` as the one of `key` (again after StrictMode's unmount and remount, idle in between). */
export function register<R, F extends string>(key: string, controller: FieldAutosave<R, F>): void {
  controllers.set(key, controller as unknown as FieldAutosave<never, string>);
  controller.onIdle = () => {
    if (controllers.get(key) === (controller as unknown)) controllers.delete(key);
  };
}

/** Once the saves of the fields of `key` have ended, those asked for meanwhile included. */
export const fieldsIdle = async (key: string): Promise<void> => controllers.get(key)?.idle();

/** Another write has just stored `fields`: what was typed or refused in them before it goes. */
export function revertFields(key: string, fields: readonly string[]): void {
  for (const field of fields) controllers.get(key)?.revert(field);
}

onForget((key) => {
  controllers.get(key)?.drop();
});

/** For tests: how many records hold a controller. */
export const fieldAutosaveCount = (): number => controllers.size;

/** For tests: forgets every controller. */
export function resetFieldAutosaves(): void {
  for (const controller of [...controllers.values()]) controller.drop();
}
