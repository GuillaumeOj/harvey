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

/** Glues the icon to a label that is not a plain string. */
const WORD_JOINER = "\u2060";

/** The group is named: rows and toasts have a `group` of their own, whose hover must not reach the link. */
const UNDERLINE = "underline group-hover/link:decoration-2 group-active/link:decoration-2";

const graphemes = new Intl.Segmenter("fr-FR");

/**
 * The only `<a href>` of the app (#48, design/README.md): every activation (click, ⌘-click, Enter, middle click) goes
 * through `openLink`, and the webview never navigates. An `https` link carries the icon and tells a screen reader
 * that it opens the browser.
 */
export function ExternalLink({ href, children, truncate = false, className }: ExternalLinkProps) {
  const web = /^\s*https:/i.test(href);
  const label = children ?? href;
  // The icon must not start a line: in running text the label's last character stays with it, unbreakable.
  const tail =
    web && !truncate && typeof label === "string" ? ([...graphemes.segment(label)].at(-1)?.segment ?? "") : "";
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
        "group/link rounded-(--rayon-petit) text-marque-primaire active:text-marque-primaire-teinte-texte",
        truncate ? "inline-flex max-w-full items-center" : "inline wrap-anywhere",
        FOCUS_RING,
        className,
      )}
    >
      <span className={cn(UNDERLINE, truncate && "min-w-0 truncate")}>
        {tail ? (label as string).slice(0, -tail.length) : label}
      </span>
      {web && (
        <>
          <span className="shrink-0 whitespace-nowrap">
            {tail ? (
              <span className={UNDERLINE}>{tail}</span>
            ) : (
              <span aria-hidden="true" className="select-none">
                {WORD_JOINER}
              </span>
            )}
            <ExternalLinkIcon aria-hidden="true" className={cn(ICON_14, "ms-1 inline align-middle")} />
          </span>
          {/* Not selectable: a copied URL must stay a URL. */}
          <span className="sr-only select-none">{` ${t("link.external_suffix")}`}</span>
        </>
      )}
    </a>
  );
}
