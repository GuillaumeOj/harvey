import { type FieldValues, useController, useFormContext } from "react-hook-form";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { ICON_SLOT } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { Field, type FieldBase, useFieldControl } from "./Field";
import type { SelectOption } from "./SelectField";

export interface RadioOption extends SelectOption {
  /** A line under the label, read as the radio's description. */
  help?: string | undefined;
  /** This option cannot be chosen: only its radio dims, so that a `help` giving the reason stays readable. */
  disabled?: boolean;
}

/**
 * The radios of a `RadioGroup` with their labels; also used outside a form. An option with a `help` line has no fixed
 * height, and its label and help are one click target. `dense`: no option has one, they are as high as their text.
 */
export function RadioOptions({
  id,
  options,
  itemClassName,
  dense = false,
}: {
  /** Prefix of the radios' ids. */
  id: string | undefined;
  options: readonly RadioOption[];
  itemClassName?: string | undefined;
  dense?: boolean;
}) {
  return options.map((option) => {
    const itemId = `${id}-${option.value}`;
    if (option.help === undefined && !dense) {
      return (
        <div key={option.value} className="flex h-7 items-center gap-2">
          <RadioGroupItem id={itemId} value={option.value} disabled={option.disabled} className={itemClassName} />
          <Label htmlFor={itemId} className="corps">
            {option.label}
          </Label>
        </div>
      );
    }
    return (
      <div key={option.value} className="flex items-start gap-2">
        <span className={ICON_SLOT}>
          <RadioGroupItem
            id={itemId}
            value={option.value}
            disabled={option.disabled}
            aria-labelledby={`${itemId}-label`}
            aria-describedby={option.help === undefined ? undefined : `${itemId}-help`}
            className={itemClassName}
          />
        </span>
        <label htmlFor={itemId} className="min-w-0 flex-1">
          <span id={`${itemId}-label`} className="corps block text-foreground">
            {option.label}
          </span>
          {option.help !== undefined && (
            <span id={`${itemId}-help`} className="mt-0.5 block text-[0.75rem]/[1rem] text-muted-foreground">
              {option.help}
            </span>
          )}
        </label>
      </div>
    );
  });
}

function RadioControl({
  name,
  options,
  orientation,
  fallback,
}: {
  name: string;
  options: readonly RadioOption[];
  orientation: "horizontal" | "vertical";
  fallback: string;
}) {
  const { control } = useFormContext<FieldValues>();
  const { field } = useController({ control, name });
  const { id, disabled, readOnly, ...attrs } = useFieldControl();
  return (
    <RadioGroup
      id={id}
      name={field.name}
      value={(typeof field.value === "string" && field.value) || fallback}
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
      {/* The radios never dim by themselves here: `Field` dims a disabled group, and a read-only one stays plain. */}
      <RadioOptions id={id} options={options} itemClassName="disabled:opacity-100" />
    </RadioGroup>
  );
}

/** One choice among a few, all visible: a `fieldset` whose `legend` is the label. */
export function RadioGroupField({
  options,
  orientation = "vertical",
  fallback = "",
  ...base
}: FieldBase & {
  options: readonly RadioOption[];
  orientation?: "horizontal" | "vertical";
  /** Shown as chosen while the form holds no value: a default that can change until the user picks. */
  fallback?: string;
}) {
  return (
    <Field {...base} layout="group">
      <RadioControl name={base.name} options={options} orientation={orientation} fallback={fallback} />
    </Field>
  );
}
