// Path 1, M2 part (#76, spec §11): the numbering chosen in the first run is the one in force. « Format court » here;
// path 7 covers « Domaine et année », and `onboarding.numbering-skip.e2e.ts` the default.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/onboarding.numbering.e2e.ts

import { localYear } from "../helpers/dates.ts";
import { label } from "../helpers/pages/labels.ts";
import {
  nextReferenceShown,
  onboardingPresetShown,
  pickOnboardingPreset,
  presetShown,
} from "../helpers/pages/numbering.ts";
import { continueStep, finishOnboarding } from "../helpers/pages/onboarding.ts";
import { openSettings } from "../helpers/pages/settings-window.ts";
import { onStep, skipToNumbering } from "../support/onboarding.ts";

describe("onboarding: the numbering chosen in the first run is in force", function () {
  // Each test starts where the one before ended: after a failure the others only wait and fail.
  this.bail(true);

  before(skipToNumbering);

  it("saves « Format court » in place of the preset selected", async () => {
    await onboardingPresetShown("year");
    await pickOnboardingPreset("short_year");
    await continueStep();
    // Pending: the steps before this one were skipped.
    await onStep(label("onboarding.done.title.pending"));
    await finishOnboarding();
  });

  it("shows it in Réglages, with its next reference", async () => {
    await openSettings("settings.section.numbering");

    await presetShown("short_year");
    await nextReferenceShown(`${localYear().slice(-2)}/001`);
  });
});
