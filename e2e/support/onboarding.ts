// The first-run onboarding (#46): a fresh database opens it instead of the app. Specs that test the app go through
// it first with `skipOnboarding()`; the smoke spec checks it on the way.

import { $, expect } from "@wdio/globals";
import { byRole } from "./selectors.ts";

/** Waits for a step's `h1`. */
export async function onStep(title: string): Promise<void> {
  const heading = $(byRole("heading", title));
  await expect(heading).toBeDisplayed();
  expect(await heading.getTagName()).toBe("h1");
}

/** Skips every step of the first run (welcome, firm profile, backup, numbering) and starts the app from the done step. */
export async function skipOnboarding(): Promise<void> {
  await onStep("Bienvenue dans Harvey");
  await $(byRole("button", "Passer cette étape")).click();
  await onStep("Profil du cabinet");
  await $(byRole("button", "Passer cette étape")).click();
  await onStep("Où enregistrer vos sauvegardes ?");
  await $(byRole("button", "Passer cette étape")).click();
  await onStep("Numérotation des dossiers");
  await $(byRole("button", "Passer cette étape")).click();
  await onStep("Presque terminé");
  await $(byRole("button", "Commencer")).click();
}
