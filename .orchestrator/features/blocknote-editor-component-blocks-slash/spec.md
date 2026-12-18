# Spec — BlockNote editor component (#50)

Issue: GuillaumeOj/harvey#50 (epic #7). Spec refs: FR-40, FR-41, FR-44, §6.2, §6.10, §8.1, NFR-04, NFR-07.
Source of truth for the editor's technical choices: `docs/adr/006-blocknote-wkwebview.md` (ADR-006, spike #29).
Contracts between nodes: `api-contract.md`. Design brief: `ux-brief.md`.

## 1. Goal

Ship the one rich-text editor every Harvey screen embeds: `RichTextEditor` (BlockNote 0.57.0, shadcn variant), in a
compact and a document variant, with the FR-41 block set, a French `/` menu, Markdown and formatting shortcuts,
block drag and drop, a paste sanitiser, safe link handling, brand theming in light and dark, and a react-hook-form
adapter `RichTextField`. The spike prototypes in `ui/spike/editor/` are lifted into `ui/src/`, hardened with the
review findings listed in ADR-006 (Consequences, #50), and covered by tests.

## 2. Where things stand (and how this feature copes)

| Dependency | State | What this feature does |
| --- | --- | --- |
| #29 spike / ADR-006 | closed | Lift its code and follow its decisions. |
| #49 rich-text model (Rust) | in progress, in parallel | Mirror ADR-006's JSON shape and block set; the TS link allowlist is a mirror of the Rust constant, with a comment pointing to it. When #49 exports TS types, a follow-up swaps them in. |
| #40 app shell (i18n, shortcut scopes) | in progress, in parallel | Editor strings live in an editor-local French dictionary module; `⌘K` coordination is a contract (`api-contract.md` §3) that #40 honours. No edits to `ui/src/app/` or `ui/src/i18n/`. |
| #41 form kit / toasts | not started | `RichTextField` is built directly on react-hook-form's `useController` (react-hook-form added at an exact pin); the paste notice is an inline editor notice, not a toast. #41's `Field` wraps it later. |
| #48 link opener | not started | `openLink(url)` in `ui/src/lib/open-link.ts` is a stub that checks the allowlist and does nothing; #48 replaces its body with the `link_open` command. |

## 3. Decisions

1. **Package and pins.** `@blocknote/core`, `react`, `shadcn`, `code-block` 0.57.0 and the four `prosemirror-*`
   packages move from `devDependencies` to `dependencies`, exact pins unchanged. `react-hook-form` is added at an
   exact pin. No `@blocknote/xl-*` (the existing guard test stays). `@blocknote/code-block` is lazy-loaded.
2. **Module.** `ui/src/components/editor/`: `RichTextEditor.tsx`, `RichTextField.tsx`, `schema.ts`,
   `blocks/callout.tsx`, `paste/` (filter + handler), `links.ts` (allowlist, guard), `locale/fr.ts` (complete
   BlockNote dictionary + Harvey editor strings), `slash-menu.ts`, `theme.css`, `announcer.ts`, `shortcut-scope.ts`.
   The spike folder stays as it is (dev-only); production code never imports from `ui/spike/`.
3. **Schema = ADR-006 block set.** paragraph, heading (1–3, toggleable headings off), bulleted / numbered / check
   list, toggle list, quote, callout (custom, `variant`: `info` | `warning` | `success` | `error`), code block
   (`language`, default `text`), table (headers on), divider. Image, video, audio, file and page break are removed.
   Inline: text with styles (bold, italic, underline, strike, code, text and background colour) and link.
   `mention` / `date` are **not** in this schema: `createHarveySchema()` takes extra inline specs so #51 adds them.
4. **Colours.** The JSON keeps BlockNote's colour names (what #49 validates); `theme.css` maps each to the list palette
   tokens (`--liste-*` for text, `--liste-*-fond` for backgrounds), except gray → neutral pair (`--texte-secondaire` /
   `--surface-separateur`, see design/ui-notes.md). The mapping is ui's call, recorded there.
5. **Slash menu.** Exactly these items, in this order, French labels and aliases: Texte, Titre 1, Titre 2, Titre 3,
   Liste à puces, Liste numérotée, Liste de tâches, Liste dépliable, Citation, Encadré, Code, Tableau, Séparateur.
   Grouped as the design says. Filtering matches label and aliases, accent- and case-insensitive (`liste a puce`
   finds « Liste à puces »). Emoji and media items removed.
6. **Dictionary.** `locale/fr.ts` = BlockNote `fr` + every gap of ADR-006 (French section) + Harvey strings
   (placeholder « Saisissez « / » pour les commandes… », callout variants, notices, link errors, announcements).
   A test fails when a key of BlockNote's `en` dictionary is missing or still identical to English (with an explicit,
   commented exception list for strings that are legitimately the same, e.g. « Code »).
7. **Paste sanitiser.** The spike filter, lifted as a pure module, plus the review fixes: nested lists in
   `wrapContent`, Word `lfoN` ids split adjacent lists, VS Code clipboard (`vscode-editor-data`) becomes a code block,
   `<b><span style="font-weight:normal">` resolves to not-bold (inline style wins over the ancestor tag, one level of
   inheritance — open question 8 of ADR-006). The sanitiser runs **before** BlockNote's HTML import, on clipboard
   paste and on HTML drops. It returns `{ html, removed: { media: number, links: number } }`.
8. **Internal clipboard (`blocknote/html`) is filtered too** (ADR-006 open question 6), with an allowlist variant that
   additionally keeps the `data-*` attributes the schema's own blocks need (callout variant, and those #51 registers).
   Another app can forge that clipboard type, so trusting it is not worth the risk.
9. **Links.** Allowed schemes exactly `https`, `mailto`, `tel`, `harvey` (TS mirror of #49/#48's constant). Any
   other link becomes plain text: on paste, on `⌘K` / toolbar entry (the popover shows « Lien non autorisé » and does
   not apply it), through the API (transaction guard), **and on load**: `value` is sanitised before it becomes the
   editor content (ADR-006 review finding), without emitting `onChange` for that normalisation.
10. **Link click.** A click (or `↩` on a focused link in read-only) calls `openLink(href)`; default navigation is
    always prevented; `window.open` is never used. In edit mode a plain click places the caret and shows the link
    popover with « Ouvrir »; `⌘`-click opens (Notion-like). Read-only: a plain click opens.
11. **`⌘K`.** Inside an editor that has the focus, `⌘K` is the link shortcut. The global search shortcut must not
    fire then (`api-contract.md` §3); the palette stays reachable from the toolbar search field. No new shortcut is
    introduced for the palette inside the editor.
12. **Undo / redo.** BlockNote's history with `⌘Z` / `⇧⌘Z`; Tauri's default Edit menu is kept (ADR-006 run 3 pass).
13. **Drag and drop.** Side-menu block drag in the document variant; compact keeps the side menu if the design says
    so (ux decides, schema unchanged). `tauri.conf.json` **and** `tauri.dev.conf.json` / `tauri.e2e.conf.json` set
    `dragDropEnabled: false` on the main window (it hosts editors, ADR-006): the dev and e2e files redefine `windows`,
    and Tauri's config merge replaces arrays whole, so a flag set only in the base file is lost there. The capture-phase file-drop guard (window and editor) is lifted, so a Finder drop
    never inserts, navigates or uploads.
14. **IME.** Never replace or re-set the editor content while a composition is in progress: a `value` prop change
    that arrives during composition is deferred until `compositionend`; `onChange` is not emitted mid-composition
    (emitted once at the end, before anything deferred is looked at). The deferred value is then applied only if the
    composition left the document unchanged; if the user typed, their text wins (no characters lost) and the deferred
    value is dropped. Covered by tests that simulate composition events.
15. **`value` / `onChange` model.** `value` is read as initial content and re-applied only when it differs from the
    last JSON the editor knows about, i.e. the last one it emitted **or applied** (so a parent echoing `onChange` back is a
    no-op, no cursor jump, while a form `reset()` back to a value equal to an older emission still re-applies). `onChange` emits
    the editor document JSON (block array), `null` when the document is empty (one empty paragraph). The component
    never computes the plain text (Rust does, #49).
16. **Modes.** `readOnly` (content selectable, links clickable, no menus, no side menu, no placeholder), `disabled`
    (added prop: like read-only plus dimmed, not focusable, links not clickable, `aria-disabled`; used by the form adapter), focus ring
    on the editor frame using `--ring`.
17. **Theming.** `theme.css` maps BlockNote's `--bn-*` and the shadcn variables to brand tokens only (no literal);
    compact = `--font-ui`, document = `--font-lecture` with a comfortable measure (`--texte-note-corps-largeur-max`),
    menus/toolbars always `--font-ui`; selection colour, heading and bold styles set; light/dark from `tokens.css`;
    `prefers-reduced-motion` disables menu/drag animations. Per ADR-006 Theming: override shadcn components instead
    of copying the `@theme` type-scale shim.
18. **Accessibility.** `ariaLabel` on the editable region (`role="textbox"`, `aria-multiline`); toolbar and menus
    keyboard reachable (slash menu ↑/↓/↩/Échap, formatting toolbar reachable with a documented key, e.g. `⌥F10` or
    Tab from the popover — ux decides); a polite live region announces block type changes (« Titre 1 », « Liste à
    puces »…) from the slash menu, Markdown shortcuts and the toolbar, and the paste notice.
19. **Paste notice.** When `removed.media > 0` or `removed.links > 0`, a discreet inline notice under the editor
    (`role="status"`): « Images distantes retirées », « N lien(s) non autorisé(s) retiré(s) », or both; auto-hides
    after a few seconds or on the next edit; never contains document content.
20. **No content in logs.** No `console.*` of document content, hrefs or clipboard text anywhere in `ui/src/components/editor/`;
    a test spies on `console` during paste / link rejection / errors and asserts nothing is logged with content.
21. **`onMentionSearch`.** Optional prop, typed per #51's `MentionProvider.search` shape, accepted and unused in this
    feature (documented as the #51 slot).

## 4. Out of scope

`@` mentions and `@date` (#51), autosave and concurrency (#52), focus mode and the perf fixture/CI latency (#53),
Rust validation and Markdown (#49), the real link opener and `<ExternalLink>` (#48), the shortcut registry itself
(#40), the generic form `Field` / toasts (#41). No screen embeds the editor yet (consumers come with #58 etc.).

## 5. Work plan

| # | Node | Task | Depends on |
| --- | --- | --- | --- |
| 1 | ux | Interaction design: states, flows, keyboard, compact vs document chrome, notice and link popover behaviour; low-fi frames in Harvey.figcraft (Google Drive), page « Editor (#50) · low-fi »; hand off to ui | — |
| 2 | ui | Hi-fi frames in Harvey.figcraft (Google Drive), page « Editor (#50) · hi-fi » (light + dark, both variants, every block, menus, popover, drag, modes, notice) with `Harvey · Couleurs` / `Harvey · Dimensions`; colour mapping and token notes; PNG exports under the feature's `design/` | 1 |
| 3 | back | `dragDropEnabled: false` on the main window of `tauri.conf.json`, `tauri.dev.conf.json` and `tauri.e2e.conf.json` + a Rust test that every window in those three files that can host an editor has it; e2e manual checklist entries for paste and IME (no screen hosts the editor in the e2e build yet) | — |
| 4 | front | Editor core, no visual: package moves, schema + callout, paste sanitiser (+ fixes, `blocknote/html` variant), links (allowlist, guard, load-time sanitiser), `openLink` stub, French dictionary + completeness test, slash-menu item list + filter, IME deferral helper, shortcut-scope helper; update `ui/scripts/check-no-spike.ts` and its test (it fails the build on any `blocknote` / `prosemirror` text in `ui/dist`, which a shipped editor, even the `blocknote/html` MIME string, will contain: narrow it to spike assets, keep the xl guard); Vitest | — |
| 5 | front | `RichTextEditor` + `RichTextField` + `theme.css` + notice + announcer, to the validated design; Vitest + Testing Library; ui review | 2, 4 |

Merge order: 3 and 4 when ready; 1 → 2 merged before 5 starts.

## 6. Acceptance (from the issue)

- figcraft design produced and validated before UI code (tasks 1–2 merged before 5).
- All FR-41 blocks, French slash menu, Markdown shortcuts, undo/redo, block drag.
- Paste from Word/web keeps structure, strips images/media, filters links, shows the notice.
- Link clicks only through `openLink`; no in-webview navigation.
- Compact and document variants themed in light and dark.
- IME composition never loses or duplicates characters (tests + manual checklist).
- `RichTextField` available.

## 7. Tests and gates

- Vitest + Testing Library: render each block type from JSON; slash menu filtering and keyboard selection;
  readOnly / disabled; `onChange` emission (incl. echo no-op, null on empty, no emit mid-composition); link click →
  `openLink`; `⌘K` contract; announcer; notice.
- Sanitiser unit tests with the spike's fixtures (Word mso and WebKit, Google Docs, Pages, Safari, Chrome, Notes,
  TextEdit, Excel, WordCraft, hostile) plus `<img src="https://…">`, `javascript:` links, nested tables, nested
  lists, VS Code, `blocknote/html` forged payload.
- Frontend coverage ≥ 90 % (`src/**`), `bun run --cwd ui test`, `typecheck`, `biome ci`, `check:no-spike` green (as updated by task 4: spike assets only);
  `cargo test -p harvey-app` for the config test.
- Manual checklist (ADR-006 runbook style) for the WKWebView paste / IME / drag checks on the production build, for the
  user to run once a screen hosts the editor.
