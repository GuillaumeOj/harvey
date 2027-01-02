// Waits and navigations that cross a page load (fix-e2e-tests/spec.md).

import { browser } from "@wdio/globals";

/** Script timeout during a wait: what one lost script costs before the next one runs. */
const LOST_SCRIPT_TIMEOUT_MS = 2_000;
const LOAD_TIMEOUT_MS = 30_000;
/** Long enough for the driver to read the navigation script's own result before the page goes away. */
const NAVIGATION_DELAY_MS = 200;

/** Runs `run` with another script timeout, then restores it, also on failure. */
export async function withScriptTimeout(timeoutMs: number, run: () => Promise<void>): Promise<void> {
  const { script } = await browser.getTimeouts();
  await browser.setTimeout({ script: timeoutMs });
  const restore = () => browser.setTimeout({ script: script ?? 30_000 });
  try {
    await run();
  } catch (error) {
    // The run's error is the one to report.
    await restore().catch((restoreError: unknown) => {
      console.warn(`[e2e] the script timeout was not restored: ${String(restoreError)}`);
    });
    throw error;
  }
  await restore();
}

/** `browser.waitUntil` with the page-load timeout, whose error always starts with `timeoutMsg`. */
async function poll(condition: () => Promise<boolean>, timeoutMsg: string): Promise<void> {
  try {
    await browser.waitUntil(condition, { timeout: LOAD_TIMEOUT_MS, interval: 100, timeoutMsg });
  } catch (error) {
    // When the last attempt throws (a lost script), `waitUntil` reports that error instead of `timeoutMsg`.
    const reason = error instanceof Error ? error.message : String(error);
    if (reason === timeoutMsg) throw error;
    throw new Error(`${timeoutMsg}: ${reason}`, { cause: error });
  }
}

/**
 * `browser.waitUntil` for a condition polled while a new page loads. The WebDriver plugin keeps a script's result
 * in a global of the page, so a page load loses it, and the plugin then polls for it until the script timeout: with
 * the default 30 s, one lost script uses the whole wait. The script timeout is lowered for the wait only.
 *
 * `condition` must be false on the old page, or the wait can end before the load.
 */
export async function waitAcrossPageLoad(condition: () => Promise<boolean>, timeoutMsg: string): Promise<void> {
  await withScriptTimeout(LOST_SCRIPT_TIMEOUT_MS, () => poll(condition, timeoutMsg));
}

/**
 * Loads `url`, or reloads the page when it is `null`, then waits for `condition` on the new page, as
 * `waitAcrossPageLoad` does. The load is started by a delayed script: the WebDriver « refresh » is a script that
 * reloads at once, which can take its own result.
 */
async function loadAndWait(url: string | null, condition: () => Promise<boolean>, timeoutMsg: string): Promise<void> {
  await withScriptTimeout(LOST_SCRIPT_TIMEOUT_MS, async () => {
    try {
      await browser.execute(
        (target, delay) => {
          setTimeout(() => (target === null ? window.location.reload() : window.location.assign(target)), delay);
        },
        url,
        NAVIGATION_DELAY_MS,
      );
    } catch (error) {
      // The load can still take this script's result (or a busy page runs it late): the wait tells whether the
      // load happened.
      if (!(error instanceof Error && error.name === "script timeout")) throw error;
    }
    await poll(condition, timeoutMsg);
  });
}

/** Goes to `url`, then waits for `condition`, which must be false on the old page. */
export async function navigateAndWait(
  url: string,
  condition: () => Promise<boolean>,
  timeoutMsg: string,
): Promise<void> {
  await loadAndWait(url, condition, timeoutMsg);
}

/** Reloads the page, then waits for `condition`, which must be false on the old page. */
export async function reloadAndWait(condition: () => Promise<boolean>, timeoutMsg: string): Promise<void> {
  await loadAndWait(null, condition, timeoutMsg);
}
