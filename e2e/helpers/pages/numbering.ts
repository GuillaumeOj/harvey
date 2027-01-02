// The numbering of the matters: the step of the first run (main window), and Réglages › Numérotation (settings window).

import { $, browser } from "@wdio/globals";
import { byRole, byRoleLabelledBy, byText, within } from "../../support/selectors.ts";
import { chooseOption } from "./fields.ts";
import { label } from "./labels.ts";
import { check, fillControl, gone, press, shown } from "./ui.ts";

export type Preset = "year" | "short_year" | "area_year";

/** A native radio in the first run, a button with `aria-checked` in Réglages. Both are named by `aria-labelledby`. */
const radio = (preset: Preset) => byRoleLabelledBy("radio", label(`numbering.preset.${preset}.label`));

// ---- The first run ----------------------------------------------------------------------------------------------

/** Selects the preset; `continueStep` saves it. */
export async function pickOnboardingPreset(preset: Preset): Promise<void> {
  await press(radio(preset));
  await onboardingPresetShown(preset);
}

/** The preset is the one selected. */
export async function onboardingPresetShown(preset: Preset): Promise<void> {
  await shown(radio(preset));
  await browser.waitUntil(() => $(radio(preset)).isSelected(), {
    timeoutMsg: `the preset « ${preset} » is not the one selected`,
  });
}

// ---- Réglages › Numérotation ------------------------------------------------------------------------------------

const PREVIEW = byRoleLabelledBy("region", label("settings.numbering.preview.title"));
const NEXT_NUMBER = byRoleLabelledBy("textbox", label("settings.numbering.next.title"));
const APPLY = byRole("button", label("settings.numbering.next.apply"));

/** The card of the preset is the one selected, and nothing is left to save: « Annuler les modifications » is gone. */
export async function presetShown(preset: Preset): Promise<void> {
  await shown(`${radio(preset)}[@aria-checked="true"]`);
  await gone(byRole("button", label("settings.numbering.cancel")));
}

/** « Prochaine référence »: what the format on screen gives, for the area of the example if it has one. */
export const nextReferenceShown = (reference: string) => shown(within(PREVIEW, byText(reference)));

/** Picks the card of a preset that is not the one in force, then « Enregistrer », until it is saved. */
export async function savePreset(preset: Preset): Promise<void> {
  await check(radio(preset));
  await press(byRole("button", label("settings.numbering.save")));
  await presetShown(preset);
}

/** The area of the example and of « Prochain numéro », with one sequence per area (`area_year`), once saved. */
export async function chooseSampleArea(area: string): Promise<void> {
  await chooseOption(label("settings.numbering.preview.area"), area);
  await shown(byText(label("settings.numbering.next.area", { area })));
}

/** Moves the counter up to `value`, whose next reference is `reference`, and confirms. The format must be saved. */
export async function setNextNumber(value: number, reference: string): Promise<void> {
  const question = byRoleLabelledBy("alertdialog", label("settings.numbering.confirm.title", { value: String(value) }));
  await fillControl(NEXT_NUMBER, String(value));
  await press(APPLY);
  await shown(within(question, byText(reference)));
  await press(within(question, APPLY));
  await gone(question);
  // The example does not follow what is typed: it shows this reference once the counter has moved.
  await nextReferenceShown(reference);
}
