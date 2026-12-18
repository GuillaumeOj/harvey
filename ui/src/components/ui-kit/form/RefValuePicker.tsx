import { useEffect } from "react";
import { type FieldValues, useController, useFormContext } from "react-hook-form";
import type { RefColor, RefValue } from "@/bindings";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { LIST_PALETTE } from "../listPalette";
import { Field, type FieldBase, useFieldControl } from "./Field";

/** The colour dot and the label of a list value; a deactivated one says so. */
function Chip({ color, label, inactive }: { color: RefColor; label: string; inactive: boolean }) {
  return (
    <>
      <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", LIST_PALETTE[color].dot)} />
      <span className="truncate">{label}</span>
      {inactive && <span className="shrink-0 text-muted-foreground italic">{t("form.inactive")}</span>}
    </>
  );
}

function PickerControl({
  name,
  values,
  preselectDefault,
}: {
  name: string;
  values: readonly RefValue[];
  preselectDefault: boolean;
}) {
  const { control, resetField } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  const { id, disabled, readOnly, ...attrs } = useFieldControl();
  const current = typeof field.value === "string" ? field.value : "";
  const defaultId = values.find((v) => v.is_default && v.active)?.id;

  // A new record starts on the list's default; it is a default, not an edit, so the form stays pristine.
  const empty = current === "";
  useEffect(() => {
    if (preselectDefault && empty && defaultId !== undefined) resetField(name, { defaultValue: defaultId });
  }, [preselectDefault, empty, defaultId, name, resetField]);

  // Deactivated values are hidden unless they are the current one, which stays selectable until changed away.
  const offered = values.filter((v) => v.active || v.id === current);
  return (
    <Select
      value={current}
      onValueChange={(next) => field.onChange(next)}
      disabled={disabled || readOnly || offered.length === 0}
      name={field.name}
    >
      <SelectTrigger
        id={id}
        ref={field.ref}
        onBlur={field.onBlur}
        aria-invalid={attrs["aria-invalid"]}
        aria-required={attrs["aria-required"]}
        aria-describedby={attrs["aria-describedby"]}
        className={readOnly ? "[&>svg]:hidden" : undefined}
      >
        <SelectValue placeholder={offered.length === 0 ? t("form.select.empty") : t("form.select.placeholder")} />
      </SelectTrigger>
      <SelectContent>
        {offered.map((v) => (
          <SelectItem key={v.id} value={v.id}>
            <Chip color={v.color} label={v.label} inactive={!v.active} />
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** A reference-list value with its colour chip; the form holds the value's id. */
export function RefValuePicker({
  values,
  preselectDefault = false,
  ...base
}: FieldBase & { values: readonly RefValue[]; preselectDefault?: boolean }) {
  return (
    <Field {...base}>
      <PickerControl name={base.name} values={values} preselectDefault={preselectDefault} />
    </Field>
  );
}
