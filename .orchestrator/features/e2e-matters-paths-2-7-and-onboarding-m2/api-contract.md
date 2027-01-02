# Contract: page objects (#76)

`front` writes them (task 1), the four specs use them. If a signature has to change, `front` updates this file in the
same commit: it is what `back` reads. The page objects of #61 and #68 are described in `docs/testing-e2e.md`.

Every function waits for its result before it returns. Labels come from `label(key)`. Names of seeded values (« Partie
adverse », « Ouvert ») are data, passed in French.

## Extended

```ts
// support/selectors.ts: `radio` gets its implicit tag, input[@type="radio"] (the onboarding has native radios)

// support/onboarding.ts
skipToNumbering(): Promise<void>;       // ends on « Numérotation des dossiers »; skipOnboarding goes through it

// sidebar.ts: Page gets "nav.dossiers"
// data-table.ts: the empty list of the matters
// record-page.ts: Section gets "dossiers" (its menu: matters.actions)

// settings-window.ts
openSettings(section: Section): Promise<void>;   // openSettingsWindow, then goToSection

// ui.ts, fields.ts
fillControl(selector: string, value: string): Promise<void>; // `fill` for a control without a `<label>`
optionShown(field: string, option: string): Promise<void>;   // the choice that a list shows

// ipc.ts
answerHolds(command: string, args: object, field: string, text: string): Promise<boolean>; // the answer stays in the page
```

## New

```ts
// helpers/dates.ts
localYear(): string;                    // "2027", the local year now

// helpers/matters.ts: through the IPC of the main window, like clients.ts
createMatter(input: { client_id: string; title: string }): Promise<{ id: string; reference: string }>;

// helpers/long-note.ts: no driver, so `bun test` covers it
longNote(): { html: string; text: string; lastParagraph: string }; // from ui/tests/fixtures/long-note-50p.json
firstDifference(actual: string, expected: string): string | null; // the place, with the words around it

// pages/numbering.ts: the presets, in the onboarding and in Réglages
type Preset = "year" | "short_year" | "area_year";
pickOnboardingPreset(preset: Preset): Promise<void>;     // `continueStep` saves it
onboardingPresetShown(preset: Preset): Promise<void>;    // the one selected
presetShown(preset: Preset): Promise<void>;              // Réglages: the card selected, with nothing left to save
nextReferenceShown(reference: string): Promise<void>;    // « Prochaine référence »
savePreset(preset: Preset): Promise<void>;               // picks the card, « Enregistrer », until it is saved;
                                                         // not for the preset already in force
chooseSampleArea(area: string): Promise<void>;           // the area of the example, and of « Prochain numéro »
setNextNumber(value: number, reference: string): Promise<void>; // « Appliquer », the question (which shows
                                                         // `reference`), « Appliquer », until it is stored

// pages/reference-lists.ts: Réglages › Listes de choix
type List = "matter_status" | "practice_area";
chooseList(list: List): Promise<void>;
addValue(value: { label: string; code?: string }): Promise<void>; // ends with the add row closed
renameValue(from: string, to: string): Promise<void>;
valueShown(value: string, code?: string): Promise<void>;
deletionRefused(value: string, reason: LabelKey): Promise<void>; // the button is disabled and says why; a click on it
                                                         // opens no dialog, and the value is still there

// pages/matters.ts: the main window
newMatter(matter: { client: string; title: string; area?: string; reference: string }): Promise<string>;
                                                         // from Dossiers; the preview must show `reference`; ends on
                                                         // the page, which shows it too; its id
openMatter(title: string): Promise<void>;                // from anywhere, through the list
matterHeaderShown(shown: { reference: string; status?: string; area?: string }): Promise<void>;
changeMatterStatus(status: string): Promise<void>;       // until it is saved
openMatterTab(tab: "matters.tab.summary" | "matters.tab.parties"): Promise<void>;

// pages/parties.ts: the « Parties » tab
type Party = { role: string; court?: string; caseNumber?: string } & ({ company: string } | { freeName: string });
addParty(party: Party): Promise<void>;
partyShown(party: Party): Promise<void>;

// pages/summary.ts: the « Résumé » tab
pasteInSummary(html: string): Promise<void>;             // up to 90 s: give the test a longer timeout (Mocha: 60 s)
summarySaved(matterId: string, lastText: string): Promise<void>; // polls `matter_get`; `lastText`: the
                                                         // note's `lastParagraph`
summaryText(): Promise<string>;                          // the whole text, white space made uniform, to compare
```

## Known traps

- In the party dialog, « Société » names both a radio and the search field: tell them apart by role.
- The fields of « Prochain numéro » and of the add row are named by `aria-labelledby` or `aria-label`, not by a
  `<label>`: `fill` does not find them.
- In Réglages, the radios of the presets are buttons with `aria-checked`; in the onboarding they are native inputs,
  without it.
- The add row stays open after an add, and its field has the same name as the one of a rename.
- « Prochain numéro » is disabled while the format has unsaved changes.
- The list of values folds into a « … » menu when the window is narrow. The settings window opens at 760 points, where
  it should not: if a run shows that it does, widen the window rather than driving both layouts.
- `ref_*` and `numbering_*` are commands of the settings window, `matter_*` of the main one.
