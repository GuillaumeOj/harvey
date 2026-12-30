/**
 * The typing schedule of the latency measure, shared by the e2e spec (WebDriver keys, in Node) and `insert` (the
 * fallback, in the page) so both measure the same thing.
 */
import { randomDelay } from "./stats";

/**
 * Returns the wait to run before each character. A character is due `cadenceMs` after the previous due time, whatever
 * it took; a late one goes at once and the schedule restarts from it. Each then waits a random 0–16 ms that does not
 * move the schedule, so a run does not sit at one point of the frame (100 ms is 6 frames at 60 Hz).
 */
export function createPacer(cadenceMs: number): () => Promise<void> {
  let due = performance.now();
  return async () => {
    const wait = due - performance.now();
    if (wait > 0) await new Promise((resolve) => setTimeout(resolve, wait));
    else due = performance.now();
    due += cadenceMs;
    await randomDelay();
  };
}
