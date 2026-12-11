# WordCraft paste capture (run 3)

Captured on 2026-12-11 (macOS 26.0, `spike:app`) with the spike's « Copier text/html » button after pasting a
fictional test document (« Test », lorem ipsum) from WordCraft, a Word-like word processor for macOS. Microsoft Word
for Mac was not available for the session. The two images were elided by the button (`data:… (3023018 o)`).

The source document had a bulleted list and a numbered list, both with nested items. In the
`text/html` that WKWebView hands to the page, **every list item is a plain `<p>`**: no `<ul>` / `<ol>` / `<li>`, no
bullet or number glyph, no `margin-left` / `text-indent` difference, no `mso-list`. Nothing in the payload says a
list was there, so no filter can rebuild it. Headings arrive as `<h1>` / `<h2>`. Pages, pasted in the same session,
keeps its lists.

Structure, with the repeated computed `style` attribute shortened to `S` and the paragraph text kept:

```html
<head><meta charset="UTF-8"></head>
<h1 S><img src="data:… (3023018 o)" alt="" width="174" height="174"></h1>
<h1 S>Test</h1>
<h2 S>Test subtitle</h2>
<p S>This is a text with the normal style.</p>
<p S>List</p>
<p S>Nested</p>
<p S>Nested Nested</p>
<p S>List 2</p>
<p S>Nested 2</p>
<p S>List 3</p>
<p S>List 4<br></p>
<p S>Numbered list</p>
<p S>Nested numbered list<br>just a second line under the nested</p>
<p S>Nest second</p>
<p S>Second numbered list item</p>
<p S> </p>
<h2 S>Second subtitle</h2>
<p S; text-align: justify>Lorem ipsum dolor sit amet, … (long paragraph)</p>
<p S; text-align: justify> </p>
<p S; text-align: justify>Phasellus magna sem, … </p>
<p S; text-align: justify> </p>
<p S; text-align: justify><img src="data:… (3023018 o)" alt="" width="174" height="174">Morbi non interdum magna, …</p>
<p S; text-align: justify> </p>
<p S; text-align: justify>Nunc eget felis velit. …</p>
<p S; text-align: justify> </p>
<p S; text-align: justify>Nullam posuere lacus … dolor.<span class="Apple-converted-space"> </span></p>
```

`S` is: `caret-color: rgb(255, 255, 255); color: rgb(255, 255, 255); font-size: medium; font-style: normal;
font-variant-caps: normal; font-weight: 400; letter-spacing: normal; orphans: 2; text-align: start; text-indent: 0px;
text-transform: none; white-space: normal; widows: 2; word-spacing: 0px; -webkit-text-stroke-width: 0px;
text-decoration: none;` (headings omit `font-size` and `font-weight`). The white colour comes from dark mode.
