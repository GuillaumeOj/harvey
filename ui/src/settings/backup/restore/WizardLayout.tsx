import { LoaderCircleIcon, type LucideIcon } from "lucide-react";
import { type ComponentProps, type ReactNode, useLayoutEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import { DialogTitle } from "@/components/ui/dialog";
import {
  DESTRUCTIVE_BUTTON,
  GHOST_BUTTON,
  PRIMARY_BUTTON,
  SECONDARY_BUTTON,
  WRAPPING_BUTTON,
} from "@/components/ui-kit/buttons";
import { t } from "@/i18n";
import { FOCUS_RING, ICON } from "@/lib/controlClasses";
import { useLostFocus } from "@/lib/focus";
import { cn } from "@/lib/utils";
import { useCuts } from "../KeyModal";

const LOOKS = {
  primary: PRIMARY_BUTTON,
  secondary: SECONDARY_BUTTON,
  destructive: DESTRUCTIVE_BUTTON,
  ghost: GHOST_BUTTON,
};

/** A button of the footer. `busy`: it runs; `inert`: something else does. Both keep the focus. */
export function WizardButton({
  look,
  busy = false,
  inert = false,
  children,
  onClick,
  ...props
}: Omit<ComponentProps<typeof Button>, "onClick"> & {
  look: keyof typeof LOOKS;
  busy?: boolean;
  inert?: boolean;
  onClick: () => void;
}) {
  const off = busy || inert;
  return (
    <Button
      variant={look === "secondary" ? "outline" : look === "ghost" ? "ghost" : "default"}
      className={cn(
        LOOKS[look],
        WRAPPING_BUTTON,
        // Between words only, whatever the dialog says.
        "wrap-normal",
        inert && "aria-disabled:opacity-50",
        busy && "aria-disabled:opacity-100",
      )}
      aria-disabled={off || undefined}
      aria-busy={busy || undefined}
      onClick={() => off || onClick()}
      {...props}
    >
      {busy && (
        <LoaderCircleIcon
          className={cn(ICON, "animate-spin motion-reduce:animate-none")}
          strokeWidth={1.5}
          aria-hidden="true"
        />
      )}
      {children}
    </Button>
  );
}

export function CancelButton(props: { onClick: () => void; "data-initial-focus"?: boolean }) {
  return (
    <WizardButton look="secondary" {...props}>
      {t("confirm.cancel")}
    </WizardButton>
  );
}

/**
 * One step of the wizard (backup-ux.md §8.1): the title and the footer stay, the body scrolls. In a narrow dialog
 * (larger text) the title scrolls with the body, or one line of it would be left. The step takes the focus when it
 * comes: on `[data-initial-focus]` if it has one, else on its title.
 */
export function WizardLayout({
  title,
  icon: Icon,
  iconClassName,
  alert = false,
  tall = false,
  children,
  start,
  note,
  actions,
  onEnter,
}: {
  title: string;
  icon?: LucideIcon;
  iconClassName?: string;
  /** Read at once: an error. */
  alert?: boolean;
  /** Keeps the height of the list, whatever is loaded of it. */
  tall?: boolean;
  children: ReactNode;
  /** The way back, at the left of the footer. */
  start?: ReactNode;
  /** Above the buttons, always in view. */
  note?: ReactNode;
  actions?: ReactNode;
  /** `↩` outside a button. */
  onEnter?: (() => void) | undefined;
}) {
  const { ref, cuts, measure } = useCuts();
  const root = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const lostFocus = useLostFocus(root);
  useLayoutEffect(() => {
    (root.current?.querySelector<HTMLElement>("[data-initial-focus]") ?? titleRef.current)?.focus();
  }, []);
  // The focused control went away (« Réessayer » of the list).
  useLayoutEffect(() => {
    if (lostFocus()) titleRef.current?.focus();
  });

  return (
    // biome-ignore lint/a11y/noStaticElementInteractions: `↩` is a shortcut to the main button, which is in the footer.
    <div
      ref={root}
      className={cn(
        "@container flex min-h-0 flex-col overflow-hidden rounded-[calc(var(--rayon-grand)-1px)]",
        tall && "h-[28rem]",
      )}
      // A key held down from the step before: it would press what has the focus now, « Annuler » of the confirmation.
      onKeyDownCapture={(event) => {
        if (event.key !== "Enter" || !event.repeat) return;
        event.preventDefault();
        event.stopPropagation();
      }}
      onKeyDown={(event) => {
        if (!onEnter || event.key !== "Enter") return;
        if ((event.target as Element).closest("button:not([role=radio])")) return;
        event.preventDefault();
        onEnter();
      }}
    >
      <div
        ref={ref}
        onScroll={measure}
        // While it is cut, the arrow keys must be able to scroll it.
        tabIndex={cuts.top || cuts.bottom ? 0 : undefined}
        className={cn(
          "min-h-0 flex-1 scroll-pt-[4rem] overflow-y-auto border-b border-transparent @max-[24rem]:scroll-pt-2",
          cuts.bottom && "border-border",
          FOCUS_RING,
          "focus-visible:-outline-offset-2",
        )}
      >
        <div role={alert ? "alert" : undefined}>
          <div
            className={cn(
              "sticky top-0 z-10 flex items-start gap-2 border-b border-transparent bg-card px-6 pt-4 pb-2 @max-[24rem]:static @max-[24rem]:border-transparent",
              cuts.top && "border-border",
            )}
          >
            {Icon && (
              <span className="titre-section flex h-[1lh] shrink-0 items-center">
                <Icon className={cn("size-[1.25rem]", iconClassName)} strokeWidth={1.5} aria-hidden="true" />
              </span>
            )}
            <DialogTitle ref={titleRef} tabIndex={-1} className="min-w-0 text-foreground outline-none">
              {title}
            </DialogTitle>
          </div>
          <div className="corps flex flex-col gap-4 px-6 py-2 text-foreground">{children}</div>
        </div>
      </div>
      {actions ? (
        <div className="flex shrink-0 flex-col gap-3 px-6 py-4">
          {note}
          <div className="flex flex-wrap items-center gap-2">
            {/* Narrow: on a line of its own. */}
            {start && <div className="@max-[24rem]:w-full">{start}</div>}
            <div className="ml-auto flex flex-wrap justify-end gap-2">{actions}</div>
          </div>
        </div>
      ) : (
        <div className="h-4 shrink-0" />
      )}
    </div>
  );
}
