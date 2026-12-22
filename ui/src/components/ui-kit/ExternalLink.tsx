import { ExternalLink as ExternalLinkIcon } from "lucide-react";
import type { MouseEvent, ReactNode } from "react";
import { t } from "@/i18n";
import { FOCUS_RING, ICON_14 } from "@/lib/controlClasses";
import { openLink } from "@/lib/open-link";
import { cn } from "@/lib/utils";

export type ExternalLinkProps = {
  href: string;
  /** The link's text; the URL itself without it. */
  children?: ReactNode;
  /** A link alone on its line (a detail field): the text is cut, never the icon, and the URL is the tooltip. */
  truncate?: boolean;
  className?: string;
};

/** Stops the icon from starting a line on its own. */
const WORD_JOINER = "\u2060";

/**
 * The only `<a href>` of the app (#48, design/README.md): every activation (click, ⌘-click, Enter, middle click) goes
 * through `openLink`, and the webview never navigates. An `https` link carries the icon and tells a screen reader
 * that it opens the browser.
 */
export function ExternalLink({ href, children, truncate = false, className }: ExternalLinkProps) {
  const web = /^\s*https:/i.test(href);
  const open = (event: MouseEvent) => {
    event.preventDefault();
    void openLink(href);
  };
  return (
    <a
      href={href}
      title={truncate ? href : undefined}
      // ⌘-click and Enter are clicks too.
      onClick={open}
      // Only the middle button opens: the right button's `auxclick` belongs to the context menu.
      onAuxClick={(event) => {
        if (event.button === 1) open(event);
        else event.preventDefault();
      }}
      className={cn(
        "group rounded-(--rayon-petit) text-marque-primaire active:text-marque-primaire-teinte-texte",
        truncate ? "inline-flex max-w-full items-center" : "inline wrap-anywhere",
        FOCUS_RING,
        className,
      )}
    >
      <span
        className={cn("underline group-hover:decoration-2 group-active:decoration-2", truncate && "min-w-0 truncate")}
      >
        {children ?? href}
      </span>
      {web && (
        <>
          <span aria-hidden="true" className="shrink-0 whitespace-nowrap">
            {WORD_JOINER}
            <ExternalLinkIcon className={cn(ICON_14, "ms-1 inline align-middle")} />
          </span>
          <span className="sr-only">{` ${t("link.external_suffix")}`}</span>
        </>
      )}
    </a>
  );
}
