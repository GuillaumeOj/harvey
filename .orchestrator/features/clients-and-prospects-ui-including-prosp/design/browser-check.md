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
- `clients-63`: the warning about a similar contact (#60) was not in the build that was checked. It is wired since, and covered by Vitest only: not yet compared with the frame in a browser.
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

## After the fixes

Run on integration `ef79dbf4` (the fixes of task 834, and the two later changes to the drag and to « Nouveau client »). No product code was changed.

Result: **the six fixes and the two later changes are right, in light and dark. Nothing else moved. One thing is left, older than the fixes: « Réessayer » loses the focus on the lists, the kanban and the contact block.**

Same method as above. The new checks are in one more script, `fix.mjs`. The build of the first check (`f8c00e1a`) went through the same scripts, to tell what changed from what was already there. Its targeted checks ran in light only, and not for card names and focus, which the first check covers.

### Right

| Check | Result |
| --- | --- |
| Card names, 960 px and 1200 px with 7 columns (`prospects-21`, `25`, `26`, `44`, `45`) | « Transports / Vasseur », « Les Amis / du Marais », « Droit des sociétés » in full. The name has 68 px for 67.4 |
| Card names, 1200 px with 6 columns (`prospects-20`) | « Paul Dupont » on 1 line, « Les Amis du / Marais ». Cards are 2 px shorter, as in the frame |
| Lifted card | same size and same line breaks as the card it comes from, at both widths |
| « Continuer la saisie » (click and `↩`), second `Échap` | the focus goes back to the field it left: « Marquer comme perdu », « Nouveau client », « Nouveau prospect », billing dialog from the board and from the page |
| « Abandonner » | the focus goes to the card, « Nouveau client », « Nouveau prospect » or « Modifier » |
| Failed reads: `clients-10`, `prospects-32`, `record-26`, prospects table, persons and companies lists, a person's page, a company's page, the contact block of a client | « La base de données est momentanément indisponible. », and no text about saving |
| « Réessayer » on a record's page | the focus goes to the title, whether the read fails again or works |
| Conversion toast (`prospects-50`), « Client archivé » (`record-70`) | 1 line, 46 px high. By hover or keyboard, « Fermer » takes the place of the icon; the message and the action keep the same position to 0.1 px |
| « Fermer » | works by click and by `⌥⌘T`, `Tab`, `↩`; with the keyboard, the focus goes back to where it was |
| Error toast | same positions as before, « Fermer » always visible at the right |
| « Annuler » toast | same height and texts as before. As intended by the fix, « Annuler » is now at the right edge (32 px further) and « Fermer » is on the icon |
| Empty states: clients, prospects (table and kanban), persons, companies | centred: same room above and below, at 1200 x 800 and 960 x 640 |
| Dots | on Statut only, closed and open list, on a client's and a prospect's page. None on Domaine envisagé and Source in the creation modals |
| Contact search, empty database | nothing before typing, « Aucun contact ne correspond. » after typing, nothing again once the text is erased or only spaces |
| `Échap` during a drag | the release opens nothing; the next click opens the page, also when the window never saw the release (it did not on `f8c00e1a`) |
| « Nouveau client », SIREN and N° de TVA | kept with the same contact after « Changer »; empty with another contact, and still empty back on the first one |

### Not right

| Where | What happens |
| --- | --- |
| « Réessayer » on the four lists, the kanban and the contact block of a client's page | the focus falls on `<body>`, whether the read fails again or works. `f8c00e1a` does the same: not brought by the fixes. A record's page is right |

Seen once, not explained: after a click on « Fermer », the « Client archivé » toast was still in the page 0.4 s later. Eight browsers were running at the same time. It did not happen again in 12 tries, where the toast was gone within 0.13 s.

### Full pass

- Drag script (light and dark) and keyboard script: same results as `f8c00e1a`, except the focus after the second `Échap`, now right. Auto-scroll offsets differ by a few px: cards are shorter, and timing varies.
- 72 screens of `scenes.mjs` in light and dark, plus the six errors of `record-43`: no step failed, no app exception.
- Pictures compared by program with those of `f8c00e1a`: the ones that differ show a card, a toast, an empty state, a failed read or a dot, or differ only by the text cursor. (`record-41`: the dot of Source, behind the dialog.)
- The pictures of the fixed screens were viewed in light and dark.

### Not run

- WKWebView, trackpad and VoiceOver, as above.
- A release really lost by the window: the check hides it from the app inside the page.
- A card that leaves the kanban while its menu is open, and a contact search that fails (both changed in task 834).

### Pictures and scripts

In a scratchpad of this machine, which can be cleared.

| What | Path |
| --- | --- |
| Toasts: before (light only), at rest, hover, « Fermer », keyboard | `/private/tmp/claude-501/s/328528601063/scratchpad/view/toasts-light.png`, `/private/tmp/claude-501/s/328528601063/scratchpad/view/toasts-dark.png` |
| Lifted cards | `/private/tmp/claude-501/s/328528601063/scratchpad/view/lifted-light.png`, `/private/tmp/claude-501/s/328528601063/scratchpad/view/lifted-dark.png` |
| Empty states | `/private/tmp/claude-501/s/328528601063/scratchpad/view/empty-light.png`, `/private/tmp/claude-501/s/328528601063/scratchpad/view/empty-dark.png` |
| Frame at the left, app at the right | `/private/tmp/claude-501/s/328528601063/scratchpad/cmp/<frame>-<light or dark>.png` |
| Script of the new checks | `/private/tmp/claude-501/s/328528601063/scratchpad/drv/fix.mjs` |

## Duplicate warning

Run on integration `eb4aff43` (#60's warning in « Nouveau client » and « Nouveau prospect »). No product code was changed.

Result: **the panel, the label, « Utiliser ce contact », « Ouvrir la fiche » and the two contact windows work, the same in light and dark. One difference is wrong: the panel pushes a field of the record out of view while the user is in it. Three are visible.**

Same method as above, in windows of 1200 x 800 and 960 x 640, plus 1200 x 1200 for `clients-63`. The fake backend compares names, emails, phones and SIREN by the rules of #60's spec; it is not the Rust code.

### Differences

| # | Severity | Where | What happens |
| --- | --- | --- | --- |
| D1 | **wrong** | client and prospect, focus in a field under the panel | The panel appears above the field and pushes it down, out of the visible part |
| D2 | visible | client and prospect, checking | « Recherche de doublons… » is never on screen at 1200 x 800 nor 960 x 640 |
| D3 | visible | client and prospect, archived candidate | After « Utiliser ce contact », nothing says that the contact is archived |
| D4 | visible | « Nom » or « Prénom » typed last, 960 x 640, in all the windows with a person | With « Nom », the panel is entirely below the visible part; with « Prénom », only its top shows |
| D5 | negligible | `clients-63` | Heading row 3 to 4 px tighter, « Non renseigné » in the normal text colour (already listed above). Same total height |

Decisions (lead): D1 is fixed, D3 gets the « Archivée » pill, D2, D4 and D5 stay as they are. See « After the fixes of D1 and D3 » below: the case of D1 with an open list was fixed after that check.

**D1.** At a normal pace: type the end of a phone number, `Tab` at once to « Domaine envisagé » or « Source ». The panel comes 300 ms later. In 11 of 12 tries (client and prospect, one or two `Tab`, both sizes) the focused field ended hidden or cut by the footer; the text typed then is not seen. With an open list, the list follows its field and stays usable. The panel itself is in view each time. The brief of #60 says « the field being typed in stays visible »: `scrollPanelIntoView` only protects a field above the panel, which was enough in the contact windows, where nothing follows it. Proposal, not tried: when the focused field is under the panel, scroll by what the panel added, so that the field does not move. Same result with Chromium's scroll anchoring turned off.

**D2.** The line is in the bottom padding of the window, so under the fields of the record, 96 to 338 px below the visible part. It is right in the contact windows, except « Nouvelle personne » at 960 x 640, where it is also below. Nothing is lost but the information that a check runs, and only for a check longer than 200 ms.

**D3.** The search of the same window offers live contacts only, so this is the one way to choose an archived one. The backend accepts it (`api-contract.md` of the clients backend). To decide: the « Archivée » pill on the chosen contact, or nothing.

**D4.** As designed in #60: the field being typed in wins over the panel. The button still becomes « Créer quand même » and the title is announced. At 1200 x 800 the whole panel can be read and used. Not brought by this feature.

### Right

| Check | Result |
| --- | --- |
| Panel against `clients-63`, `people-81`, `people-82` (light and dark), `companies-81`, `kit-80` (light) | same box, icons, texts, pill, hairlines and buttons; window of `clients-63` 944 px high in both. The sample names differ |
| One candidate, three with one archived, new company by SIREN with another name; client, prospect and the two contact windows | right title, rows and criteria; archived one last, with « Archivée » |
| Panel in view, when the focus is in the field above that completes the match (email, phone, SIREN) | the body scrolls just enough; the field stays in view, the focus does not move. Three candidates with « Utiliser ce contact » at 960 x 640 are too tall: title and first row in view at least |
| Number of candidates that changes | no scroll |
| Checking line | shows about 200 ms after the call starts; window, scroll and focused field do not move by 0.1 px; « Créer » stays; not announced |
| New check with the panel on screen | the panel stays, the spinner takes the place of the triangle, nothing moves |
| « Utiliser ce contact », click and `↩` | contact chosen as by the search, focus on « Domaine envisagé » (client) or « Source » (prospect); « Créer » is back. For a company, its SIREN is proposed |
| The same with a contact that has a record, live or archived | « Cette personne a déjà une fiche client. » (and « La fiche est archivée. »), focus on its « Ouvrir la fiche », « Créer » disabled |
| « Changer », then « Nouvelle personne » | what was typed is still there, and the panel comes back |
| « Ouvrir la fiche » then « Abandonner » | page of the person or company, focus on its title |
| « Ouvrir la fiche » then « Continuer la saisie » (click, `↩`) or `Échap` | focus back on « Ouvrir la fiche », which had it; same scroll, panel still there. Same in the four windows, person and company |
| « Créer quand même » | comes with the panel; goes at once when the draft can no longer match, or with the answer when it is only different; never for 8 digits or a name without the first name; not kept for the other kind of contact nor the search |
| « ↩ Créer » in the footer | hidden beside « Créer quand même » in the client and prospect windows, as in the frame; kept in the contact windows, as in theirs |
| During a creation | « Création… », the panel stays, « Utiliser ce contact » and « Ouvrir la fiche » do nothing |
| Refused creation | error banner in view, focus on « Créer quand même »; a second `↩` creates and opens the page |
| `Tab` order | last field of the contact, buttons of the panel, fields of the record, « Annuler », « Créer quand même ». Names of the buttons include the contact |

Seen on the way, not about the warning: when `Tab` goes from « Fermer » back to the first field or link of a window that is scrolled, that element has the focus but is not scrolled into view. The contact window does the same.

### Not run

- WKWebView, trackpad and VoiceOver. In WebKit a click may not focus a button: « Continuer la saisie » would then go back to the field, not to « Ouvrir la fiche ».
- The Rust matching, and the real creation for an archived contact.
- `kit-81` to `84` (five candidates, long name, two criteria, text at 150 %), `people-80` and `companies-80` side by side with the app; the checking line was viewed alone.
- A failed check, reduced motion, the windows opened from the « + » menu or from a contact's page.
- The screens without the warning were not run again.

### Pictures and scripts

In a scratchpad of this machine, which can be cleared. `<t>` is `light` or `dark`.

| What | Path |
| --- | --- |
| `clients-63` at the left, then the app | `/private/tmp/claude-501/s/334095719972/scratchpad/cmp/tall-<t>.png` |
| D1 (first three), D4 (last two, light only) | `/private/tmp/claude-501/s/334095719972/scratchpad/cmp/hidden-<t>.png` |
| Contact windows: `people-81`, app, `people-82`, app, app | `/private/tmp/claude-501/s/334095719972/scratchpad/cmp/contact-<t>.png` |
| Panel in the two window sizes | `/private/tmp/claude-501/s/334095719972/scratchpad/cmp/win-<t>.png` |
| After « Utiliser ce contact »; the last one is D3 | `/private/tmp/claude-501/s/334095719972/scratchpad/cmp/use-<t>.png` |
| Checking, checking again, creating, refused, « Abandonner la saisie ? » | `/private/tmp/claude-501/s/334095719972/scratchpad/cmp/states-<t>.png` |
| Script | `/private/tmp/claude-501/s/334095719972/scratchpad/drv/dup.mjs` |
| Fake backend | `/private/tmp/claude-501/s/334095719972/scratchpad/app/ui/src/scratch/fake.ts` |

### After the fixes of D1 and D3

Run on integration `2a455312`, same method, light and dark. No product code was changed. **D3 is right. D1 is right in the 12 tries; it was wrong with an open list, fixed since.**

| Check | Result |
| --- | --- |
| D1, the 12 tries (client with a person or a company, prospect with a person; one or two `Tab`; both sizes), scroll anchoring on and off | **right**: 0 px of movement at every frame, field always fully visible, focus kept, panel and its first row in view |
| D1, the 6 tries with an open list (« Domaine envisagé », « Source »), anchoring on and off | **wrong** on `2a455312`, right since the fix below |
| Panel that comes, then goes, with the focus in a field under it, one and three candidates (light only) | right, 0 px. With three at 960 x 640, the first row can be out of view: the field wins, as intended |
| Focus in the field above that completes the match, client, prospect and the two contact windows, anchoring on and off | right: field and first row in view |
| Refused creation, the same four windows | right: banner in view, focus on « Créer quand même », a second `↩` creates |
| D3, client and prospect: after « Utiliser ce contact » (person), and from the page of an archived person or company | right: « Archivée » after the name; nothing on a live contact |

**D1 with an open list, before its fix.** `Tab` to the list, `↩` at once, then the panel comes. The list and its field move by 69 to 184 px. In 5 of the 6 tries the field ends below the visible part (client with a company at 960 x 640 is the exception). After a choice or `Échap`, the focus goes back to that hidden field, and nothing scrolls it into view: the chosen value is not seen (list closed in the four tries with a person; not tried with a company). The list moves under a still pointer, so a click can land on another line; seen in some tries, not in all. The movement is the same as before the fix: the first check called this case usable, without closing the list. Cause, read in the code: the focus is then in the list, outside the scrolled body, so `focusedFieldAfter` finds no field, and `scrollPanelIntoView` scrolls for the panel.

**Fixed:** when the focus is in an open list, `scrollPanelIntoView.ts` holds the field that opened it. Run on a build of `2a455312` with the fix, light only:

- the 6 tries, anchoring on and off: list and field move 0 px, the field stays fully visible;
- after a choice by keyboard, a click or `Échap` (four tries with a person): the focus is on a visible field;
- still right: the 12 tries, the focus in the field above, the refused creation, the two contact windows.

Not run with the fix: dark, closing the list with a company, the panel that goes away while a list is open. That build also had two other changes, not kept (focus after « Réessayer » and after closing a modal).

Negligible: a field that `Tab` brings to the very bottom has the lower edge of its focus ring cut by the footer, before the panel comes as after.

Known, not fixed here, like « Réessayer » above: a modal whose opener has left the page (a prospect converted elsewhere while its billing dialog is open) loses the focus on closing. Read in the code, not run in the browser.

Not run: WKWebView, trackpad, VoiceOver, text at 150 %, the real backend, and everything else of this section.

Pictures in `/private/tmp/claude-501/s/391925912631/scratchpad/shots/`: `d1-*`, `list-*` (open list), `above-*`, `refused2-*`, `d3-*`, each in `-light` and `-dark`. Script: `/private/tmp/claude-501/s/391925912631/scratchpad/drv/run.mjs` (`dup.mjs` plus the cases `d1`, `list`, `above`, `refused`, `d3`). This folder can be cleared.

### Drag after the lost-release fix

Same build (it contains `7571da2c`), light. **Nothing wrong.** A lost release is a button press whose release the page never receives.

| Check | Result |
| --- | --- |
| The drag script, all its gestures | same results as in « Gestures run » |
| Press on a card, release lost, then another card dragged to « Converti » | only the second card is converted; the first stays |
| Card lifted, release lost, then the same | first card back in its column, « Déplacement annulé. », nothing sent; the second one is converted |
| Press, release lost, move without a button, click | no card is lifted; a click on an empty place does nothing, a click on a card opens its page |
| Card lifted, release lost, move without a button, click | card back, nothing sent, also when it was over « Converti »; then the same clicks work |
| « Statuts de prospect » in the settings: one row moved by pointer | moved, announced, order sent once |
| The same list: release lost, then move without a button; next drag; move by keyboard | row back and nothing sent; both following moves work |

A card pressed while the earlier one is still on its way back (120 ms) is not picked up; nothing moves nor is sent. Only a script is that fast after a lost release.

Not run: these checks in dark, a really lost release (outside the window, system dialog) in WKWebView, and the contact points, whose rows use the same gesture. The settings page logs one error when it loads with the fake backend, which has no answer for `firm_profile_get`; not looked into further.

Scripts, in the same folder as `run.mjs`: `drag.mjs`, `lost.mjs`, `lost2.mjs`. Pictures: `settings-*-light.png`, `lost-then-converted-light.png`.
