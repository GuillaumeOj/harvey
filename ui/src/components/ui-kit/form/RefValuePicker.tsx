import { useEffect } from "react";
import { type FieldValues, useController, useFormContext } from "react-hook-form";
import type { RefColor, RefValue } from "@/bindings";
import { t } from "@/i18n";
import { StatusDot } from "../StatusDot";
import { Field, type FieldBase } from "./Field";
import { ListSelect } from "./SelectField";

/** The label of a list value, after its colour dot when it has one; a deactivated one says so. */
function Chip({ color, label, inactive }: { color: RefColor | null; label: string; inactive: boolean }) {
  return (
    <>
      {color && <StatusDot color={color} />}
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

/**
 * What a list offers: deactivated values are hidden unless they are the current one, selectable until changed away.
 * `dot: false` for a list whose colours say nothing here.
 */
export const refOptions = (
  values: readonly Pick<RefValue, "id" | "label" | "color" | "active">[],
  current: string,
  { dot = true }: { dot?: boolean } = {},
) =>
  values
    .filter((v) => v.active || v.id === current)
    .map((v) => ({ value: v.id, content: <Chip color={dot ? v.color : null} label={v.label} inactive={!v.active} /> }));

function PickerControl({
  name,
  values,
  preselectDefault,
  clearable,
  dot,
}: {
  name: string;
  values: readonly RefValue[];
  preselectDefault: boolean;
  clearable: boolean;
  dot: boolean;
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

  return <ListSelect name={name} options={refOptions(values, current, { dot })} clearable={clearable} />;
}

/** A reference-list value with its colour chip; the form holds the value's id, `""` for none. */
export function RefValuePicker({
  values,
  preselectDefault = false,
  clearable = false,
  dot = true,
  ...base
}: FieldBase & {
  values: readonly RefValue[];
  preselectDefault?: boolean;
  /** « Non renseigné » comes first, to take a choice back. */
  clearable?: boolean;
  /** `false`: the labels alone, without their colour dot. */
  dot?: boolean;
}) {
  return (
    <Field {...base}>
      <PickerControl
        name={base.name}
        values={values}
        preselectDefault={preselectDefault}
        clearable={clearable}
        dot={dot}
      />
    </Field>
  );
}
