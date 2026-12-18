import * as CheckboxPrimitive from "@radix-ui/react-checkbox";
import { CheckIcon, MinusIcon } from "lucide-react";
import type * as React from "react";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

// shadcn/ui `checkbox`, vendored: 16 px box, 4 px radius, `check` / `minus` 12 px stroke 2 (design/README.md « Checkbox »).
function Checkbox({ className, ...props }: React.ComponentProps<typeof CheckboxPrimitive.Root>) {
  return (
    <CheckboxPrimitive.Root
      data-slot="checkbox"
      className={cn(
        "peer flex size-(--kit-case) shrink-0 items-center justify-center rounded-(--kit-case-rayon) border border-input bg-card text-primary-foreground outline-none disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:border-primary data-[state=indeterminate]:bg-primary",
        FOCUS_RING,
        className,
      )}
      {...props}
    >
      <CheckboxPrimitive.Indicator data-slot="checkbox-indicator" className="grid size-full place-items-center">
        {props.checked === "indeterminate" ? (
          <MinusIcon className="block size-3" size={12} strokeWidth={2} absoluteStrokeWidth aria-hidden="true" />
        ) : (
          <CheckIcon className="block size-3" size={12} strokeWidth={2} absoluteStrokeWidth aria-hidden="true" />
        )}
      </CheckboxPrimitive.Indicator>
    </CheckboxPrimitive.Root>
  );
}

export { Checkbox };
