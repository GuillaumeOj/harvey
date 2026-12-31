import type * as React from "react";
import { cn } from "@/lib/utils";

/** The look of every single-line control of the form kit (kit-ux.md §6, design/README.md « Form kit »). */
export const CONTROL =
  "flex h-(--kit-champ-hauteur) w-full min-w-0 items-center gap-2 rounded-(--rayon-petit) border border-input bg-card px-3 corps text-foreground outline-none placeholder:text-muted-foreground focus-visible:outline-2 focus-visible:outline-solid focus-visible:outline-ring aria-invalid:border-destructive disabled:cursor-not-allowed";

/** Not in `CONTROL`: a `<button>` (the select trigger) always matches `:read-only`. */
const READ_ONLY = "read-only:border-transparent read-only:bg-muted";

// shadcn/ui `input`, vendored: token classes only.
function Input({ className, type = "text", ...props }: React.ComponentProps<"input">) {
  return <input type={type} data-slot="input" className={cn(CONTROL, READ_ONLY, className)} {...props} />;
}

function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea data-slot="textarea" className={cn(CONTROL, READ_ONLY, "h-auto min-h-30 py-2", className)} {...props} />
  );
}

export { Input, Textarea };
