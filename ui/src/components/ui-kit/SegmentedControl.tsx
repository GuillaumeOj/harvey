import type { LucideIcon } from "lucide-react";
import { RadioGroup, RadioGroupSegment } from "@/components/ui/radio-group";
import { ICON } from "@/lib/controlClasses";

export interface Segment<V extends string> {
  value: V;
  label: string;
  icon?: LucideIcon;
}

/** A choice between a few views of one page (clients-ux.md §2): a radio group, one Tab stop, the arrows choose at once. */
export function SegmentedControl<V extends string>({
  label,
  value,
  segments,
  onChange,
  disabled = false,
}: {
  label: string;
  value: V;
  segments: readonly Segment<V>[];
  onChange: (value: V) => void;
  /** Dimmed and inert, never `disabled`: a focused segment keeps the focus. */
  disabled?: boolean;
}) {
  return (
    <RadioGroup
      variant="segmented"
      orientation="horizontal"
      aria-label={label}
      value={value}
      aria-disabled={disabled || undefined}
      onValueChange={(next) => !disabled && onChange(next as V)}
      {...(disabled && { className: "opacity-50" })}
    >
      {segments.map(({ value: segment, label: text, icon: Icon }) => (
        <RadioGroupSegment key={segment} value={segment}>
          {Icon && <Icon className={ICON} aria-hidden="true" />}
          {text}
        </RadioGroupSegment>
      ))}
    </RadioGroup>
  );
}
