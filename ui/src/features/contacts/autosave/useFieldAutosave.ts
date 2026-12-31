import { type KeyboardEvent, useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from "react";
import { acquireFieldAutosave, type FieldAutosaveConfig, type FieldState, register } from "./fieldAutosave";

export type FieldAutosaveOptions<R, F extends string> = FieldAutosaveConfig<R, F> & {
  /** The record, `scopeId(ref)`. */
  key: string;
  /** The cached record: untouched fields follow it. */
  record: R;
  /** Maintenance. */
  disabled?: boolean;
};

export type FieldBinding = FieldState & {
  onChange: (text: string) => void;
  onBlur: () => void;
  /** `↩` saves, `Échap` reverts, unless the control already used it (a combobox closing its list). */
  onKeyDown: (event: KeyboardEvent<HTMLElement>) => void;
  /** Saves at once (a select, a radio group). */
  commit: () => void;
  /** Writes over the change that raised the conflict notice. */
  retry: () => void;
  /** Back to the stored value: what was typed or refused goes. */
  revert: () => void;
};

/**
 * The autosave of a record's plain fields. Text the user has not been able to save stays with the record until the
 * page shows it again.
 */
export function useFieldAutosave<R, F extends string>({
  key,
  record,
  disabled = false,
  ...config
}: FieldAutosaveOptions<R, F>) {
  // The record and the callbacks are read at the key's change only; the effects below keep them current.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above.
  const controller = useMemo(() => acquireFieldAutosave(key, record, config), [key]);
  useLayoutEffect(() => {
    controller.config = config;
    controller.setRecord(record);
    controller.setDisabled(disabled);
  });
  useEffect(() => {
    register(key, controller);
    return controller.attach();
  }, [key, controller]);
  useSyncExternalStore(controller.subscribe, controller.getVersion);

  return {
    field(field: F): FieldBinding {
      return {
        ...controller.field(field, record),
        onChange: (text) => controller.change(field, text),
        onBlur: () => controller.blur(field),
        onKeyDown: (event) => {
          // `↩` and `Échap` of an input method belong to its composition.
          if (event.nativeEvent.isComposing) return;
          if (event.key === "Enter") {
            event.preventDefault();
            controller.commit(field);
          } else if (event.key === "Escape" && !event.defaultPrevented && controller.revert(field)) {
            event.preventDefault();
          }
        },
        commit: () => controller.commit(field),
        retry: () => controller.retry(field),
        revert: () => void controller.revert(field),
      };
    },
    flush: () => controller.flush(),
  };
}
