import type { RefColor } from "@/bindings";
import { cn } from "@/lib/utils";
import { LIST_PALETTE } from "./listPalette";

/** The colour of a list value, beside its label. */
export function StatusDot({ color }: { color: RefColor }) {
  return <span aria-hidden="true" className={cn("size-2 shrink-0 rounded-full", LIST_PALETTE[color].dot)} />;
}
