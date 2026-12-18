import * as SwitchPrimitive from "@radix-ui/react-switch";
import type * as React from "react";
import { cn } from "@/lib/utils";

// shadcn/ui `switch`, vendored: 32 × 18 track, 14 px knob, 2 px inset on both sides, all in rem so it scales with the
// text (design/README.md « Form kit »).
function Switch({ className, ...props }: React.ComponentProps<typeof SwitchPrimitive.Root>) {
  return (
    <SwitchPrimitive.Root
      data-slot="switch"
      className={cn(
        "peer inline-flex h-[1.125rem] w-[2rem] shrink-0 items-center rounded-full bg-input outline-none transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-solid focus-visible:outline-ring disabled:cursor-not-allowed disabled:opacity-50 data-[state=checked]:bg-primary",
        className,
      )}
      {...props}
    >
      <SwitchPrimitive.Thumb
        data-slot="switch-thumb"
        className="pointer-events-none block size-[0.875rem] rounded-full bg-card shadow-xs transition-transform data-[state=checked]:translate-x-[1rem] data-[state=unchecked]:translate-x-[0.125rem]"
      />
    </SwitchPrimitive.Root>
  );
}

export { Switch };
