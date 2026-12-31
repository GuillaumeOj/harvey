import { useParams } from "@tanstack/react-router";
import { useEffect } from "react";
import type { MessageKey } from "@/i18n";
import { headOfficeOf } from "../contactPoints";
import type { Company } from "../keys";
import { useCompany } from "../queries";
import { AffiliationSection } from "./affiliations/AffiliationSection";
import { CompanyIdentity } from "./CompanyIdentity";
import { DetailFrame, SectionSkeletons } from "./DetailFrame";
import { Notes, preloadNotes } from "./Notes";
import { ContactPoints } from "./points/ContactPoints";
import { HeadOffice } from "./points/HeadOffice";
import { PointFormsProvider } from "./points/usePointForms";

const SKELETON = [
  ["contacts.group.identity", 6],
  ["contacts.head_office", 2],
  ["contacts.group.points", 3],
  ["contacts.group.persons", 2],
  ["contacts.group.notes", 3],
] as const satisfies readonly (readonly [MessageKey, number])[];

const nameOf = (company: Company) => company.name;
const subtitleOf = (company: Company) => [company.legal_form, headOfficeOf(company.contact_points)?.city];

/** `/societes/$id` (contacts-ux.md §4). */
export function CompanyPage() {
  const { id } = useParams({ from: "/societes/$id" });
  return <CompanyDetail key={id} id={id} />;
}

function CompanyDetail({ id }: { id: string }) {
  useEffect(preloadNotes, []);
  return (
    <PointFormsProvider>
      <DetailFrame kind="company" id={id} query={useCompany(id)} nameOf={nameOf} subtitleOf={subtitleOf}>
        {(company) =>
          company ? (
            <>
              <CompanyIdentity company={company} />
              <HeadOffice company={company} />
              <ContactPoints recordRef={{ entity: "company", id }} points={company.contact_points} />
              <AffiliationSection entity="company" record={company} />
              <Notes entity="company" record={company} name={nameOf(company)} />
            </>
          ) : (
            <SectionSkeletons sections={SKELETON} />
          )
        }
      </DetailFrame>
    </PointFormsProvider>
  );
}
