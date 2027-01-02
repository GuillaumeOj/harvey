/** The summary of a matter: the document editor with its autosave and focus mode, as long as it is written. */
import { t } from "@/i18n";
import NotesSection from "../../contacts/detail/NotesSection";
import type { MatterProps } from "./registry";

export default function SummaryTab({ matter }: MatterProps) {
  return (
    <section className="contacts-notes is-main relative">
      {/* The tab names it on screen; this keeps it in the list of headings. */}
      <h2 className="sr-only">{t("matters.tab.summary")}</h2>
      <NotesSection entity="matter" record={matter} name={matter.title} label="matters.summary.label" />
    </section>
  );
}
