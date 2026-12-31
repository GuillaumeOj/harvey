import { cn } from "@/lib/utils";

const WIDTHS = ["w-[13.75rem]", "w-[8.75rem]", "w-[11.25rem]", "w-[7.5rem]"];

/** Grey bars in place of `count` rows. */
export function SkeletonRows({ count }: { count: number }) {
  return (
    <div aria-hidden="true" className="flex flex-col gap-1 px-4 py-2">
      {Array.from({ length: count }, (_, row) => (
        // biome-ignore lint/suspicious/noArrayIndexKey: identical static rows.
        <div key={row} className="flex h-9 items-center gap-[5.5rem]">
          <div className="h-3 w-24 rounded-full bg-surface-separateur" />
          <div className={cn("h-3 rounded-full bg-surface-separateur", WIDTHS[row % WIDTHS.length])} />
        </div>
      ))}
    </div>
  );
}
