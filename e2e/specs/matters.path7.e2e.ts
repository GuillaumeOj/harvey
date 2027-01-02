// Path 7 (#76, spec §11): the lists and the numbering edited in Réglages are what the next matter uses, and the earlier
// matter keeps its reference.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/matters.path7.e2e.ts

import { expect } from "@wdio/globals";
import { namesInLog } from "../helpers/app-log.ts";
import { createClient } from "../helpers/clients.ts";
import { localYear } from "../helpers/dates.ts";
import { invoke, refusalOf } from "../helpers/ipc.ts";
import { createMatter } from "../helpers/matters.ts";
import { rowShown } from "../helpers/pages/data-table.ts";
import { changeMatterStatus, matterHeaderShown, newMatter } from "../helpers/pages/matters.ts";
import { chooseSampleArea, nextReferenceShown, savePreset, setNextNumber } from "../helpers/pages/numbering.ts";
import { addValue, chooseList, deletionRefused, renameValue } from "../helpers/pages/reference-lists.ts";
import { backToMainWindow, goToSection, openSettings } from "../helpers/pages/settings-window.ts";
import { goTo } from "../helpers/pages/sidebar.ts";
import { skipOnboarding } from "../support/onboarding.ts";

// Invented, each with a word that a log would not have by chance.
const FIRST_NAME = "Aurélienne";
const LAST_NAME = "Quillard";
const CLIENT = `${FIRST_NAME} ${LAST_NAME}`;
const FIRST_WORD = "Pérignac";
const FIRST_TITLE = `Succession ${FIRST_WORD}`;
const SECOND_WORD = "Valombreuse";
const SECOND_TITLE = `Hébergement ${SECOND_WORD}`;
const RENAMED_WORD = "pourparlers";
const RENAMED_STATUS = `En ${RENAMED_WORD}`;
const ADDED_WORD = "refacturer";
const ADDED_STATUS = `À ${ADDED_WORD}`;
const AREA_WORD = "numérique";
const AREA = `Droit du ${AREA_WORD}`;
const AREA_CODE = "NUM";

// Data of the app, as seeded.
const OPEN = "Ouvert";
const CLOSED = "Clos";
const FAMILY = "Droit de la famille";

describe("path 7: lists and numbering edited in Réglages are used by the next matter", function () {
  // Each test starts where the one before ended: after a failure the others only wait and fail.
  this.bail(true);

  const year = localYear();
  const firstReference = `${year}-0001`;
  const secondReference = `${AREA_CODE}-${year}-042`;

  before(async () => {
    await skipOnboarding();
    // A person: a company would need a VAT number to be a client.
    const person = await invoke<{ id: string }>("person_create", {
      input: { first_name: FIRST_NAME, last_name: LAST_NAME },
    });
    const clientId = await createClient({ stage: "client", person_id: person.id });
    const matter = await createMatter({ client_id: clientId, title: FIRST_TITLE });
    expect(matter.reference).toBe(firstReference);
  });

  it("renames a matter status and adds one", async () => {
    await openSettings("settings.section.reference_lists");
    await chooseList("matter_status");

    await renameValue(OPEN, RENAMED_STATUS);
    await addValue({ label: ADDED_STATUS });
  });

  it("refuses to delete « Clos », on screen and by the command", async () => {
    await deletionRefused(CLOSED, "ref.delete.disabled_semantic");

    const statuses = await invoke<{ id: string; label: string }[]>("ref_list", { list: "matter_status" });
    const closed = statuses.find((status) => status.label === CLOSED);
    expect(closed).toBeDefined();
    expect(await refusalOf("ref_delete", { id: closed?.id })).toEqual({
      kind: "validation",
      field: "semantic",
      key: "ref.semantic_not_deletable",
    });
  });

  it("adds a practice area with its code", async () => {
    await chooseList("practice_area");

    await addValue({ label: AREA, code: AREA_CODE });
  });

  it("numbers by area, and moves the counter of the new area to 42", async () => {
    await goToSection("settings.section.numbering");
    await savePreset("area_year");

    await chooseSampleArea(AREA);
    await nextReferenceShown(`${AREA_CODE}-${year}-001`);
    await setNextNumber(42, secondReference);
    await chooseSampleArea(FAMILY);
    await nextReferenceShown(`FAM-${year}-001`);
  });

  it("gives a new matter the reference and the statuses of the lists", async () => {
    await backToMainWindow();

    await newMatter({ client: CLIENT, title: SECOND_TITLE, area: AREA, reference: secondReference });
    await matterHeaderShown({ reference: secondReference, status: RENAMED_STATUS, area: AREA });
    await changeMatterStatus(ADDED_STATUS);
  });

  it("leaves the reference of the earlier matter, with the renamed status", async () => {
    await goTo("nav.dossiers");

    await rowShown(FIRST_TITLE, [firstReference, RENAMED_STATUS]);
    await rowShown(SECOND_TITLE, [secondReference, ADDED_STATUS]);
  });

  it("has written none of the typed names to the log", async () => {
    const words = [FIRST_NAME, LAST_NAME, FIRST_WORD, SECOND_WORD, RENAMED_WORD, ADDED_WORD, AREA_WORD];
    expect(await namesInLog(words)).toEqual([]);
  });
});
