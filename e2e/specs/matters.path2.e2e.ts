// Path 2 (#76, spec §11): a client gets a matter, its parties, and a 50-page summary that is there after a reload.
//
// The M1 part is short here: its details are in `contacts/path-2-m1.e2e.ts`. The driver has no ⌘V: the text is sent as
// a `paste` event, and the real one is on the manual checklist.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/matters.path2.e2e.ts

import { expect } from "@wdio/globals";
import { namesInLog } from "../helpers/app-log.ts";
import { localYear } from "../helpers/dates.ts";
import { invoke } from "../helpers/ipc.ts";
import { firstDifference, longNote } from "../helpers/long-note.ts";
import { addAffiliation } from "../helpers/pages/affiliations.ts";
import { makeClient, recordStatusShown } from "../helpers/pages/client-record.ts";
import { createCompany, createPerson, type Person } from "../helpers/pages/contacts.ts";
import { reloadPage } from "../helpers/pages/main-window.ts";
import { matterHeaderShown, newMatter, openMatterTab } from "../helpers/pages/matters.ts";
import { addParty, type Party, partyShown } from "../helpers/pages/parties.ts";
import { recordPageShown } from "../helpers/pages/record-page.ts";
import { pasteInSummary, summarySaved, summaryText } from "../helpers/pages/summary.ts";
import { skipOnboarding } from "../support/onboarding.ts";

// Invented, each with a word that a log would not have by chance.
const PERSON: Person = { lastName: "Test", firstName: "Éléonore" };
const COMPANY_WORD = "Dupré";
const COMPANY = `Atelier Test ${COMPANY_WORD}`;
const SIREN = "123456782";
const VAT_NUMBER = `FR11${SIREN}`;
const OPPONENT_WORD = "Vaudrinel";
const OPPONENT = `Menuiserie Test ${OPPONENT_WORD}`;
const LAWYER_WORD = "Ottilie";
const TITLE_WORD = "Quenouille";
const TITLE = `Litige Test ${TITLE_WORD}`;
const COURT_WORD = "Trifouilly";

// Data of the app, as seeded: the roles, the status of a client.
const AFFILIATION_ROLE = "Gérant";
const CLIENT_STATUS = "Actif";
const OPPOSING_PARTY: Party = {
  company: OPPONENT,
  role: "Partie adverse",
  court: `Tribunal judiciaire de ${COURT_WORD}`,
  caseNumber: "24/00123",
};
const OPPOSING_LAWYER: Party = { freeName: `${LAWYER_WORD} Test`, role: "Avocat adverse" };

/** The default numbering, « Année et numéro »: the first matter of the year. */
const REFERENCE = `${localYear()}-0001`;

const NOTE = longNote();
/** In the last paragraph of the fixture. */
const NOTE_WORD = "Orpheline";

/** Up to 90 s for the paste, then 30 s for the save. */
const PASTE_TIMEOUT_MS = 150_000;
/** Up to 30 s for the page to load, 30 s for the text to show and 30 s to read it. */
const READ_TIMEOUT_MS = 120_000;

describe("path 2: from a client to a matter with its parties and its summary", function () {
  // Each test starts where the one before ended: after a failure the others only wait and fail.
  this.bail(true);

  let matterId = "";

  before(skipOnboarding);

  it("makes a client of a company and its manager", async () => {
    await createPerson(PERSON);
    await createCompany(COMPANY, { siren: SIREN });
    await addAffiliation({ other: `${PERSON.firstName} ${PERSON.lastName}`, role: AFFILIATION_ROLE });
    await makeClient({ vatNumber: VAT_NUMBER });
    await recordStatusShown("client", CLIENT_STATUS);
  });

  it("opens a matter for the client, with the first reference of the year", async () => {
    // Checks the reference in the modal, then on the page.
    matterId = await newMatter({ client: COMPANY, title: TITLE, reference: REFERENCE });
  });

  it("adds the opposing company, with its court and case number, then its lawyer as a free name", async () => {
    // Only its role in the matter is tested.
    await invoke("company_create", { input: { name: OPPONENT } });
    await openMatterTab("matters.tab.parties");
    await addParty(OPPOSING_PARTY);
    await addParty(OPPOSING_LAWYER);
  });

  it("takes a 50-page text pasted in the summary, and saves it", async function () {
    this.timeout(PASTE_TIMEOUT_MS);
    await openMatterTab("matters.tab.summary");
    await pasteInSummary(NOTE.html);
    await summarySaved(matterId, NOTE.lastParagraph);
  });

  it("has the whole summary after a reload", async function () {
    this.timeout(READ_TIMEOUT_MS);
    await reloadPage();
    expect(firstDifference(await summaryText(), NOTE.text)).toBeNull();
  });

  it("has the reference and both parties after the reload", async () => {
    expect(await recordPageShown("dossiers")).toBe(matterId);
    await matterHeaderShown({ reference: REFERENCE });
    await openMatterTab("matters.tab.parties");
    await partyShown(OPPOSING_PARTY);
    await partyShown(OPPOSING_LAWYER);
  });

  it("writes none of the names and texts in app.log", async () => {
    expect(NOTE.lastParagraph).toContain(NOTE_WORD);
    const words = [PERSON.firstName, COMPANY_WORD, OPPONENT_WORD, LAWYER_WORD, TITLE_WORD, COURT_WORD, NOTE_WORD];
    expect(await namesInLog(words)).toEqual([]);
  });
});
