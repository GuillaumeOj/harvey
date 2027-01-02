// The « Résumé » tab of a matter (`openMatterTab`): one editor, saved by itself.

import { $, browser } from "@wdio/globals";
import { withScriptTimeout } from "../../support/document.ts";
import { byRole } from "../../support/selectors.ts";
import { answerHolds } from "../ipc.ts";
import { uniform } from "../long-note.ts";
import { label } from "./labels.ts";
import { press, SLOW_MS, shown } from "./ui.ts";

export const SUMMARY_EDITOR = byRole("textbox", label("matters.summary.label"));

/** The editor takes a paste in one go, and the script that sends it ends after: 50 pages can take longer than 30 s. */
const PASTE_MS = 90_000;

/**
 * Pastes `html` at the caret, through the editor's own filter. The driver has no ⌘V and no clipboard: the page sends
 * the editor the `paste` event that they would. A long text needs a test with a timeout above the 90 s it has here.
 */
export async function pasteInSummary(html: string): Promise<void> {
  await press(SUMMARY_EDITOR);
  await withScriptTimeout(PASTE_MS, async () => {
    const problem = await browser.execute(
      (path, pasted) => {
        const editor = document.evaluate(path, document, null, XPathResult.FIRST_ORDERED_NODE_TYPE, null)
          .singleNodeValue as HTMLElement | null;
        if (!editor) return "it is gone";
        if (document.activeElement !== editor) return "it does not have the focus";

        const blocks = Array.from(new DOMParser().parseFromString(pasted, "text/html").body.children);
        const plain = blocks.map((block) => block.textContent ?? "").join("\n");
        const transfer = new DataTransfer();
        transfer.setData("text/html", pasted);
        transfer.setData("text/plain", plain);
        const event = new ClipboardEvent("paste", { clipboardData: transfer, bubbles: true, cancelable: true });
        // As `pasteEvent` of `ui/spike/self-test/run.ts`, for a WebKit that leaves `clipboardData` out.
        if (event.clipboardData?.getData("text/plain") !== plain) {
          Object.defineProperty(event, "clipboardData", { value: transfer });
        }

        const before = editor.textContent;
        editor.dispatchEvent(event);
        if (!event.defaultPrevented) return "it did not handle the paste event";
        // BlockNote cancels the event even when it pastes nothing.
        return editor.textContent === before ? "its text did not change" : null;
      },
      SUMMARY_EDITOR,
      html,
    );
    if (problem !== null) throw new Error(`the summary did not take the paste: ${problem}`);
  });
}

/**
 * Waits until the stored summary holds `lastText`, a part of its last paragraph without bold or link inside.
 * « Enregistré » on screen goes after 3 s, and a slow machine could miss it. The main window is the current one.
 */
export async function summarySaved(matterId: string, lastText: string): Promise<void> {
  await browser.waitUntil(() => answerHolds("matter_get", { id: matterId }, "summary", lastText), {
    timeout: SLOW_MS,
    interval: 500,
    timeoutMsg: "the summary was not saved with its last words",
  });
}

/** The whole text on screen, white space made uniform: to compare with the `text` of `longNote()`. */
export async function summaryText(): Promise<string> {
  // Drawing 50 pages keeps the window busy for a while.
  await shown(SUMMARY_EDITOR, SLOW_MS);
  // Not `getText`, which the driver answers with `textContent`: nothing would part two blocks.
  return uniform(await $(SUMMARY_EDITOR).getProperty("innerText").then(String));
}
