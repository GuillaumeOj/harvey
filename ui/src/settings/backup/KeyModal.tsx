import { type ReactNode, type RefObject, useCallback, useRef, useState } from "react";
import { useModalOpen } from "@/app/shortcuts";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { WRAPPING_BUTTON } from "@/components/ui-kit/buttons";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

/** The footer's buttons: side by side, at equal widths in larger text. */
export const FOOTER_BUTTON = cn(WRAPPING_BUTTON, "@max-[24rem]:flex-1");

/** Which sides of a scrolling box cut its content. */
function useCuts() {
  const [cuts, setCuts] = useState({ top: false, bottom: false });
  const observer = useRef<ResizeObserver>(undefined);
  const node = useRef<HTMLDivElement | null>(null);
  const measure = useCallback(() => {
    const box = node.current;
    if (!box) return;
    const top = box.scrollTop > 0;
    const bottom = Math.ceil(box.scrollTop + box.clientHeight) < box.scrollHeight;
    setCuts((prev) => (prev.top === top && prev.bottom === bottom ? prev : { top, bottom }));
  }, []);
  const ref = useCallback(
    (box: HTMLDivElement | null) => {
      node.current = box;
      observer.current?.disconnect();
      if (!box) return;
      observer.current = new ResizeObserver(measure);
      observer.current.observe(box);
      if (box.firstElementChild) observer.current.observe(box.firstElementChild);
      measure();
    },
    [measure],
  );
  return { ref, cuts, measure };
}

/**
 * The dialog of the two key screens: the title and the buttons stay, the body scrolls. Its content is mounted only
 * while it is open: the key goes with it.
 */
export function KeyModal({
  open,
  onClose,
  onReturnFocus,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onReturnFocus: () => void;
  children: ReactNode;
}) {
  useModalOpen(open);
  return (
    <Dialog open={open} onOpenChange={(next) => next || onClose()}>
      <DialogContent
        showCloseButton={false}
        aria-describedby={undefined}
        className="max-h-[calc(100vh-2rem)] w-(--kit-modale-largeur) max-w-[calc(100vw-2rem)] bg-card wrap-anywhere"
        onOpenAutoFocus={(event) => {
          // The content focuses its own element: the title, or the field.
          event.preventDefault();
          const content = event.currentTarget as HTMLElement;
          content.querySelector<HTMLElement>("[data-initial-focus]")?.focus();
        }}
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          onReturnFocus();
        }}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function KeyModalLayout({
  title,
  titleFocus = false,
  children,
  footer,
}: {
  title: string;
  /** The title takes the focus when the dialog opens. */
  titleFocus?: boolean;
  children: ReactNode;
  footer: ReactNode;
}) {
  const { ref, cuts, measure } = useCuts();
  return (
    <div className="@container flex min-h-0 flex-col">
      <DialogTitle
        tabIndex={-1}
        data-initial-focus={titleFocus || undefined}
        className="shrink-0 px-6 pt-4 pb-2 text-foreground outline-none"
      >
        {title}
      </DialogTitle>
      <div
        ref={ref}
        onScroll={measure}
        // While it is cut, the arrow keys must be able to scroll it.
        tabIndex={cuts.top || cuts.bottom ? 0 : undefined}
        className={cn(
          "min-h-0 overflow-y-auto border-y border-transparent px-6 py-2",
          cuts.top && "border-t-border",
          cuts.bottom && "border-b-border",
          FOCUS_RING,
          "focus-visible:-outline-offset-2",
        )}
      >
        <div>{children}</div>
      </div>
      <div className="flex shrink-0 flex-wrap justify-end gap-2 px-6 py-4">{footer}</div>
    </div>
  );
}

/** Puts the focus on the first of the elements that can take it. */
export function focusFirst(...targets: (RefObject<HTMLElement | null> | HTMLElement | null)[]): void {
  for (const target of targets) {
    const node = target && "current" in target ? target.current : target;
    if (node?.isConnected && !node.matches(":disabled")) {
      node.focus();
      return;
    }
  }
}
