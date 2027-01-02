// Path 1, M2 part (#76, spec §11): a first run that skips the numbering step keeps « Année et numéro ». An app has one
// first run: the chosen preset is in `onboarding.numbering.e2e.ts`.
//
// Run: bun run --cwd e2e build:app && bun run --cwd e2e test -- --spec specs/onboarding.numbering-skip.e2e.ts

import { localYear } from "../helpers/dates.ts";
import { nextReferenceShown, presetShown } from "../helpers/pages/numbering.ts";
import { openSettings } from "../helpers/pages/settings-window.ts";
import { skipOnboarding } from "../support/onboarding.ts";

describe("onboarding: a skipped numbering step keeps the default", () => {
  before(skipOnboarding);

  it("has « Année et numéro » in Réglages, with its next reference", async () => {
    await openSettings("settings.section.numbering");

    await presetShown("year");
    await nextReferenceShown(`${localYear()}-0001`);
  });
});
