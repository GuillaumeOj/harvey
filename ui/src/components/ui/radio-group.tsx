import * as RadioGroupPrimitive from "@radix-ui/react-radio-group";
import type * as React from "react";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

const VARIANTS = {
  radios: "flex flex-col gap-1",
  // The focus ring goes around the whole box, not around a segment.
  segmented:
    "inline-flex h-(--coque-controle) shrink-0 items-stretch gap-0.5 rounded-(--rayon-petit) border border-input bg-card p-[3px] has-focus-visible:outline-2 has-focus-visible:outline-ring has-focus-visible:outline-solid",
} as const;

// shadcn/ui `radio-group`, vendored: 16 px radio, 6 px dot; or the segments of one box.
function RadioGroup({
  className,
  variant = "radios",
  ...props
}: React.ComponentProps<typeof RadioGroupPrimitive.Root> & { variant?: keyof typeof VARIANTS }) {
  return <RadioGroupPrimitive.Root data-slot="radio-group" className={cn(VARIANTS[variant], className)} {...props} />;
}

function RadioGroupItem({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-item"
      className={cn(
        "flex size-(--kit-case) shrink-0 items-center justify-center rounded-full border border-input bg-card outline-none disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary",
        FOCUS_RING,
        className,
      )}
      {...props}
    >
      <RadioGroupPrimitive.Indicator
        data-slot="radio-group-indicator"
        className="block size-1.5 rounded-full bg-primary-foreground"
      />
    </RadioGroupPrimitive.Item>
  );
}

/** One segment of a `segmented` group: a radio drawn as its icon and label, filled when chosen. */
function RadioGroupSegment({ className, ...props }: React.ComponentProps<typeof RadioGroupPrimitive.Item>) {
  return (
    <RadioGroupPrimitive.Item
      data-slot="radio-group-segment"
      className={cn(
        "corps inline-flex items-center gap-2 rounded-[calc(var(--rayon-petit)-2px)] px-2 text-muted-foreground outline-none hover:text-foreground data-[state=checked]:bg-accent data-[state=checked]:text-accent-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { RadioGroup, RadioGroupItem, RadioGroupSegment };
