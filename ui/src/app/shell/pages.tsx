import { Link } from "@tanstack/react-router";
import { FileQuestion, type LucideIcon } from "lucide-react";
import { type ReactNode, type Ref, useEffect } from "react";
import { buttonVariants } from "@/components/ui/button";
import { EmptyState } from "@/components/ui-kit";
import { type MessageKey, t } from "@/i18n";
import { FOCUS_RING } from "@/lib/controlClasses";
import { cn } from "@/lib/utils";

/** « {page} · Harvey » as the document title while the page is mounted. */
export function useDocumentTitle(page: string): void {
  useEffect(() => {
    document.title = t("page.title_suffix", { page });
  }, [page]);
}

interface PageBlockProps {
  icon: LucideIcon;
  title: string;
  /** The page named in the window title; default `title`. */
  windowTitle?: string;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
  /** Wider than the text column, under it. */
  footer?: ReactNode;
}

/** The centred block of a page with nothing to show (not found, deleted record): illustration, `h1`, then the rest. */
export function PageBlock({ icon: Icon, title, windowTitle = title, headingRef, children, footer }: PageBlockProps) {
  useDocumentTitle(windowTitle);
  return (
    <div className="flex min-h-full flex-col items-center justify-center px-6 pt-8 pb-[16vh]">
      <div className="mx-auto flex max-w-90 flex-col items-center text-center">
        <Icon className="size-24 text-muted-foreground" strokeWidth={1.5} absoluteStrokeWidth aria-hidden="true" />
        {/* Focused after a navigation (shell-ux.md §5.2): tabIndex -1, no outline on programmatic focus. */}
        <h1 ref={headingRef} tabIndex={-1} className="titre-page mt-5 text-foreground outline-none">
          {title}
        </h1>
        {children}
      </div>
      {footer && <div className="mt-8 w-full max-w-140">{footer}</div>}
    </div>
  );
}

/** « Bientôt disponible »: every section and detail route until its feature lands. */
export function PlaceholderPage({ titleKey }: { titleKey: MessageKey }) {
  const title = t(titleKey);
  useDocumentTitle(title);
  return (
    <div className="flex min-h-full flex-col p-6">
      {/* Focused after a navigation (shell-ux.md §5.2): tabIndex -1, no outline on programmatic focus. */}
      <h1 tabIndex={-1} className="titre-page text-foreground outline-none">
        {title}
      </h1>
      <div className="flex flex-1 items-center justify-center">
        <EmptyState title={t("page.placeholder.title")} text={t("page.placeholder.body")} />
      </div>
    </div>
  );
}

/** « Page introuvable », with a link back to Tableau de bord. */
export function NotFoundPage() {
  return (
    <PageBlock icon={FileQuestion} title={t("page.not_found.title")}>
      <p className="corps mt-3 text-muted-foreground">{t("page.not_found.body")}</p>
      <Link to="/" className={cn(buttonVariants(), "mt-6 focus-visible:ring-0", FOCUS_RING)}>
        {t("page.not_found.back")}
      </Link>
    </PageBlock>
  );
}
