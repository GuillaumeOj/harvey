// Paste fixtures (copied from the spike, ADR-006). Fictional content only; each mimics what its source puts on the
// macOS pasteboard. Test-only: production code never imports this module.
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
