import { type FieldValues, useController, useFormContext } from "react-hook-form";
import { Switch } from "@/components/ui/switch";
import { Field, type FieldBase, useFieldControl } from "./Field";

function ToggleControl({ name }: { name: string }) {
  const { control } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  const { id, disabled, readOnly, ...attrs } = useFieldControl();
  return (
    <Switch
      id={id}
      ref={field.ref}
      name={field.name}
      checked={field.value === true}
      onCheckedChange={(checked) => field.onChange(checked)}
      onBlur={field.onBlur}
      disabled={disabled || readOnly}
      aria-invalid={attrs["aria-invalid"]}
      aria-describedby={attrs["aria-describedby"]}
    />
  );
}

/** A switch with its label on its right; always has a value, so no « (facultatif) ». */
export function ToggleField(base: FieldBase) {
  return (
    <Field {...base} layout="inline" marker={false}>
      <ToggleControl name={base.name} />
    </Field>
  );
}
