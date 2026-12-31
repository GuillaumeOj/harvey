// Waits and navigations that cross a page load (fix-e2e-tests/spec.md).

import { browser } from "@wdio/globals";

/** Script timeout during a wait: what one lost script costs before the next one runs. */
const LOST_SCRIPT_TIMEOUT_MS = 2_000;
const LOAD_TIMEOUT_MS = 30_000;
/** Long enough for the driver to read the navigation script's own result before the page goes away. */
const NAVIGATION_DELAY_MS = 200;

/**
 * `browser.waitUntil` for a condition polled while a new page loads. The WebDriver plugin keeps a script's result
 * in a global of the page, so a page load loses it, and the plugin then polls for it until the script timeout: with
 * the default 30 s, one lost script uses the whole wait. The script timeout is lowered for the wait only.
 *
 * `condition` must be false on the old page, or the wait can end before the load.
 */
export async function waitAcrossPageLoad(condition: () => Promise<boolean>, timeoutMsg: string): Promise<void> {
  const { script } = await browser.getTimeouts();
  await browser.setTimeout({ script: LOST_SCRIPT_TIMEOUT_MS });
  let loaded = false;
  try {
    await browser.waitUntil(condition, { timeout: LOAD_TIMEOUT_MS, interval: 100, timeoutMsg });
    loaded = true;
  } finally {
    await browser.setTimeout({ script: script ?? 30_000 }).catch((error: unknown) => {
      if (loaded) throw error;
      // The wait already failed: its error is the one to report.
      console.warn(`[e2e] the script timeout was not restored: ${String(error)}`);
    });
  }
}

/** Goes to `url` by script, then waits for `condition` on the new page with `waitAcrossPageLoad`. */
export async function navigateAndWait(
  url: string,
  condition: () => Promise<boolean>,
  timeoutMsg: string,
): Promise<void> {
  await browser.execute(
    (target, delay) => {
      setTimeout(() => window.location.assign(target), delay);
    },
    url,
    NAVIGATION_DELAY_MS,
  );
  await waitAcrossPageLoad(condition, timeoutMsg);
}
