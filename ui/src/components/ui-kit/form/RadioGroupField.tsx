import { type FieldValues, useController, useFormContext } from "react-hook-form";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { cn } from "@/lib/utils";
import { Field, type FieldBase, useFieldControl } from "./Field";
import type { SelectOption } from "./SelectField";

function RadioControl({
  name,
  options,
  orientation,
}: {
  name: string;
  options: readonly SelectOption[];
  orientation: "horizontal" | "vertical";
}) {
  const { control } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  const { id, disabled, readOnly, ...attrs } = useFieldControl();
  return (
    <RadioGroup
      id={id}
      name={field.name}
      value={typeof field.value === "string" ? field.value : ""}
      onValueChange={(next) => field.onChange(next)}
      onBlur={field.onBlur}
      orientation={orientation}
      disabled={disabled || readOnly}
      aria-invalid={attrs["aria-invalid"]}
      aria-describedby={attrs["aria-describedby"]}
      // The group forwards focus to its current radio (roving tabindex).
      ref={field.ref}
      className={cn(orientation === "horizontal" ? "flex-row gap-4" : "gap-1")}
    >
      {options.map((option) => (
        <div key={option.value} className="flex h-7 items-center gap-2">
          <RadioGroupItem id={`${id}-${option.value}`} value={option.value} />
          <Label htmlFor={`${id}-${option.value}`} className="corps font-normal">
            {option.label}
          </Label>
        </div>
      ))}
    </RadioGroup>
  );
}

/** One choice among a few, all visible: a `fieldset` whose `legend` is the label. */
export function RadioGroupField({
  options,
  orientation = "vertical",
  ...base
}: FieldBase & { options: readonly SelectOption[]; orientation?: "horizontal" | "vertical" }) {
  return (
    <Field {...base} layout="group">
      <RadioControl name={base.name} options={options} orientation={orientation} />
    </Field>
  );
}
