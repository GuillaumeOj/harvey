# Settings window UX: layout, states, copy, keyboard (#42)

Input to `ui` (frames) and `front` (behaviour). Sources: `ux-brief.md`, `spec.md` (decisions 1–5, 7–11),
`api-contract.md`, the #40 shell UX (`shell-ux.md`), SPEC §8.1, §9.3, NFR-05, NFR-07. Everything is a decision unless
marked *proposal for ui* (a size or token `ui` may adjust once drawn). Vocabulary: **sidebar** = liste des sections,
**section** = section de Réglages.

The window is the Réglages window of a native Mac app: sober, warm, quiet. It reuses the #40 vocabulary (sidebar item
states, full `--ring` focus, minimal line style, vouvoiement, no exclamation marks).

## 1. Window layout and sizes

| Part | Rule |
|------|------|
| Window | Default **760 × 540**, minimum **640 × 460** (both confirmed). Resizable in both directions, **no maximum**. Not fullscreen-able; the green zoom button is disabled (resizing by drag only). Overlay title bar, native traffic lights, native title hidden. |
| Window title | The native title is the static « Réglages » (`settings.window_title`, set in `tauri.conf.json`); it is not drawn (the content header draws the section name as the `h1`). The webview does not change it per section: `core:window:allow-set-title` is outside the checker's allowed core permissions (`ALLOWED_CORE_PERMISSIONS`) and spec decision 6 grants only four. |
| Sidebar | **200 px** wide *(proposal)*, fixed, never collapsible, `sidebar` vibrancy (opaque `--surface-barre-laterale` under reduced transparency, same rule as #40). |
| Sidebar header | 52 px high, same as the #40 header: holds the traffic lights (x 16, y 20, the value #40 verified in `shell-ux.md`; `ui` confirms in the frame), a drag region, no title, no control. The list starts below it. |
| Content | Opaque `bg-background`, to the right of the sidebar. Own scroll. |
| Content header | 52 px high, fixed (does not scroll). Section name as the page `h1`, `text-base` semibold, left-aligned at the content's 24 px inset. A drag region everywhere. Hairline `--border` below it **only while the body is scrolled** (none at rest). |
| Content body | Scrolls under the header. Padding 24 px (sides), 8 px top, 32 px bottom. The column is **max 600 px**, centred in the available width. At the default size the column is 536 px (760 − 200 − 2 × 24). |
| Minimum | At 640 px: content 440 px, column 392 px. Rows must still work there (see 3.1). |

### Resize behaviour

- The sidebar keeps 200 px; the content takes the rest. Wider than 848 px (600 + 200 + 48) the column stays 600 px
  and centres, the extra width is blank margin. No second breakpoint.
- Height only changes how much of the section is visible. The sidebar list is never scrolled at the minimum height
  (52 + 10 × 32 + separator and padding ≈ 420 < 460). Under larger text (§8) the list scrolls on its own.
- Window position and size are saved by Rust (spec decision 5). The section is saved by the webview.

### Why a sidebar (confirmed)

Ten sections do not fit as toolbar tabs at 640 px, and later issues add content to each. A sidebar keeps every label
visible, reuses the #40 item component and works with ↑ / ↓. Toolbar tabs are rejected.

## 2. The section list

`nav` landmark, one item per section, in this exact order. The ten items are one list; **À propos is last and
set apart by a hairline separator above it** (`--sidebar-border`, 8 px vertical margin), not pinned to the bottom
(a pinned item would drift away from the list in a tall window, and ↑ / ↓ must read as one list).

| # | Section id (`SettingsSection`) | Label | Lucide icon | Later issue |
|---|--------------------------------|-------|-------------|-------------|
| 1 | `general` | Général | `sliders-horizontal` | #43 |
| 2 | `reference_lists` | Listes de référence | `list` | #44 |
| 3 | `numbering` | Numérotation | `hash` | #72 |
| 4 | `calendar` | Agenda & rappels | `calendar-clock` | #102 |
| 5 | `time_billing` | Temps & facturation | `receipt` | #92 |
| 6 | `backup` | Sauvegarde | `hard-drive` | #66, #67 |
| 7 | `claude_connector` | Connecteur Claude | `plug` | #114 |
| 8 | `widget_menu_bar` | Widget & barre de menus | `panel-top` | #86 |
| 9 | `startup` | Démarrage | `power` | #47 |
| — | separator | | | |
| 10 | `about` | À propos | `info` | this issue |

Icons are Lucide, 16 px, `aria-hidden`, component instances in the figcraft file. `ui` may swap one for a Harvey
glyph if it is clearly better; both sides keep one name per section.

### Item states

Item: row 32 px high *(proposal)*, 8 px side margin, radius as #40 items, 16 px icon, 8 px gap, label `text-sm`.
All states exist in light and dark.

| State | Look |
|-------|------|
| Rest | Icon and label at the secondary foreground, transparent. |
| Hover | `--sidebar-accent` at reduced strength (same token as #40 hover). |
| Selected | `--sidebar-accent` with `--sidebar-accent-foreground`, label medium weight. `aria-selected="true"`. Hover on the selected item keeps the selected look. |
| Focus-visible | Full `--ring` (2 px, 2 px offset), keyboard focus only. |
| Pressed | Selected-looking fill one step deeper, no movement. |
| Window inactive | Selected fill stays, foreground goes to the muted level (as #40). |

There is no disabled state: navigation always works (including in maintenance and error).

### Pattern and roles

`<nav aria-label="Sections des réglages">` containing a vertical `role="tablist"`; each item is `role="tab"` with
`aria-selected`, `aria-controls` the panel, roving `tabindex` (selected = 0, others = −1). The panel is
`role="tabpanel"` labelled by the selected tab. **Selection follows focus** (↑ / ↓ moves and shows the section at once):
content is cheap and this is how System Settings behaves.

## 3. Generic section layout (for the later issues)

Content body, top to bottom: optional section intro (one `text-sm` secondary line, max 2 lines), the maintenance banner
if active (§6, it is above the groups), then the **groups**. 24 px between groups.

### 3.1 Group and row

- **Group** = optional title (`text-xs` medium, secondary, above the card, 8 px gap) + a card: `--surface` fill,
  1 px `--border`, radius as #40 cards, rows separated by 1 px hairlines inside. The title is an `h2`; the card is
  `role="group"` labelled by it. A group without a title is allowed (then `aria-label` is required).
- **Row** (`SettingRow`): min height 44 px, padding 12 × 16 px. Two columns:
  - Leading: **label** (`text-sm`, medium, foreground) and, under it, **help text** (`text-xs`, secondary, wraps,
    max 2 lines in the design; longer help is the section's choice).
  - Trailing: the **control**, right-aligned, vertically centred on the first line. Control column min 128 px, max
    280 px (a text field is 200 px by default).
- At the minimum width (column 392 px) the leading column shrinks and wraps; the control keeps its width. If the
  control is wider than 160 px and the label cannot fit in 160 px, the control **moves under the label**, full width
  of the row (stacked row). `ui` draws the stacked variant once.

### Sample controls to draw

A toggle (`Interrupteur`, on and off), a select (`Sélection`, closed and with a value), a short text field (200 px).
Drawn with the Brand guide components; #41 replaces them later without changing the row.

### Row states

| State | Look and behaviour |
|-------|--------------------|
| Rest | As above. Hover: no row hover (the control has its own). |
| Focus | The control shows the full `--ring`. The row itself has no ring. |
| Saving | Nothing visible for a toggle or select (instant, optimistic). A text field shows nothing until saved. |
| Saved | « Enregistré » feedback, §3.2. |
| Disabled (maintenance) | The control is disabled (native `disabled`), at the usual disabled opacity. Label and help stay at full contrast: they are still readable and VoiceOver reads the control as « estompé ». The cursor is `not-allowed` over the control only. |
| Inline validation error | The control gets `aria-invalid="true"` and a `--destructive` border. Under the control, right-aligned to the control column and wrapping within it (max 280 px): `circle-alert` icon 14 px + the catalog message, `text-xs`, `--destructive`. `aria-describedby` lists the error (and the help text). The optimistic value has rolled back, so the control shows the last saved value. The message stays until the next change in this row, or until the user leaves the row after reading it (blur clears it). It is not a toast and it moves nothing else: the row grows. |
| Write failed (`Storage` / `Internal`) | Same look as a validation error, message `error.storage` or `error.internal`. |

### 3.2 Autosave feedback « Enregistré »

There is **no Save button** anywhere.

- **Where.** On the row, immediately to the **left of the control**, vertically centred on it, right-aligned: a
  `check` icon (14 px) + « Enregistré » (`text-xs`, secondary foreground; `--statut-succes` on the icon only). It sits in the
  gap between the label column and the control and is absolutely positioned, so it never shifts the layout. If the
  gap is too narrow (stacked row), it moves under the control, right-aligned. It is **not** in the window header: the
  feedback belongs to the row that changed.
- **When.** After the write is confirmed (not on the keystroke). A toggle or select saves at once; a text field saves
  on blur, `↩` or after the 600 ms debounce (spec decision 9). Two quick edits restart the timer.
- **How long.** Visible **2 s**, then a 150 ms fade (`--duree`). Instant under reduced motion. A new edit, an
  error or maintenance removes it at once.
- **VoiceOver.** The visible text is `aria-hidden` (it would be re-read with every row otherwise). One **window-level
  live region** (`role="status"`, `aria-live="polite"`, `aria-atomic="true"`, visually hidden, always in the DOM)
  receives « {label} : enregistré » (e.g. « Langue : enregistré »). Errors are not announced by this region. The inline error message carries `role="alert"`, so a screen reader reads it when it
  appears even though the failed field keeps focus (an `aria-describedby` link alone is not re-announced for the
  focused field). `aria-describedby` still lists it for later visits. Do not announce on the initial
  load.

### 3.3 Long sections

The content header and the sidebar stay fixed; only the body scrolls (decision). The hairline under the header shows
once the body is scrolled. Scroll position resets to the top when the section changes. A section never makes the
window taller than the user's size.

## 4. Placeholder section

Used by nine sections. Minimal line style, same family as the #40 « Bientôt disponible » page, adapted to the
window's quieter tone. Centred block in the content body, max 320 px wide, a little above the vertical middle:

1. The section's own icon at 40 px in a 72 px circle, 1.5 px line in `--texte-secondaire`, no fill (a Lucide
   component instance, not a new illustration).
2. `h2`: « Disponible dans une prochaine version » (`text-base` medium, centred).
3. One sentence: « Cette section n’est pas encore prête. Elle arrivera dans une prochaine version de Harvey. » (muted,
   `text-sm`, centred; the same wording as the existing `page.placeholder.body`). It does not insert the section name:
   the names do not agree in gender and number (« Général n’est pas… », « Listes de référence n’est pas… »).

No button, no link. The content header's `h1` shows the section's name, as for every section.
Placeholder shows in the same panel in maintenance and error: it has nothing to disable.

## 5. À propos

Built in full. Content column 600 px max, centred. Read-only, so maintenance disables nothing here.

```
            [ app icon 96 ]
               Harvey
             Version 0.1.0

  INFORMATIONS
  ┌──────────────────────────────────┐
  │ Version                    0.1.0 │
  │ Version du schéma              7 │
  │ Build                 Production │
  └──────────────────────────────────┘

  POLICES
  ┌──────────────────────────────────┐
  │ Inter         SIL Open Font License 1.1 │
  │ Newsreader    SIL Open Font License 1.1 │
  │ JetBrains Mono SIL Open Font License 1.1│
  └──────────────────────────────────┘

  DONNÉES STOCKÉES LOCALEMENT
  Toutes vos données restent sur ce Mac. …

  [ room for a future « Documentation du schéma » row ]
```

- **Icon.** `brand/icon/preview/harvey-icon-default-1024.png` (dark appearance: `harvey-icon-dark-1024.png`),
  scaled to 96 × 96, no extra shadow or border (the icon carries its own). Decorative: `alt=""`.
- **Title block.** The content header's `h1` is « À propos »; the block's « Harvey » is a plain styled `p`
  (Newsreader, 28 px *(proposal)*) with « Version 0.1.0 » under it (`text-sm`,
  secondary). 16 px under the icon, 4 px between the two lines.
- **Informations** group: three read-only rows (label left, value right, value in `JetBrains Mono` for the two
  numbers, plain for the build). Text is selectable. Values come from `settings_about`:
  - Version: `version` (`0.1.0`).
  - Version du schéma: `schema_version`, the number alone.
  - Build: « Production » (`release`) or « Développement » (`dev`).
- **Polices** group: one row per font, name left (set in the font itself, so the row doubles as a specimen),
  « SIL Open Font License 1.1 » right in the secondary foreground. Static, from the catalog. No link (no link
  opener yet, spec decision 11).
- **Données stockées localement**: a group title then one wrapping paragraph (one text node, `text-sm`, muted
  foreground, max 480 px):
  « Toutes vos données restent sur ce Mac. Harvey ne les envoie à aucun serveur : vos clients, vos dossiers et votre
  temps sont enregistrés uniquement dans une base de données locale. »
  *Caveat for lead:* later issues (#114 Connecteur Claude, calendar access) may let data leave the base under the
  user's control. Revisit the sentence then; it is true for this issue.
- **Room for the schema link.** After the paragraph, 16 px of space and a reserved row slot « Documentation du
  schéma » (`external-link` icon). **Not drawn, not rendered in this issue**; the frame shows an empty dashed
  placeholder only in the annotation layer, so #48 can add it without reflow of the other blocks.
- **Loading / error:** see §6.

## 6. Window states

### 6.1 First open

No saved state: **Général** selected, window centred over the main window (or the main screen if `main` is closed,
spec decision 2), default 760 × 540. Focus goes to the selected item of the section list. The content shows
Général's placeholder. No animation beyond the OS window appearance.

### 6.2 Reopened

Last section selected (`ui.settings_section`), last frame restored (clamped to a visible screen). Focus on the
selected sidebar item. Scroll position is not restored (top). `⌘,` while open: no change of section, the window comes
to front and focus returns to where it was.

### 6.3 Maintenance banner

Shown while `maintenance_changed { active: true }`. It sits at the top of the content body (above the groups; on
À propos and the placeholder it still shows), full column width, scrolls with the body (it is not sticky). `role="status"`,
polite, so it is announced when it appears.

- Look: card in a warm warning tint (`--statut-attention-fond`, existing in `brand/tokens.json`), 1 px matching border, `wrench` icon 16 px,
  title (`text-sm` medium) and body (`text-sm`).
- **On:** title « Maintenance en cours » / body « Harvey effectue une opération sur la base de données. Les réglages sont en
  lecture seule jusqu’à la fin de l’opération. » (neutral on purpose: `maintenance_status` is `active` for any `Held(_)`,
  a migration as well as a restore, and the event carries no operation.)
- **Off:** the banner changes to a success look (`--statut-succes-fond`, `check` icon) for **4 s**, then disappears:
  title « Maintenance terminée » / body « Vous pouvez de nouveau modifier les réglages. » Also announced (polite).
  Instant swap under reduced motion; the controls re-enable at once, not after the 4 s.
- **Controls:** every `SettingRow` control is disabled and a pending « Enregistré » or error is cleared. A text
  field with a pending debounce at the moment of switching on is not written; the row rolls back (the contract's
  `Maintenance` row). Navigation between sections still works: the sidebar and all keyboard navigation are unaffected.
- A `Maintenance` error from `settings_update` outside the event (the event came late) shows the banner too and rolls
  the row back; it does not also show a row error.

### 6.4 Loading

The app is still starting and the settings commands wait for it (spec: they wait for startup). The window **chrome
renders at once**: sidebar, content header (section name) and the selection are static and usable. In the content body:

- Placeholder sections: nothing to load, rendered at once.
- Row sections: **3 skeleton rows** in a group card (label bar 140 px, help bar 220 px, control bar 96 px, muted
  pulse; no pulse under reduced motion, plain muted bars). The body has `aria-busy="true"`.
- À propos: the icon and « Harvey » render at once; the three value cells of Informations show skeleton bars;
  licences and local-data copy render at once (static).
- No spinner, no text. After 8 s still loading, show the error state (6.5), which offers Réessayer.

### 6.5 Error

A read command fails (`settings_get`, `settings_about`, `maintenance_status`: `Storage`, `Internal`, or `Maintenance`). In the
content body, centred like the placeholder, line style: `circle-alert` 40 px in the 72 px circle, `h2`
« Impossible d’afficher cette section », sentence = the `AppError` catalog message (`error.storage`: « L’enregistrement
a échoué. Réessayez. » is wrong for a read, so read errors use the two read-specific strings below), and a secondary
button « Réessayer » that refetches. Navigation stays usable. A failed `maintenance_status` is silent (the banner
assumes inactive; writes surface `Maintenance` if wrong).

| Cause | Sentence |
|-------|----------|
| `Storage` | « Harvey ne parvient pas à lire ses données. Réessayez dans un instant. » |
| `Internal` and others | « Une erreur inattendue est survenue. Réessayez dans un instant. » |
| `Maintenance` | **No error block.** The database is locked, so a read of a Shared key or `settings_about` can be refused while the banner is on. Keep the last fetched data (or the loading state if there is none), show the maintenance banner (§6.3) and refetch the failed queries when `maintenance_changed { active: false }` arrives. |

Write failures stay on the row (§3.1) and reuse `error.storage` / `error.internal` from the catalog, unchanged.

## 7. Keyboard map

| Keys | Action |
|------|--------|
| `⌘,` | From any window: opens the settings window or brings it to front (re-focus). Handled in Rust (spec decision 4). |
| `⌘W` | Closes the settings window (menu « Fermer la fenêtre »). Never quits the app. Saves the frame. |
| `Échap` | Does nothing. (Inside an open select or menu it closes that popup as usual.) |
| `Tab` / `⇧Tab` | Moves **between the list and the content**: sidebar (one stop, the selected item) → content body (its controls in order) → back. The list is one tab stop (roving tabindex). |
| `↑` / `↓` | In the list: previous / next section, and the section shows at once. Stops at the ends (no wrap). |
| `Home` / `End` | In the list: first / last section. |
| `⌘⇧]` / `⌘⇧[` | Next / previous section, from anywhere in the window (macOS tab convention). Stops at the ends. *Webview-only, not in the native menu.* |
| `Space` / `↩` | On a toggle or select: its usual action. In a text field `↩` saves immediately. |
| `⌘1`…`⌘9` | Not used here (ten sections do not fit one digit each). |

Focus rules:

- Opening the window focuses the selected sidebar item.
- Changing section with `⌘⇧]` / `⌘⇧[` or ↑ / ↓ keeps focus in the list (so repeated presses keep working). `↩` or `Tab`
  moves into the content.
- From the list, `Tab` goes to the first control of the content, or to the panel itself (`tabindex="0"`) if the
  section has no control (placeholder, À propos), so its text can be read with VoiceOver.
- No section ever steals focus on load. A write error leaves focus on the failed control.
- Focus ring: full `--ring` everywhere, keyboard focus only.

## 8. Accessibility

### Landmarks and roles

| Element | Role / attribute | Accessible name |
|---------|------------------|-----------------|
| Window | native | « Réglages » (static native title) |
| Section list | `<nav>` | « Sections des réglages » |
| List | `tablist`, `aria-orientation="vertical"` | « Sections des réglages » |
| Item | `tab`, `aria-selected`, `aria-controls` | the label (« Général », …), icon `aria-hidden` |
| Content header | `<header>` | — (holds the `h1`) |
| `h1` | heading level 1 | the section name |
| Content area | `<main>` (keeps its landmark role) containing one `<div role="tabpanel">`: `aria-labelledby` the tab, `aria-busy` while loading. `role="tabpanel"` is never put on the `<main>` itself, it would replace the landmark role | the section name |
| Maintenance banner | `role="status"`, `aria-live="polite"` | its own text |
| Group | `role="group"`, `aria-labelledby` the `h2` | the group title |
| Row control | native control, `aria-describedby` help (and error) | the row label, via `<label>` |
| Invalid control | `aria-invalid="true"` | — |
| Save live region | `role="status"`, `aria-live="polite"`, `aria-atomic="true"`, hidden | « {label} : enregistré » |
| App icon in À propos | `alt=""` | decorative |
| Error / loading blocks | `role="alert"` for the error block; loading uses `aria-busy` | the text |

### VoiceOver reading

- Opening the window: « Réglages, fenêtre », then focus lands on the selected tab. Landing on a tab: « Général, onglet, 1 sur 10, sélectionné ».
  (The count includes À propos.)
- Banner: announced when it appears, reading title then body.
- Disabled controls read as « estompé », the help text is still read.

### Variants

| Variant | Rule |
|---------|------|
| Light / dark | Everything above in both. The À propos icon has a dark file. Contrast table is `ui`'s deliverable (text on every background, and non-text: control borders, focus ring, toggle, separator). |
| Reduced motion | `--duree` → 0: « Enregistré » fade, banner swap and skeleton pulse are instant or static. |
| Larger text | Type scale in rem up to 200 %. **Sidebar** width grows with the root size (12.5 rem), row height `min-height` 2 rem, a label that still does not fit truncates with an ellipsis and a tooltip with the full text, the list scrolls on its own. **Rows** wrap, the stacked row layout applies earlier. The window keeps its minimum in px. |
| Reduced transparency | Sidebar opaque `--surface-barre-laterale`, same as #40. |

## 9. What `ui` draws

Page `Settings window` in `Harvey.figcraft` (Drive), English layer names, French copy, each frame light and dark:

1. Default window 760 × 540 on Général (placeholder content), first-open look.
2. Minimum window 640 × 460, and a wide 1 100 × 700 (column stops at 600).
3. Sidebar item state strip: rest, hover, selected, focus-visible, pressed, window inactive; the separator above
   À propos.
4. The generic section: header, intro line, two groups with sample rows (toggle on/off, select, text field), the
   stacked row, and the long scrolled variant with the header hairline.
5. Row state strip: rest, focus, saved (« Enregistré »), disabled, validation error (under the control), write error.
6. Maintenance: banner on, banner off (success), and a section with disabled rows under it.
7. Placeholder (one frame is enough, it is the same for nine sections).
8. À propos, full, with the dashed annotation for the future schema link.
9. Loading (row skeletons and À propos skeleton) and error.
10. Larger text at 150 % and 200 % (sidebar and one group).

Sizes marked *proposal* go to `brand/tokens.json`. No new tint is needed: the banner reuses `--statut-attention-fond` and `--statut-succes-fond`.

## 10. Visible strings and i18n keys

Vouvoiement, plain, no exclamation mark. Typography: non-breaking space (U+00A0) before `:`, `?`, `!`, `;` and inside
« »; `’` U+2019; `…` U+2026. The table shows normal spaces. Keys are flat, sorted in `fr.json`.
`settings.*` only; existing `error.*` is reused unchanged.

### Sections and navigation

| Key | French |
|-----|--------|
| `settings.nav.label` | Sections des réglages |
| `settings.section.general` | Général |
| `settings.section.reference_lists` | Listes de référence |
| `settings.section.numbering` | Numérotation |
| `settings.section.calendar` | Agenda & rappels |
| `settings.section.time_billing` | Temps & facturation |
| `settings.section.backup` | Sauvegarde |
| `settings.section.claude_connector` | Connecteur Claude |
| `settings.section.widget_menu_bar` | Widget & barre de menus |
| `settings.section.startup` | Démarrage |
| `settings.section.about` | À propos |
| `settings.window_title` | Réglages |

The section keys equal the `SettingsSection` values, so `labelKey` is `settings.section.${id}`.

### Rows, autosave, validation

| Key | French |
|-----|--------|
| `settings.saved` | Enregistré |
| `settings.saved_announce` | {label} : enregistré |
| `settings.row.invalid` | Valeur non valide. |
| `settings.error.unknown_key` | Ce réglage n’existe pas. |
| `settings.error.invalid_type` | Cette valeur n’a pas le bon format. |

`settings.invalid_type` and `settings.unknown_key` (the contract's validator keys) map to the two `settings.error.*`
strings; any other validator key is looked up in the catalog under that key by the section's issue, with
`settings.row.invalid` as the fallback. Write failures use `error.storage` and `error.internal`.

### Placeholder

| Key | French |
|-----|--------|
| `settings.placeholder.title` | Disponible dans une prochaine version |
| `settings.placeholder.body` | Cette section n’est pas encore prête. Elle arrivera dans une prochaine version de Harvey. |

### À propos

| Key | French |
|-----|--------|
| `settings.about.app_name` | Harvey |
| `settings.about.version_line` | Version {version} |
| `settings.about.group.info` | Informations |
| `settings.about.version` | Version |
| `settings.about.schema_version` | Version du schéma |
| `settings.about.build` | Build |
| `settings.about.build.release` | Production |
| `settings.about.build.dev` | Développement |
| `settings.about.group.fonts` | Polices |
| `settings.about.font.inter` | Inter |
| `settings.about.font.newsreader` | Newsreader |
| `settings.about.font.jetbrains_mono` | JetBrains Mono |
| `settings.about.licence_ofl` | SIL Open Font License 1.1 |
| `settings.about.group.local_data` | Données stockées localement |
| `settings.about.local_data.body` | Toutes vos données restent sur ce Mac. Harvey ne les envoie à aucun serveur : vos clients, vos dossiers et votre temps sont enregistrés uniquement dans une base de données locale. |

### Window states

| Key | French |
|-----|--------|
| `settings.maintenance.on.title` | Maintenance en cours |
| `settings.maintenance.on.body` | Harvey effectue une opération sur la base de données. Les réglages sont en lecture seule jusqu’à la fin de l’opération. |
| `settings.maintenance.off.title` | Maintenance terminée |
| `settings.maintenance.off.body` | Vous pouvez de nouveau modifier les réglages. |
| `settings.error.title` | Impossible d’afficher cette section |
| `settings.error.read_storage` | Harvey ne parvient pas à lire ses données. Réessayez dans un instant. |
| `settings.error.read_internal` | Une erreur inattendue est survenue. Réessayez dans un instant. |
| `settings.error.retry` | Réessayer |

### Accessibility

| Key | French |
|-----|--------|
| `settings.a11y.panel` | (the section name, from `settings.section.*`, no own string) |
| `settings.a11y.loading` | Chargement des réglages |

`settings.a11y.loading` is the accessible name of the loading body (`aria-label` on the busy panel); the skeleton bars
are `aria-hidden`.

## 11. Open points for the lead

- **Sentence « ne les envoie à aucun serveur »** is true for #42 only; revisit when #114 (Connecteur Claude) ships.
- **`⌘⇧]` / `⌘⇧[`** are extra chords not in the #40 registry. `front` may drop them if the settings entry has no
  shortcut layer; ↑ / ↓ and `Tab` cover the need.
- **Reading errors.** `error.storage` says « L’enregistrement a échoué », which is wrong for a read, hence the two
  `settings.error.read_*` strings.
