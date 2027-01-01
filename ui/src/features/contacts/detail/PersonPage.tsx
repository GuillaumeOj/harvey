import { useParams } from "@tanstack/react-router";
import { useEffect } from "react";
import { SettingGroup } from "@/components/ui-kit";
import { type MessageKey, t } from "@/i18n";
import { useSetting } from "@/lib/settings";
import { ClientRecordSection } from "../../clients/ClientRecordSection";
import { type Person, personName } from "../keys";
import { usePerson } from "../queries";
import { AffiliationSection } from "./affiliations/AffiliationSection";
import { DetailFrame, SectionSkeletons } from "./DetailFrame";
import { Notes, preloadNotes } from "./Notes";
import { PersonIdentity } from "./PersonIdentity";
import { ContactPoints } from "./points/ContactPoints";
import { PointFormsProvider } from "./points/usePointForms";

const SKELETON = [
  ["contacts.group.identity", 4],
  ["contacts.group.points", 3],
  ["contacts.group.companies", 2],
  ["clients.record.title", 1],
  ["contacts.group.matter_roles", 1],
  ["contacts.group.notes", 3],
] as const satisfies readonly (readonly [MessageKey, number])[];

const subtitleOf = ({ civility, profession }: Person) => [civility && t(`contacts.civility.${civility}`), profession];

/** `/personnes/$id` (contacts-ux.md §3). */
export function PersonPage() {
  const { id } = useParams({ from: "/personnes/$id" });
  return <PersonDetail key={id} id={id} />;
}

function PersonDetail({ id }: { id: string }) {
  useEffect(preloadNotes, []);
  // Read with the person, not after: the fields would push the page down.
  const identityShown = useSetting("contacts.person_identity_fields_enabled").data;
  return (
    <PointFormsProvider>
      <DetailFrame kind="person" id={id} query={usePerson(id)} nameOf={personName} subtitleOf={subtitleOf}>
        {(person) =>
          person ? (
            <>
              <PersonIdentity person={person} shown={identityShown} />
              <ContactPoints recordRef={{ entity: "person", id }} points={person.contact_points} />
              <AffiliationSection entity="person" record={person} />
              <ClientRecordSection contact={{ kind: "person", id, name: personName(person) }} record={person.client} />
              <SettingGroup title={t("contacts.group.matter_roles")} divided={false} spaced={false}>
                <p className="corps p-4 text-muted-foreground">{t("contacts.matter_roles.empty")}</p>
              </SettingGroup>
              <Notes entity="person" record={person} name={personName(person)} />
            </>
          ) : (
            <SectionSkeletons sections={SKELETON} />
          )
        }
      </DetailFrame>
    </PointFormsProvider>
  );
}
