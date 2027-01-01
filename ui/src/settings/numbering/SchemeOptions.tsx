import { useId } from "react";
import { RadioGroup } from "@/components/ui/radio-group";
import { RadioOptions } from "@/components/ui-kit/form/RadioGroupField";
import { InlineError } from "@/components/ui-kit/InlineError";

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
  const errorId = (index: number) => `${id}-error-${index}`;
  return (
    <div className="min-w-0">
      <p id={id} className="corps-fort mb-2 text-foreground">
        {title}
      </p>
      <RadioGroup
        aria-labelledby={id}
        aria-describedby={errors.map((_, index) => errorId(index)).join(" ") || undefined}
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
      {errors.map((message, index) => (
        <InlineError key={message} id={errorId(index)} message={message} alert={false} className="mt-2" />
      ))}
    </div>
  );
}
