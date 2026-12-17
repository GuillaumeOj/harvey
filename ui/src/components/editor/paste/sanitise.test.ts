import { describe, expect, it } from "vitest";
import { ALLOWED_LINK_SCHEMES, isAllowedHref } from "../links";
// The schema registers its blocks' data-* attributes with the internal variant.
import "../schema";
import { rawFixtures } from "./fixtures";
import { registeredInternalAttributes, registerInternalAttributes, sanitisePastedHtml } from "./sanitise";

const filterPastedHtml = (html: string) => sanitisePastedHtml(html).html;

/** Parses filtered output back so assertions are about structure, not string shape. */
function parse(html: string): HTMLElement {
  const body = new DOMParser().parseFromString(filterPastedHtml(html), "text/html").body;
  return body;
}

const hrefs = (root: HTMLElement) => Array.from(root.querySelectorAll("a")).map((a) => a.getAttribute("href"));

describe("isAllowedHref", () => {
  it("allows exactly https, mailto, tel and harvey, case-insensitively", () => {
    expect(ALLOWED_LINK_SCHEMES).toEqual(["https", "mailto", "tel", "harvey"]);
    for (const href of [
      "https://exemple.test",
      "HTTPS://Exemple.test/x",
      "mailto:a@exemple.test",
      "tel:+33100000000",
      "harvey://dossier/1",
      "  https://exemple.test/espace  ",
    ]) {
      expect(isAllowedHref(href), href).toBe(true);
    }
  });

  it("refuses other schemes, relative and invalid URLs", () => {
    for (const href of [
      "http://exemple.test",
      "javascript:alert(1)",
      " JaVaScRiPt:alert(1)",
      "file:///etc/passwd",
      "data:text/html,x",
      "vbscript:x",
      "ftp://exemple.test",
      "//exemple.test/x",
      "/relatif",
      "relatif.html",
      "",
      null,
      undefined,
    ]) {
      expect(isAllowedHref(href), String(href)).toBe(false);
    }
  });
});

describe("sanitisePastedHtml — images", () => {
  it("removes remote, data:, blob: and file: images, keeping alt text", () => {
    const out = parse(
      '<p>a <img src="https://x.test/p.png" alt=""> b <img src="data:image/png;base64,AAAA" alt="graphique"> ' +
        '<img src="blob:https://x.test/1"> <img src="file:///tmp/a.png" alt="photo"></p>',
    );
    expect(out.querySelector("img")).toBeNull();
    expect(out.textContent).toContain("graphique");
    expect(out.textContent).toContain("photo");
  });

  it("removes picture, svg, video and audio entirely", () => {
    const out = parse(
      '<picture><source srcset="https://x.test/a.webp"><img src="https://x.test/a.png"></picture>' +
        '<svg><image href="https://x.test/b.png"/></svg><video src="v.mp4"></video><audio src="a.mp3"></audio><p>reste</p>',
    );
    expect(out.innerHTML).toBe("<p>reste</p>");
  });
});

describe("sanitisePastedHtml — links", () => {
  it("drops javascript:, file:, http:, data: and relative links but keeps their text", () => {
    const out = parse(
      '<p><a href="javascript:alert(1)">js</a> <a href="file:///etc/passwd">fichier</a> ' +
        '<a href="http://x.test">clair</a> <a href="data:text/html,x">data</a> <a href="/rel">relatif</a></p>',
    );
    expect(out.querySelectorAll("a")).toHaveLength(0);
    expect(out.textContent).toBe("js fichier clair data relatif");
  });

  it("keeps https, mailto, tel and harvey links with only their href", () => {
    const out = parse(
      '<p><a href="https://x.test" target="_blank" onclick="x()" style="color:red">a</a>' +
        '<a href="mailto:a@x.test">b</a><a href="tel:+331">c</a><a href="harvey://dossier/1">d</a></p>',
    );
    expect(hrefs(out)).toEqual(["https://x.test", "mailto:a@x.test", "tel:+331", "harvey://dossier/1"]);
    for (const a of Array.from(out.querySelectorAll("a"))) {
      expect(a.getAttributeNames()).toEqual(["href"]);
    }
  });
});

describe("sanitisePastedHtml — dangerous markup", () => {
  it("removes scripts, styles, iframes, objects, embeds, forms controls, comments and handlers", () => {
    const out = parse(
      "<style>p{color:red}</style><script>alert(1)</script><!-- caché -->" +
        '<h1 onclick="x()">Titre <span onmouseover="y()">piégé</span></h1>' +
        '<iframe src="https://x.test"></iframe><object data="x"></object><embed src="x">' +
        '<form action="https://x.test"><input type="text" value="secret"><button>Ok</button>Texte</form>',
    );
    expect(out.innerHTML).toBe("<h1>Titre piégé</h1>Texte");
  });

  it("drops colours, fonts and arbitrary styles", () => {
    const out = parse(
      '<p style="color:#f0f;background:url(x)">a <font color="red">b</font> <span class="c">c</span></p>',
    );
    expect(out.innerHTML).toBe("<p>a b c</p>");
  });
});

describe("sanitisePastedHtml — structure", () => {
  it("keeps nested lists, tables, quotes, code blocks and dividers", () => {
    const html =
      '<ul><li>a<ul><li>a1</li></ul></li></ul><ol start="3"><li>b</li></ol>' +
      '<table><tbody><tr><th colspan="2">h</th></tr><tr><td>1</td><td>2</td></tr></tbody></table>' +
      "<blockquote>q</blockquote><pre><code>x = 1</code></pre><hr>";
    expect(filterPastedHtml(html)).toBe(html);
  });

  it("maps h4–h6 to h3 and figure captions to paragraphs", () => {
    expect(filterPastedHtml("<h4>a</h4><h6>b</h6>")).toBe("<h3>a</h3><h3>b</h3>");
    expect(
      filterPastedHtml(
        '<figure><img src="https://x.test/a.png" alt="schéma"><figcaption>Figure 1</figcaption></figure>',
      ),
    ).toBe("schéma<p>Figure 1</p>");
  });

  it("turns inline styles into tags before dropping them, but not bold in headings", () => {
    const out = filterPastedHtml(
      '<p><span style="font-weight:700">g</span><span style="font-style:italic">i</span>' +
        '<span style="text-decoration:underline">s</span><span style="text-decoration-line:line-through">b</span></p>' +
        '<h2><span style="font-weight:bold">t</span></h2>',
    );
    expect(out).toBe("<p><strong>g</strong><em>i</em><u>s</u><s>b</s></p><h2>t</h2>");
  });

  it("applies <style> class rules (Cocoa HTML writer)", () => {
    const out = filterPastedHtml(
      "<style>span.s1 {font-family: 'Helvetica-Bold'; font-weight: bold} span.s2 {text-decoration: line-through}</style>" +
        '<p><span class="s1">g</span> <span class="s2">b</span></p>',
    );
    expect(out).toBe("<p><strong>g</strong> <s>b</s></p>");
  });
});

describe("sanitisePastedHtml — Google Docs", () => {
  const out = parse(rawFixtures.googleDocs);

  it("does not make everything bold because of the docs-internal-guid wrapper", () => {
    expect(out.querySelector("b")).toBeNull();
    expect(Array.from(out.querySelectorAll("strong")).map((s) => s.textContent)).toEqual([
      "validée",
      "Honoraires",
      "Tâche",
      "Responsable",
    ]);
  });

  it("keeps italic, underline and strike from spans", () => {
    expect(out.querySelector("em")?.textContent).toBe(" sous réserve");
    expect(out.querySelector("p u")?.textContent).toBe(" du budget");
    expect(out.querySelector("p s")?.textContent).toBe(" et du calendrier");
  });

  it("nests ul-inside-ul into the previous item", () => {
    const nested = out.querySelector("ul > li > ul");
    expect(nested?.parentElement?.textContent).toContain("Points ouverts");
    expect(nested?.querySelectorAll("li")).toHaveLength(2);
  });

  it("turns role=checkbox items into checkboxes and drops the checkbox images", () => {
    const boxes = Array.from(out.querySelectorAll("li > input[type=checkbox]")) as HTMLInputElement[];
    expect(boxes.map((b) => b.hasAttribute("checked"))).toEqual([true, false]);
    expect(boxes.map((b) => b.parentElement?.textContent)).toEqual(["Envoyer la convocation", "Réserver la salle"]);
    expect(out.querySelector("li[aria-checked] p, li > input + p")).toBeNull();
    expect(out.querySelector("img")).toBeNull();
  });

  it("keeps the table and the https links", () => {
    expect(out.querySelectorAll("table tr")).toHaveLength(2);
    expect(hrefs(out)).toEqual([
      "https://exemple.test/agenda",
      "https://www.google.com/url?q=http://exemple.test/brouillon&sa=D",
    ]);
  });
});

describe("sanitisePastedHtml — Word mso HTML (Windows, legacy)", () => {
  const out = parse(rawFixtures.wordMsoLegacy);

  it("turns mso-list paragraphs into nested lists without the bullet spans", () => {
    const top = out.querySelector("ul");
    expect(top?.children).toHaveLength(2);
    const nested = top?.querySelector(":scope > li > ul");
    expect(Array.from(nested?.children ?? []).map((li) => li.textContent?.trim())).toEqual([
      "Contrat de bail signé",
      "Échanges de courriels datés",
    ]);
    expect(top?.textContent).not.toMatch(/[·o]\s{2}/);
  });

  it("detects numbered lists from the Ignore span", () => {
    const ol = out.querySelector("ol");
    expect(Array.from(ol?.children ?? []).map((li) => li.textContent?.trim())).toEqual([
      "Analyse des clauses",
      "Rédaction des conclusions",
    ]);
  });

  it("keeps bold and italic (tags and class rules), drops o:p, comments, VML image and http link", () => {
    expect(Array.from(out.querySelectorAll("strong, b")).map((b) => b.textContent)).toContain("gras par style");
    expect(out.querySelector("em, i")?.textContent).toBe("échéances");
    expect(out.innerHTML).not.toMatch(/o:p|v:shape|<!--|<img/);
    expect(hrefs(out)).toEqual(["mailto:greffe@exemple.test", "https://exemple.test/dossier"]);
    expect(out.textContent).toContain("Logo du cabinet");
  });
});

describe("sanitisePastedHtml — Word for Mac through WebKit", () => {
  const out = parse(rawFixtures.wordMacWebkit);
  const paragraphs = () => Array.from(out.children);

  it("drops the leading data: image, every style and colour, and the _Hlk anchors", () => {
    expect(out.querySelector("img")).toBeNull();
    expect(out.innerHTML).not.toMatch(/data:|style=|rgb\(|caret-color|Apple-converted-space|_Hlk|<a\b|<span/);
  });

  it("keeps strong and u, and the text around the converted spaces and the tab", () => {
    expect(Array.from(out.querySelectorAll("strong")).map((b) => b.textContent)).toEqual([
      "NOTE D’AUDIENCE — DOSSIER FICTIF N° 0000-EX",
      "I. Rappel des faits",
      "II. Demandes",
    ]);
    expect(out.querySelector("strong > u, u > strong")?.textContent).toBe("I. Rappel des faits");
    expect(out.querySelector("p > u")?.textContent).toBe("jamais été exécutée");
    expect(out.textContent).toContain("Juridiction\u00a0:\tTribunal judiciaire de Villefictive");
  });

  it("keeps at most one empty paragraph in a row, none at the start or the end", () => {
    const empty = (el: Element | undefined) => Boolean(el && !/\S/.test(el.textContent ?? ""));
    const list = paragraphs();
    expect(empty(list[0])).toBe(false);
    expect(empty(list.at(-1))).toBe(false);
    expect(list.some((el, i) => empty(el) && empty(list[i + 1]))).toBe(false);
    // Title, blank, 2 lines, blank, heading, 2 lines, blank, heading, 1 line, blank, last line.
    expect(list.filter(empty)).toHaveLength(4);
    expect(list).toHaveLength(13);
  });
});

describe("sanitisePastedHtml — empty paragraphs", () => {
  it("collapses runs, drops leading and trailing ones, keeps checkbox and rule paragraphs", () => {
    const out = parse(
      "<p>&nbsp;</p><p><br></p><p>a</p><p> </p><p><o:p>&nbsp;</o:p></p><p><span></span></p>" +
        '<p><input type="checkbox"></p><p>b</p><p><a id="_Hlk1"></a></p>',
    );
    expect(out.innerHTML).toBe('<p>a</p><p> </p><p><input type="checkbox"></p><p>b</p>');
  });

  it("counts a paragraph as empty once the filter has dropped what it held (svg title, button, text input)", () => {
    const out = parse(
      '<p>a</p><p><svg><title>Icône</title></svg></p><p><button>OK</button></p><p>b</p><p><input type="text"></p>',
    );
    expect(out.innerHTML).toBe("<p>a</p><p></p><p>b</p>");
  });

  it("keeps one blank line between paragraphs of unwrapped containers", () => {
    const out = parse("<section><p>a</p><p>&nbsp;</p></section><section><p>&nbsp;</p><p>b</p></section>");
    expect(out.innerHTML).toBe("<p>a</p><p>&nbsp;</p><p>b</p>");
  });

  it("keeps one blank line between two Word lists", () => {
    const out = parse(rawFixtures.wordMsoLegacy);
    const ul = out.querySelector("ul");
    expect(ul?.nextElementSibling?.tagName).toBe("P");
    expect(ul?.nextElementSibling?.nextElementSibling?.tagName).toBe("OL");
  });
});

describe("sanitisePastedHtml — Apple HTML (TextEdit, Pages, Notes)", () => {
  it("TextEdit: Cocoa class rules give bold title, italic, underline, strike; nested list kept", () => {
    const out = parse(rawFixtures.textedit);
    expect(out.querySelector("p strong")?.textContent).toBe("Brouillon de courrier");
    expect(out.querySelector("em")?.textContent).toBe("observations");
    expect(out.querySelector("u")?.textContent).toBe("signer");
    expect(out.querySelector("s")?.textContent).toBe("avant vendredi");
    expect(out.querySelector("ul > li > ul")).not.toBeNull();
    expect(hrefs(out)).toEqual(["https://exemple.test/formulaire"]);
  });

  it("Pages: styled spans become tags, h4 becomes h3, nested ol kept, blob image dropped", () => {
    const out = parse(rawFixtures.pages);
    expect(out.querySelector("p strong")?.textContent).toBe("Introduction");
    expect(out.querySelector("em")?.textContent).toBe("sans");
    expect(out.querySelector("h3")?.textContent).toBe("Sous-partie de niveau 4");
    expect(out.querySelector("ol > li > ol")).not.toBeNull();
    expect(out.querySelector("img")).toBeNull();
    expect(hrefs(out)).toEqual(["tel:+33100000000"]);
  });

  it("Notes: b/i/u kept, attachment object and data: image dropped, harvey link kept", () => {
    const out = parse(rawFixtures.notes);
    expect(out.querySelector("b")?.textContent).toBe("vérifier");
    expect(out.querySelector("object, img")).toBeNull();
    expect(out.textContent).toContain("croquis");
    expect(hrefs(out)).toEqual(["harvey://dossier/7d1c2a5e-0000-4000-8000-000000000001"]);
  });
});

describe("sanitisePastedHtml — hostile fixture", () => {
  const out = parse(rawFixtures.hostile);

  it("leaves no script, handler, image, frame, form control or style", () => {
    expect(
      out.querySelector(
        "script, style, img, svg, iframe, object, embed, input, button, video, audio, link, meta, base",
      ),
    ).toBeNull();
    for (const el of Array.from(out.querySelectorAll("*"))) {
      for (const name of el.getAttributeNames()) expect(name, el.outerHTML).toBe("href");
    }
  });

  it("keeps only the four allowed links, with the text of the others", () => {
    expect(hrefs(out)).toEqual([
      "https://exemple.test/ok",
      "MAILTO:contact@exemple.test",
      "tel:+33100000000",
      "harvey://contact/2f5c8e1a-0000-4000-8000-000000000002",
      "https://exemple.test/a",
    ]);
    expect(out.textContent).toContain("http clair");
    expect(out.textContent).toContain("js casse");
    expect(out.textContent).toContain("Texte du formulaire");
    expect(out.textContent).not.toContain("secret");
  });
});

describe("review regressions", () => {
  it("does not resolve tag names on Object.prototype (<constructor> is unwrapped, never a crash)", () => {
    const out = parse('<p><constructor onclick="x()">texte</constructor></p>');
    expect(out.querySelector("constructor")).toBeNull();
    expect(out.textContent).toBe("texte");
  });

  it("reads italic from a combined Cocoa face such as Helvetica-BoldOblique", () => {
    const out = parse(`<p><span style="font-family: 'Helvetica-BoldOblique'">gras italique</span></p>`);
    expect(out.querySelector("strong em, em strong")?.textContent).toBe("gras italique");
  });

  it("keeps paragraphs and divs of a table cell on separate lines instead of gluing them", () => {
    const out = parse(
      "<table><tr><td><p>c1</p><p>c2</p></td><td><div>d1</div><div>d2</div></td><td><p>solo</p></td><td>t<p>u</p></td></tr></table>",
    );
    const cells = Array.from(out.querySelectorAll("td"));
    expect(cells.map((cell) => cell.innerHTML)).toEqual(["c1<br>c2", "d1<br>d2", "solo", "t<br>u"]);
    expect(out.querySelector("td p, td div")).toBeNull();
  });

  it("puts a style set on a table or list on its cells and items, never between table parts", () => {
    const table = parse('<table style="font-style:italic"><tbody><tr><td>a</td></tr></tbody></table>');
    expect(table.querySelector("td > em")?.textContent).toBe("a");
    expect(table.querySelector("table > em, tbody > em, tr > em")).toBeNull();
    const list = parse('<ul style="font-weight:bold"><li>b</li></ul>');
    expect(list.querySelector("li > strong")?.textContent).toBe("b");
    expect(list.querySelector("ul > strong")).toBeNull();
  });

  it("keeps cell paragraphs on separate lines when a style or a div wraps them", () => {
    const out = parse(
      '<table><tr><td style="font-weight:700"><p>a</p><p>b</p></td><td><div><div><p>c</p><p>d</p></div></div></td></tr></table>',
    );
    const cells = Array.from(out.querySelectorAll("td"));
    expect(cells.map((cell) => cell.innerHTML)).toEqual(["<strong>a</strong><br><strong>b</strong>", "c<br>d"]);
    expect(out.querySelector("td p, td div")).toBeNull();
  });

  it("bounds colspan and rowspan: a huge span would freeze the editor", () => {
    const out = parse(
      '<table><tr><td colspan="1000000" rowspan=" 3 ">x</td><th colspan="0" rowspan="abc">y</th><td colspan="2">z</td></tr></table>',
    );
    const [first, second, third] = Array.from(out.querySelectorAll("td, th"));
    expect(first?.getAttribute("colspan")).toBe("100");
    expect(first?.getAttribute("rowspan")).toBe("3");
    expect(second?.hasAttribute("colspan")).toBe(false);
    expect(second?.hasAttribute("rowspan")).toBe(false);
    expect(third?.getAttribute("colspan")).toBe("2");
  });

  it("drops content the source hides (display: none, hidden)", () => {
    const out = parse('<p style="display: none">secret</p><p hidden>autre</p><p>visible</p>');
    expect(out.textContent).toBe("visible");
  });

  it("reads bold and italic from the font shorthand", () => {
    const out = parse('<p><span style="font: bold italic 12px Arial">x</span></p>');
    expect(out.querySelector("strong em, em strong")).not.toBeNull();
  });
});

describe("hidden content and list starts (review fixes)", () => {
  it("drops content hidden by `!important`, visibility or mso-hide", () => {
    const html =
      '<p>a<span style="display:none !important">X1</span><span style="visibility: hidden">X2</span>' +
      '<span style="mso-hide:all">X3</span>b</p>';
    expect(filterPastedHtml(html)).toBe("<p>ab</p>");
  });

  it("drops a non-numeric ol start", () => {
    expect(filterPastedHtml('<ol start="abc"><li>a</li></ol>')).toBe("<ol><li>a</li></ol>");
    expect(filterPastedHtml('<ol start="3"><li>a</li></ol>')).toBe('<ol start="3"><li>a</li></ol>');
  });

  it("reads bold declared with !important", () => {
    expect(filterPastedHtml('<span style="font-weight: bold !important">x</span>')).toBe("<strong>x</strong>");
  });
  it("stays linear on a brace-less <style> and on a long run of spaces in a style attribute", () => {
    const start = performance.now();
    expect(filterPastedHtml(`<style>${"x".repeat(200_000)}</style><p>a</p>`)).toBe("<p>a</p>");
    expect(filterPastedHtml(`<p style="font-weight:bold${" ".repeat(100_000)}x">a</p>`)).toBe("<p>a</p>");
    expect(performance.now() - start).toBeLessThan(2000);
  });

  it("still applies class rules from a <style> block", () => {
    const html = "<style>p.b, .c {font-weight:bold} @media print { p.d {font-weight:bold} }</style>";
    expect(filterPastedHtml(`${html}<p class="b">B</p><p class="c">C</p><p class="d">D</p>`)).toBe(
      "<p><strong>B</strong></p><p><strong>C</strong></p><p>D</p>",
    );
  });
});

describe("sanitisePastedHtml — removed counts (paste notice)", () => {
  it("counts remote and data: images and dropped media, not checkbox images or hidden content", () => {
    const { removed } = sanitisePastedHtml(
      '<p>a <img src="https://x.test/p.png"> <img src="data:image/png;base64,AAAA" alt="graphique"></p>' +
        '<video src="v.mp4"></video><iframe src="https://x.test"></iframe><svg></svg>' +
        '<p style="display:none"><img src="https://x.test/hidden.png"></p>' +
        '<ul><li role="checkbox" aria-checked="true"><img src="https://x.test/box.png" alt="coché"><p>t</p></li></ul>',
    );
    expect(removed.media).toBe(5);
  });

  it("counts refused links once each, not bookmark anchors or allowed links", () => {
    const { html, removed } = sanitisePastedHtml(
      '<p><a href="javascript:alert(1)">js</a> <a href="http://x.test">clair</a> <a href="/rel">rel</a>' +
        ' <a id="_Hlk1"></a><a name="x">ancre</a> <a href="https://ok.test">ok</a> <a href="  ">vide</a></p>',
    );
    expect(removed).toEqual({ media: 0, links: 3 });
    expect(html).toBe('<p>js clair rel ancre <a href="https://ok.test">ok</a> vide</p>');
  });

  it("reports zeros for a clean paste", () => {
    expect(sanitisePastedHtml("<p>propre</p>")).toEqual({ html: "<p>propre</p>", removed: { media: 0, links: 0 } });
  });

  it("counts the fixtures' images and refused links", () => {
    expect(sanitisePastedHtml(rawFixtures.wordMacWebkit).removed.media).toBeGreaterThan(0);
    expect(sanitisePastedHtml(rawFixtures.hostile).removed.links).toBeGreaterThan(0);
  });
});

describe("sanitisePastedHtml — review fixes", () => {
  it("wraps a styled list item's text, never its nested list, and styles the nested items too", () => {
    const out = parse('<ul style="font-weight:bold"><li>a<ul><li>a1</li></ul></li><li>b</li></ul>');
    expect(out.innerHTML).toBe(
      "<ul><li><strong>a</strong><ul><li><strong>a1</strong></li></ul></li><li><strong>b</strong></li></ul>",
    );
    expect(out.querySelector("strong ul, em ul, strong li")).toBeNull();
  });

  it("does not wrap block children of a styled element (div with paragraphs, list item with a quote)", () => {
    const out = parse(
      '<div style="font-style:italic">x<p>y</p></div><ol><li style="text-decoration:underline">a<blockquote>q</blockquote></li></ol>',
    );
    expect(out.innerHTML).toBe(
      "<div><em>x</em><p><em>y</em></p></div><ol><li><u>a</u><blockquote><u>q</u></blockquote></li></ol>",
    );
  });

  it("splits adjacent Word lists whose lfo ids differ, and restarts the numbering", () => {
    const item = (list: string, marker: string, text: string) =>
      `<p style="mso-list:${list}"><span style="mso-list:Ignore">${marker}<span> </span></span>${text}</p>`;
    const out = parse(
      item("l0 level1 lfo1", "1.", "a") +
        item("l0 level1 lfo1", "2.", "b") +
        item("l0 level1 lfo2", "1.", "c") +
        item("l1 level1 lfo3", "·", "d"),
    );
    expect(out.innerHTML).toBe('<ol><li>a</li><li>b</li></ol><ol start="1"><li>c</li></ol><ul><li>d</li></ul>');
  });

  it("keeps one Word list across levels of the same lfo id, and keeps a start other than 1", () => {
    const item = (list: string, marker: string, text: string) =>
      `<p style="mso-list:${list}"><span style="mso-list:Ignore">${marker}</span>${text}</p>`;
    const out = parse(
      `${item("l0 level1 lfo1", "3.", "a")}${item("l0 level2 lfo1", "o", "a1")}${item("l0 level1 lfo1", "4.", "b")}`,
    );
    expect(out.innerHTML).toBe('<ol start="3"><li>a<ul><li>a1</li></ul></li><li>b</li></ol>');
  });

  it("<b><span style=font-weight:normal>: the inline style wins, the rest of the <b> stays bold", () => {
    expect(filterPastedHtml('<p><b>a<span style="font-weight:normal">b</span>c</b></p>')).toBe(
      "<p><b>a</b>b<b>c</b></p>",
    );
    expect(filterPastedHtml('<p><strong><em><span style="font-weight:400">x</span></em></strong></p>')).toBe(
      "<p><em>x</em></p>",
    );
  });

  it("models one level of inheritance only, and leaves Google Docs' normal-weight wrapper to the unwrap", () => {
    expect(filterPastedHtml('<p><b>a<b>b<span style="font-weight:normal">c</span></b></b></p>')).toBe(
      "<p><b>a<b>b</b>c</b></p>",
    );
    expect(filterPastedHtml('<b style="font-weight:normal"><span style="font-weight:400">t</span></b>')).toBe("t");
  });

  it("does not split a bold ancestor across a block", () => {
    expect(filterPastedHtml('<b><p><span style="font-weight:normal">x</span></p></b>')).toBe("<b><p>x</p></b>");
  });
});

describe("sanitisePastedHtml — internal variant (blocknote/html)", () => {
  const internal = (html: string) => sanitisePastedHtml(html, { internal: true });

  it("keeps the registered data-* attributes, styled spans and editor classes, drops other classes, styles and handlers", () => {
    const { html } = internal(
      '<div class="bn-block-group" data-node-type="blockGroup"><div class="bn-block-outer app-danger" data-node-type="blockOuter" data-id="1">' +
        '<div class="bn-block-content" data-content-type="heading" data-level="2" onclick="x()">' +
        '<h2 class="bn-inline-content app-wide"><span class="evil"  data-style-type="textColor" data-value="red" data-editable="" style="color:red">T</span></h2>' +
        "</div></div></div>",
    );
    expect(html).toBe(
      '<div class="bn-block-group" data-node-type="blockGroup"><div class="bn-block-outer" data-node-type="blockOuter" data-id="1">' +
        '<div class="bn-block-content" data-content-type="heading" data-level="2"><h2 class="bn-inline-content"><span data-style-type="textColor" data-value="red" data-editable="">T</span></h2>' +
        "</div></div></div>",
    );
  });

  it("keeps the resized column widths of a table (colwidth), only as comma-separated integers", () => {
    const cell = (colwidth: string) =>
      internal(`<table><tbody><tr><td colwidth="${colwidth}">a</td></tr></tbody></table>`).html;
    expect(cell("200")).toContain('<td colwidth="200">');
    expect(cell("200,150")).toContain('<td colwidth="200,150">');
    for (const bad of ["NaN", "1e9", "-5", "99999", "10,", "a,b"])
      expect(cell(bad), bad).toBe("<table><tbody><tr><td>a</td></tr></tbody></table>");
    // The external variant never keeps it.
    expect(sanitisePastedHtml('<table><tbody><tr><td colwidth="200">a</td></tr></tbody></table>').html).not.toContain(
      "colwidth",
    );
  });

  it("still refuses forged links, media, scripts and unregistered attributes", () => {
    const { html, removed } = internal(
      '<div data-content-type="paragraph" data-evil="1" data-url="https://x.test/a.png"><p>' +
        '<a href="javascript:alert(1)" data-inline-content-type="link">clic</a>' +
        '<img src="https://x.test/a.png"><script>alert(1)</script><iframe src="https://x.test"></iframe>' +
        '<a href="https://ok.test" data-inline-content-type="link" target="_blank">ok</a></p></div>',
    );
    expect(removed).toEqual({ media: 2, links: 1 });
    expect(html).toBe(
      '<div data-content-type="paragraph"><p>clic<a href="https://ok.test" data-inline-content-type="link">ok</a></p></div>',
    );
  });

  it("does not normalise the editor's own markup (no style mapping, no empty-paragraph collapse)", () => {
    const { html } = internal('<p style="font-weight:bold">a</p><p></p><p></p>');
    expect(html).toBe("<p>a</p><p></p><p></p>");
  });

  it("the external variant never keeps data-* attributes or spans", () => {
    expect(
      filterPastedHtml('<div data-content-type="callout" data-variant="error"><span data-value="red">x</span></div>'),
    ).toBe("<div>x</div>");
  });
});

describe("registerInternalAttributes", () => {
  it("adds data-* names the internal variant keeps", () => {
    registerInternalAttributes(["data-test-extra"]);
    expect(registeredInternalAttributes()).toContain("data-test-extra");
    expect(sanitisePastedHtml('<p data-test-extra="1">x</p>', { internal: true }).html).toBe(
      '<p data-test-extra="1">x</p>',
    );
  });

  it("refuses anything that is not a lowercase data-* name, and registers nothing from a refused batch", () => {
    for (const name of ["href", "style", "onclick", "data-", "data-Upper", "xdata-a", "data-a b"]) {
      expect(() => registerInternalAttributes(["data-ok-before", name]), name).toThrow(/not a data-\* attribute/);
    }
    expect(registeredInternalAttributes()).not.toContain("data-ok-before");
  });
});
