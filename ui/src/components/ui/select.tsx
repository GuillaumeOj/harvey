import * as SelectPrimitive from "@radix-ui/react-select";
import { CheckIcon, ChevronDownIcon } from "lucide-react";
import type * as React from "react";
import { ICON } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";
import { CONTROL } from "./input";

// shadcn/ui `select`, vendored: the trigger is a form-kit control, the list a floating popover.
const Select = SelectPrimitive.Root;
const SelectValue = SelectPrimitive.Value;
const SelectGroup = SelectPrimitive.Group;

/** A group heading in the list: not selectable (design/README.md #44, « Statuts » / « Autres listes »). */
function SelectLabel({ className, ...props }: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn("legende px-2 pt-2 pb-1 text-muted-foreground uppercase", className)}
      {...props}
    />
  );
}

function SelectTrigger({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(
        CONTROL,
        "justify-between text-left data-[placeholder]:text-muted-foreground",
        // The chosen value's span can shrink, so that a long one is cut short.
        "[&>span]:min-w-0 [&>span]:overflow-hidden",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className={cn(ICON, "text-muted-foreground")} aria-hidden="true" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  position = "popper",
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-slot="select-content"
        position={position}
        sideOffset={4}
        className={cn(
          "relative z-50 max-h-72 min-w-(--radix-select-trigger-width) overflow-y-auto rounded-(--rayon-moyen) border border-border bg-popover p-1 text-popover-foreground shadow-flottant",
          className,
        )}
        {...props}
      >
        <SelectPrimitive.Viewport>{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

function SelectItem({ className, children, ...props }: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex h-8 w-full cursor-default items-center gap-2 rounded-(--rayon-petit) px-2 corps outline-none select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[highlighted]:bg-accent data-[highlighted]:text-accent-foreground",
        className,
      )}
      {...props}
    >
      <span className="flex min-w-0 flex-1 items-center gap-2">
        <SelectPrimitive.ItemText>
          {/* Radix copies these children into the trigger: the row is theirs, so both lay out alike. */}
          <span className="flex min-w-0 items-center gap-2">{children}</span>
        </SelectPrimitive.ItemText>
      </span>
      <SelectPrimitive.ItemIndicator>
        <CheckIcon className={cn(ICON, "text-primary")} aria-hidden="true" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

export { Select, SelectContent, SelectGroup, SelectItem, SelectLabel, SelectTrigger, SelectValue };
