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
    <ListSelect
      name={name}
      options={offered.map((v) => ({
        value: v.id,
        content: <Chip color={v.color} label={v.label} inactive={!v.active} />,
      }))}
    />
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
