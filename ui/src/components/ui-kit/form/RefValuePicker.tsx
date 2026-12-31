import { useEffect } from "react";
import { type FieldValues, useController, useFormContext } from "react-hook-form";
import type { RefColor, RefValue } from "@/bindings";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { LIST_PALETTE } from "../listPalette";
import { Field, type FieldBase } from "./Field";
import { ListSelect } from "./SelectField";

/** The colour dot and the label of a list value; a deactivated one says so. */
function Chip({ color, label, inactive }: { color: RefColor; label: string; inactive: boolean }) {
  return (
    <>
      <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", LIST_PALETTE[color].dot)} />
      <span className="truncate">{label}</span>
      {inactive && (
        <>
          {/* Not drawn in the flex row: it keeps the two words apart for a screen reader. */}{" "}
          <span className="shrink-0 text-muted-foreground italic">{t("form.inactive")}</span>
        </>
      )}
    </>
  );
}

/** What a list offers: deactivated values are hidden unless they are the current one, selectable until changed away. */
export const refOptions = (values: readonly Pick<RefValue, "id" | "label" | "color" | "active">[], current: string) =>
  values
    .filter((v) => v.active || v.id === current)
    .map((v) => ({ value: v.id, content: <Chip color={v.color} label={v.label} inactive={!v.active} /> }));

function PickerControl({
  name,
  values,
  preselectDefault,
  clearable,
}: {
  name: string;
  values: readonly RefValue[];
  preselectDefault: boolean;
  clearable: boolean;
}) {
  const { control, resetField } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  const current = typeof field.value === "string" ? field.value : "";
  const defaultId = values.find((v) => v.is_default && v.active)?.id;

  // A new record starts on the list's default; it is a default, not an edit, so the form stays pristine.
  const empty = current === "";
  useEffect(() => {
    if (preselectDefault && empty && defaultId !== undefined) resetField(name, { defaultValue: defaultId });
  }, [preselectDefault, empty, defaultId, name, resetField]);

  return <ListSelect name={name} options={refOptions(values, current)} clearable={clearable} />;
}

/** A reference-list value with its colour chip; the form holds the value's id, `""` for none. */
export function RefValuePicker({
  values,
  preselectDefault = false,
  clearable = false,
  ...base
}: FieldBase & {
  values: readonly RefValue[];
  preselectDefault?: boolean;
  /** « Non renseigné » comes first, to take a choice back. */
  clearable?: boolean;
}) {
  return (
    <Field {...base}>
      <PickerControl name={base.name} values={values} preselectDefault={preselectDefault} clearable={clearable} />
    </Field>
  );
}
