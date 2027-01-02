// The settings window: a second webview, whose handle is its Tauri label.

import { browser } from "@wdio/globals";
import { waitAcrossPageLoad } from "../../support/document.ts";
import { appMounted } from "../../support/mounted.ts";
import { byRole, byRoleStartingWith } from "../../support/selectors.ts";
import { type LabelKey, label, labelPrefix } from "./labels.ts";
import { press, SLOW_MS, shown } from "./ui.ts";

export type Section = Extract<LabelKey, `settings.section.${string}`>;

/** From the main window: opens the settings window and switches to it. */
export async function openSettingsWindow(): Promise<void> {
  // The sidebar's button, whose name ends with its chord.
  await press(byRoleStartingWith("button", labelPrefix("a11y.settings")));
  await browser.waitUntil(async () => (await browser.getWindowHandles()).includes("settings"), {
    timeout: SLOW_MS,
    timeoutMsg: "the settings window did not open",
  });
  await browser.switchToWindow("settings");
  // A window opened just now is still loading its first document, where `#root` is not there yet.
  await waitAcrossPageLoad(() => browser.execute(appMounted), "the settings window did not load");
  await shown(byRole("tab", label("settings.section.general")), SLOW_MS);
}

export async function goToSection(section: Section): Promise<void> {
  await press(byRole("tab", label(section)));
  await shown(byRole("heading", label(section)));
}

/** From the main window: opens the settings window on `section`. */
export async function openSettings(section: Section): Promise<void> {
  await openSettingsWindow();
  await goToSection(section);
}

/** The settings window stays open behind. */
export async function backToMainWindow(): Promise<void> {
  await browser.switchToWindow("main");
}
