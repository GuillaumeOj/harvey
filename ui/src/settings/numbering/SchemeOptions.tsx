import { useId } from "react";
import { RadioGroup } from "@/components/ui/radio-group";
import { RadioOptions } from "@/components/ui-kit/form/RadioGroupField";
import { FieldErrors } from "./FieldErrors";

/** One of the two radio groups of a custom format, its unavailable options with their reason (numbering-ux.md §2.3). */
export function SchemeOptions<T extends string>({
  title,
  options,
  value,
  errors,
  disabled,
  onChange,
}: {
  title: string;
  /** `needs`: what the pattern lacks for this option. */
  options: readonly { value: T; label: string; needs: string | undefined }[];
  value: T;
  errors: readonly string[];
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  const id = useId();
  return (
    <div className="min-w-0">
      <p id={id} className="corps-fort mb-2 text-foreground">
        {title}
      </p>
      <RadioGroup
        aria-labelledby={id}
        aria-describedby={errors.length > 0 ? `${id}-errors` : undefined}
        aria-invalid={errors.length > 0 || undefined}
        value={value}
        onValueChange={(next) => onChange(next as T)}
        disabled={disabled}
        className="gap-2"
      >
        <RadioOptions
          id={id}
          dense
          options={options.map(({ needs, ...option }) => {
            // The chosen option stays as it is when it becomes impossible: the server's error says so.
            const unavailable = option.value === value ? undefined : needs;
            return { ...option, help: unavailable, disabled: unavailable !== undefined };
          })}
        />
      </RadioGroup>
      <FieldErrors id={`${id}-errors`} errors={errors} className="mt-2" />
    </div>
  );
}
