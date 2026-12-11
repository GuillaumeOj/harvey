// Paste fixtures (spec §2.11). Fictional content only. Each mimics what the source puts on the macOS pasteboard;
// replace one by a real capture from the « Presse-papiers » panel during the manual session (no personal data).
import chrome from "./chrome.html?raw";
import excel from "./excel.html?raw";
import googleDocs from "./google-docs.html?raw";
import hostile from "./hostile.html?raw";
import notes from "./notes.html?raw";
import pages from "./pages.html?raw";
import plain from "./plain.txt?raw";
import safari from "./safari.html?raw";
import textedit from "./textedit.html?raw";
import wordMsoLegacy from "./word-mac.html?raw";
import wordMacWebkit from "./word-mac-webkit.html?raw";
import wordcraft from "./wordcraft.html?raw";

export type PasteFixture = {
  source: string;
  /** `text/html` payload, absent for the plain-text source. */
  html?: string;
  /** `text/plain` payload (every source puts one on the pasteboard). */
  text: string;
  /** Extra types besides the payloads: a spreadsheet puts an image next to `text/html`, which shows up as "Files". */
  withFiles?: boolean;
  /** What the self-test expects to find after the paste. */
  expect: {
    nestedList?: boolean;
    heading?: boolean;
    bold?: boolean;
    underline?: boolean;
    table?: boolean;
    checkList?: boolean;
    keptLinks: number;
  };
};

/** Rough text/plain companion of an HTML fixture, as the source would provide it. */
function textOf(html: string): string {
  return new DOMParser().parseFromString(html, "text/html").body.textContent?.trim() ?? "";
}

function html(source: string, payload: string, expect: PasteFixture["expect"], withFiles = false): PasteFixture {
  return { source, html: payload, text: textOf(payload), expect, ...(withFiles ? { withFiles } : {}) };
}

/** The clipboard types and payloads the fixture's source puts on the pasteboard. */
export function clipboardData(fixture: PasteFixture): Record<string, string> {
  return fixture.html === undefined
    ? { "text/plain": fixture.text }
    : { "text/html": fixture.html, "text/plain": fixture.text };
}

export function pasteFixtures(): PasteFixture[] {
  return [
    // Word's own `mso-list` HTML: what Word for Windows, older Word for Mac and Outlook put on the clipboard. WKWebView
    // does not receive this from Word for Mac (see word-mac-webkit).
    html("word-mso-legacy", wordMsoLegacy, { nestedList: true, bold: true, table: true, keptLinks: 2 }),
    // Word for Mac as WKWebView hands it over: WebKit converts Word's RTF / web archive to HTML with full computed
    // inline styles (white text from dark mode), a leading data: image, `_Hlk` bookmark anchors and empty spacers.
    html("word-mac-webkit", wordMacWebkit, { bold: true, underline: true, keptLinks: 0 }),
    // WordCraft (a Word-like app, run 3): its clipboard HTML has no list markup at all, every list item is a plain
    // `<p>`. No filter can rebuild the lists, so they arrive as paragraphs: documented, not a failure. The two
    // elided images are a 1×1 data: PNG here; headings are kept.
    html("wordcraft", wordcraft, { heading: true, keptLinks: 0 }),
    html("pages", pages, { nestedList: true, bold: true, table: true, keptLinks: 1 }),
    html("safari", safari, { nestedList: true, bold: true, keptLinks: 1 }),
    html("chrome", chrome, { nestedList: true, bold: true, table: true, keptLinks: 1 }),
    html("google-docs", googleDocs, { nestedList: true, bold: true, table: true, checkList: true, keptLinks: 2 }),
    html("notes", notes, { nestedList: true, bold: true, keptLinks: 1 }),
    html("textedit", textedit, { nestedList: true, bold: true, table: true, keptLinks: 1 }),
    // Autolink runs on plain text: the https URL and the one inside the `<img>` text (with `">`) become links.
    { source: "plain", text: plain, expect: { keptLinks: 2 } },
    // Excel and Numbers: `text/html`, `text/plain` and an image of the cells (WebKit lists it as "Files").
    html("excel", excel, { bold: true, table: true, keptLinks: 1 }, true),
    html("hostile", hostile, { keptLinks: 5 }),
  ];
}

export const rawFixtures = {
  chrome,
  excel,
  googleDocs,
  hostile,
  notes,
  pages,
  plain,
  safari,
  textedit,
  wordMsoLegacy,
  wordMacWebkit,
  wordcraft,
};
