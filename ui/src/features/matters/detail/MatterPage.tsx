/** `/dossiers/$id`: the reference and the title, until the matter page (#73, next task). */
import { useParams } from "@tanstack/react-router";
import { FileQuestion } from "lucide-react";
import { PageBlock, useDocumentTitle } from "@/app/shell/pages";
import { InlineError } from "@/components/ui-kit";
import { t } from "@/i18n";
import { formatReadError } from "@/lib/errors";
import { isNotFound } from "../../contacts/errors";
import { useMatter } from "../queries";

export function MatterPage() {
  const { id } = useParams({ strict: false }) as { id: string };
  const matter = useMatter(id);
  useDocumentTitle(t("nav.dossiers"));
  if (isNotFound(matter.error)) {
    return (
      <PageBlock icon={FileQuestion} title={t("contacts.gone.title")} windowTitle={t("nav.dossiers")}>
        <p className="corps mt-3 text-muted-foreground">{t("matters.gone.text")}</p>
      </PageBlock>
    );
  }
  return (
    <div className="flex flex-col gap-2 p-6">
      {matter.data && <p className="mono text-muted-foreground">{matter.data.reference}</p>}
      {/* Focused after a navigation (shell-ux.md §5.2). */}
      <h1 tabIndex={-1} className="titre-page text-foreground outline-none">
        {matter.data?.title ?? t("nav.dossiers")}
      </h1>
      {matter.isError && !matter.data && <InlineError message={formatReadError(matter.error)} />}
    </div>
  );
}
