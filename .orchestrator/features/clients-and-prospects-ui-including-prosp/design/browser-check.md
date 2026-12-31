# Browser check of the built screens (#472)

Built UI of `f8c00e1a`, compared with the frames of this folder. No product code and no frame was changed.

Result: the drag, the drops and the keyboard work. **2 differences are wrong, 8 are visible, the rest is negligible.**

## How

- Headless Chromium 153 (Playwright's `chrome-headless-shell`), scale 2, at the size of each frame, light and dark.
- The Tauri side is a stub: a fake backend with the sample data of the frames.
- Mouse and keys are real CDP input events (`Input.dispatchMouseEvent`, `Input.dispatchKeyEvent`).
- Pictures were compared by eye. A size is given only where the page was measured. Dark was viewed at a smaller scale than light: a wrong colour would show, a 1 or 2 px shift may not.
- No app exception in the final runs.
- The sizes, the clicks, the auto-scroll and the focus loss (differences 1, 2, 4 and 9) were run a second time for this file, with the same results. The rest comes from the first run and its pictures.
- WKWebView, trackpad and VoiceOver are out of scope.

## Differences

Severity: **wrong** = to fix, **visible** = a user can see it, **negligible**.

### Wrong

| # | Frame | The frame shows | The app shows |
| --- | --- | --- | --- |
| 1 | `prospects-21`, `25`, `26`, `44`, `45` | « Transports / Vasseur »; « Droit des sociétés » in full | « Transport / s Vasseur »; « Droit des sociét… » |
| 2 | none (clients-ux §5.1, §6.3) | | Focus is lost after « Continuer la saisie » |

**1. Card names.** At 960 px, and at 1200 px with 7 columns, the name has 66 px and « Transports » needs 67.4. The 1 px border of the card is added outside the 8 px padding, so 2 px are lost; the frame draws it inside. A padding of 7 px would give 68 px (computed, not tried). The « about 66 px, just fits » of the README is a mistake of the design: it takes 67.4.

The same cause is only *visible* at 1200 px (`prospects-20` and the other 1200 px boards): « Paul Dupont » takes 2 lines instead of 1 (75.3 px for 75.6), « Les Amis du / Marais » breaks elsewhere, and a card is about 2 px taller.

**2. Focus.** Type in « Marquer comme perdu », press `Échap`, then « Continuer la saisie » or `Échap` again. The dialog stays open but the focus is on `<body>`, still there after 1 s. `Tab` brings it back to Motif. « Nouveau client » does the same after the second `Échap`. « Abandonner » is right: the focus goes to the card. `DiscardDialog` is opened without `onReturnFocus` (`QuickCreateModal.tsx:273`); `main` has the same line, so this branch did not bring it.

### Visible

| # | Frame | The frame shows | The app shows |
| --- | --- | --- | --- |
| 3 | `clients-10`, `prospects-32`, `record-26` | « La base de données est momentanément indisponible. » | « L’enregistrement a échoué. Réessayez. » for a failed read (existing text `error.storage`) |
| 3 | `prospects-58` (failed write) | both sentences | the first one only |
| 4 | `prospects-50` | toast on 1 line | on 2 lines: the hidden « Fermer » button keeps its room at the right. Same gap in `record-70`, without a wrap |
| 5 | `clients-06`, `prospects-29` | empty state centred vertically | near the top |
| 6 | `record-20` to `24`, `28` to `31` | a dot on Statut only | a dot on Domaine envisagé and Source too when they have a value (`RefValuePicker`; the colours are test data) |
| 7 | `clients-02`, `03`, `prospects-02`, `27` | « Tout effacer » beside one chip; the badge of « Filtrer » counts values (2) | no « Tout effacer » below 2 chips; the badge counts filters (1). Kit behaviour, not changed by this branch |
| 8 | `clients-68b`, `record-43` (text too long) | under the field, the error alone | the help, then the error |
| 9 | `record-40`, `42`, `45` | the whole billing dialog | N° de TVA is cut and the body scrolls: the dialog stops at 85vh (816 px at a height of 960). `record-40` measured: 756 px of content for 693 |
| 10 | `prospects-61`, `record-30` | highlighted menu item in pink; ring on the card while its menu is open (`61`) | highlight in grey (existing kit style); no ring |

### Negligible

| Frame | The frame shows | The app shows |
| --- | --- | --- |
| `prospects-50`, `55a`, `55b`, `58` | ring on the focused card | the right card has the focus, but no ring after a mouse drop. After `Échap` (`46`) the ring is there |
| `prospects-22`, `25`, `26`, `44`, `45` | rounded scroll thumb on a track | thumb with a flat top, no track |
| `clients-60` to `69`, `prospects-70`, `71` | empty « Non renseigné » muted | in the normal text colour |
| `prospects-70`, `71` | no help under Premier contact | « Exemple : 25/03/2026 » |
| lists and board | search field about 320 px wide | 416 px |
| `record-20` to `24`, `28` | hint under the contact card in small text | slightly larger |
| `record-25` | two bars for the title | one, so the content moves down once loaded |
| `record-25`, `26` | « Prospects » in the breadcrumb | « Clients »: the check opened a client |
| `record-27` | thin icon | thicker icon |
| `record-51` | text on 1 line | on 2 lines |
| `record-29` (150 %) | labels above the values | beside them. The section is 33 rem wide and the rule is « below 32 rem », so the app follows the rule |
| `clients-12`, `prospects-22`, `record-29` (150 %) | search field in the title bar | an icon |
| `clients-09`, `10`, `prospects-31` | no sort arrow; 12 rows; header bars of several widths | sort arrow; 10 rows; bars of one width |
| dialogs, dashboard card | | a few px of spacing |

### The app is right, the frame is out of date

- `record-40`, `42`, `43`: the frames have no « (facultatif) » on SIREN and N° de TVA. clients-ux §9 asks for it on a prospect that is not being converted, and the app shows it.
- `prospects-01`: the frame cuts « Proposition envoyée ». The column is wider in the app and shows it whole.
- Hint of a converted column: 24 px from the top, as in the README. The frame has about 28.

## Screens run

90 frames, each in light and dark:

- `clients-01` to `12`, `60` to `67`, `68a`, `68b`, `68c`, `69`
- `prospects-01`, `02`, `20` to `32`, `40` to `47`, `50` to `54`, `55a`, `55b`, `58`, `60`, `61`, `70` to `72`
- `record-20` to `31`, `40` to `45`, `50`, `51`, `70`, `71a`, `71b`, `72`, `80` to `83`
- `dashboard-90`, `91`

Run, but not the same picture as the frame:

- `prospects-45`: the pointer ended on « Perdu », not on the second converted column.
- `record-43` (sheet of the six billing errors): each error was shown in the real dialog, on a prospect. Same texts, focus on the field in error. The marker « (facultatif) » is there, as in `record-40`; numbers typed without spaces were shown without spaces, the frame has them grouped.
- `record-72`: only the dialog of a live record, not the one of an archived record.
- `clients-63`: the warning about a similar contact (#60) is not in this build.
- `dashboard-90`, `91`: the backup pill did not appear with the fake backend, so it is not checked.
- `record-81` to `83` and a few lists use other contacts or other counts than the frame.

## Gestures run

### Drag

| Gesture | Result |
| --- | --- |
| Drop on an open column | card moved, announced, focus follows it |
| Drop on a lost column | reason dialog: empty submit refused, then recorded |
| Reason dialog cancelled | card back, focus on it |
| Status changed elsewhere during the reason dialog | banner, typed reason kept; submitting again records it |
| Drop on a converted column | toast, focus on the neighbour; the toast link opens the page |
| Refused billing profile, then completed | dialog on SIREN, then on N° de TVA, then converted |
| Refused billing profile, cancelled | card back, focus on it |
| Drop on « Autres statuts » | `not-allowed` cursor, card back, nothing sent |
| Release outside | card back, nothing sent |
| `Échap` with the button down, then release | card back, nothing sent, no page opened |
| Release on its own column | nothing |
| Move of 2.8 px | opens the page |
| Drag of 5 px released on the card | does not open the page; the next click does |
| Auto-scroll right and left (960 px) | 0 to 144 (the end) and back; still when the pointer is away from the edge |
| Auto-scroll bottom and top of a column of 41 cards | scrolls both ways; still in the middle |
| Card waiting for the server (move, conversion) | spinner, locked: a drag of the moved card did nothing |
| Already converted, status changed elsewhere, storage error | the right toast, the focus as in clients-ux §6.3 |

### Keyboard

| Keys | Result |
| --- | --- |
| `Tab` | view switch, « Nouveau prospect », search, Filtrer, one card, its « … », out of the board |
| Arrows, `Début`, `Fin` | as in clients-ux §6.1, empty column skipped |
| `D`, `⇧F10`, right click | open the menu; `Échap` gives the focus back to the card (`D`, `⇧F10`) |
| `↩` | opens the page, focus on the `h1` |
| Move from the menu | focus follows the card |
| Conversion from the menu | next card; for a card alone in its column, the nearest column |
| Failed move | focus on the card |
| Loss dialog | `Échap` empty: card. `↩` is a new line, `⌘↩` submits: card in its new column. Typed text then `Échap`: difference 2 |
| Billing dialog on the board | `Échap`: card. Converted: neighbour |
| Billing dialog on the page | `Échap` and saved: « Modifier ». Refused conversion cancelled: « Convertir en client ». Converted: `h1` |
| Creation, delete, page tabs, view switch | right, except difference 2 in the creation dialog |

## Not run

- `prospects-15` and `prospects-62`: sheets of variants, not compared as sheets.
- Hover states and tooltips, reduced motion, text at 200 %, `⌥⌘T`.
- A drop on a prospect deleted elsewhere (`not_found`), a move between two lost statuses, « Abandonner » in the creation dialog.

## Pictures and scripts

In a scratchpad of this machine, which can be cleared. Nothing of it is committed.

| What | Path |
| --- | --- |
| Frame at the left, app at the right, one per frame and theme (not `record-43`) | `/private/tmp/claude-501/s/652295400559/scratchpad/cmp/<frame>-<light or dark>.png` |
| App alone, scale 2 | `/private/tmp/claude-501/s/652295400559/scratchpad/shots/<frame>-<light or dark>.png` |
| Difference 1 | `/private/tmp/claude-501/s/652295400559/scratchpad/cmp/prospects-21-light.png` |
| Difference 2 | `/private/tmp/claude-501/s/652295400559/scratchpad/shots/discard-focus-lost.png` |
| Difference 3 | `/private/tmp/claude-501/s/652295400559/scratchpad/cmp/prospects-32-light.png` |
| Difference 4 | `/private/tmp/claude-501/s/652295400559/scratchpad/cmp/prospects-50-light.png` |
| Drag over an open and a lost column | `/private/tmp/claude-501/s/652295400559/scratchpad/m/G1light.png`, `/private/tmp/claude-501/s/652295400559/scratchpad/m/G1dark.png` |
| Drag over a converted column, « Autres statuts », right edge | `/private/tmp/claude-501/s/652295400559/scratchpad/m/G2light.png`, `/private/tmp/claude-501/s/652295400559/scratchpad/m/G2dark.png` |
| Script: browser and input | `/private/tmp/claude-501/s/652295400559/scratchpad/drv/drv.mjs` |
| Script: screens | `/private/tmp/claude-501/s/652295400559/scratchpad/drv/scenes.mjs` |
| Script: drag | `/private/tmp/claude-501/s/652295400559/scratchpad/drv/drag.mjs` |
| Script: keyboard | `/private/tmp/claude-501/s/652295400559/scratchpad/drv/kb.mjs` |
| Script: sizes; focus after a dialog and toast | `/private/tmp/claude-501/s/652295400559/scratchpad/drv/meas.mjs`, `/private/tmp/claude-501/s/652295400559/scratchpad/drv/extra.mjs` |
| The six errors of `record-43`, app alone | `/private/tmp/claude-501/s/652295400559/scratchpad/m/f43-light.png`, `/private/tmp/claude-501/s/652295400559/scratchpad/m/f43-dark.png` |
| Script: `record-43` | `/private/tmp/claude-501/s/652295400559/scratchpad/drv/f43.mjs` |
| Fake backend (source, bundle) | `/private/tmp/claude-501/s/652295400559/scratchpad/app/ui/src/scratch/fake.ts`, `/private/tmp/claude-501/s/652295400559/scratchpad/fake.js` |

## Decisions (lead)

- **To fix in this branch**: 1, 2, 3 (failed reads only), 4, 5, 6.
- **7, 10**: the frames are out of date. The shared kit decides how filters, chips and menus look, on every list.
- **8**: the app stays as it is. The help says what the field takes, and is still useful next to the error.
- **9**: the app stays as it is. Every dialog stops at 85vh and scrolls.
- **3, failed write**: the existing text of the app stays, for every write.
- **Negligible**: nothing changes.
