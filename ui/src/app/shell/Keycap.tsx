import type { ReactNode } from "react";
import { cn } from "@/lib/utils";

/** One chord as a keycap (search trigger, help sheet). */
export function Keycap({ children, className }: { children: ReactNode; className?: string }) {
  return (
    <kbd
      className={cn(
        "corps-fort inline-flex h-5 shrink-0 items-center rounded-(--rayon-petit) bg-surface-separateur px-1.5 font-ui text-muted-foreground",
        className,
      )}
    >
      {children}
    </kbd>
  );
}
