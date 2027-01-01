// Path 2, M1 part (#61, spec §11): a person, a company and their affiliation lead to a client.
//
// No duplicate warning comes up: the person has no e-mail or phone, no other company exists, and « Nouveau client »
// has its contact already.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/contacts/path-2-m1.e2e.ts

import { expect } from "@wdio/globals";
import { namesInLog } from "../../helpers/app-log.ts";
import { addAffiliation, affiliationShown } from "../../helpers/pages/affiliations.ts";
import { clientRecordShown, makeClient, recordStatusShown } from "../../helpers/pages/client-record.ts";
import { createCompany, createPerson, openCompany, openPerson, type Person } from "../../helpers/pages/contacts.ts";
import { rowShown } from "../../helpers/pages/data-table.ts";
import { label } from "../../helpers/pages/labels.ts";
import { cancelModal, fieldError, modalShown, submitModal } from "../../helpers/pages/quick-create.ts";
import { goTo } from "../../helpers/pages/sidebar.ts";
import { fieldValue, press } from "../../helpers/pages/ui.ts";
import { skipOnboarding } from "../../support/onboarding.ts";
import { byRole } from "../../support/selectors.ts";

// Invented, each with a word that a log would not have by chance.
const PERSON: Person = { lastName: "Test", firstName: "Éléonore" };
const PERSON_NAME = `${PERSON.firstName} ${PERSON.lastName}`;
const COMPANY_WORD = "Dupré";
const COMPANY = `Atelier Test ${COMPANY_WORD}`;
const SIREN = "123456782";
const VAT_NUMBER = `FR11${SIREN}`;

// Data of the app, as seeded.
const ROLE = "Gérant";
const STATUS = "Actif";

const START_DATE = "01/03/2024";
const PERIOD = label("contacts.affiliation.since", { date: START_DATE });

describe("path 2 (M1): from a person and a company to a client", function () {
  // Each test starts where the one before ended: after a failure the others only wait and fail.
  this.bail(true);

  before(skipOnboarding);

  it("creates a person, then a company with its SIREN", async () => {
    await createPerson(PERSON);
    await createCompany(COMPANY, { siren: SIREN });
    // Shown in groups of three digits.
    expect((await fieldValue(label("firm.field.siren"))).replace(/\s/g, "")).toBe(SIREN);
  });

  it("attaches the person to the company, which both pages show", async () => {
    await addAffiliation({ other: PERSON_NAME, role: ROLE, startDate: START_DATE });
    await affiliationShown({ other: PERSON_NAME, role: ROLE, period: PERIOD });
    await openPerson(PERSON);
    await affiliationShown({ other: COMPANY, role: ROLE, period: PERIOD });
  });

  it("asks a professional for a VAT number before making it a client", async () => {
    const title = label("empty.clients.action");
    await openCompany(COMPANY);
    await press(byRole("button", label("clients.record.make_client")));
    await modalShown(title);
    await submitModal(label("quick_create.submit"));
    expect(await fieldError(label("contacts.field.vat_number"))).toContain(
      label("validation.client.professional_requires_vat"),
    );
    await cancelModal(title);
  });

  it("makes the company a client, with its VAT number", async () => {
    await makeClient({ vatNumber: VAT_NUMBER });
    await recordStatusShown("client", STATUS);
  });

  it("lists the client, and shows the record on the company's page", async () => {
    await goTo("nav.clients");
    await rowShown(COMPANY, [STATUS]);
    await openCompany(COMPANY);
    await clientRecordShown("client", STATUS);
  });

  it("writes no name in app.log", async () => {
    expect(await namesInLog([PERSON.firstName, COMPANY_WORD])).toEqual([]);
  });
});
