// Paste fixtures (spec §2.11). Fictional content only. Each mimics what the source puts on the macOS pasteboard;
// replace one by a real capture from the « Presse-papiers » panel during the manual session (no personal data).
import chrome from "./chrome.html?raw";
import googleDocs from "./google-docs.html?raw";
import hostile from "./hostile.html?raw";
import notes from "./notes.html?raw";
import pages from "./pages.html?raw";
import plain from "./plain.txt?raw";
import safari from "./safari.html?raw";
import textedit from "./textedit.html?raw";
import wordMac from "./word-mac.html?raw";

export type PasteFixture = {
  source: string;
  /** `text/html` payload, absent for the plain-text source. */
  html?: string;
  /** `text/plain` payload (every source puts one on the pasteboard). */
  text: string;
  /** What the self-test expects to find after the paste. */
  expect: { nestedList?: boolean; bold?: boolean; table?: boolean; checkList?: boolean; keptLinks: number };
};

/** Rough text/plain companion of an HTML fixture, as the source would provide it. */
function textOf(html: string): string {
  return new DOMParser().parseFromString(html, "text/html").body.textContent?.trim() ?? "";
}

function html(source: string, payload: string, expect: PasteFixture["expect"]): PasteFixture {
  return { source, html: payload, text: textOf(payload), expect };
}

/** The clipboard types and payloads the fixture's source puts on the pasteboard. */
export function clipboardData(fixture: PasteFixture): Record<string, string> {
  return fixture.html === undefined
    ? { "text/plain": fixture.text }
    : { "text/html": fixture.html, "text/plain": fixture.text };
}

export function pasteFixtures(): PasteFixture[] {
  return [
    html("word-mac", wordMac, { nestedList: true, bold: true, table: true, keptLinks: 2 }),
    html("pages", pages, { nestedList: true, bold: true, table: true, keptLinks: 1 }),
    html("safari", safari, { nestedList: true, bold: true, keptLinks: 1 }),
    html("chrome", chrome, { nestedList: true, bold: true, table: true, keptLinks: 1 }),
    html("google-docs", googleDocs, { nestedList: true, bold: true, table: true, checkList: true, keptLinks: 2 }),
    html("notes", notes, { nestedList: true, bold: true, keptLinks: 1 }),
    html("textedit", textedit, { nestedList: true, bold: true, table: true, keptLinks: 1 }),
    // Autolink runs on plain text: the https URL and the one inside the `<img>` text (with `">`) become links.
    { source: "plain", text: plain, expect: { keptLinks: 2 } },
    html("hostile", hostile, { keptLinks: 5 }),
  ];
}

export const rawFixtures = { chrome, googleDocs, hostile, notes, pages, plain, safari, textedit, wordMac };
