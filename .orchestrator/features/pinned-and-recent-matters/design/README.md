# Pin button and « Dossiers récents » card: frames and tokens (#74)

For `front`. Behaviour: [`spec.md`](../spec.md), decisions 14 and 16. Everything not listed here stays as in the READMEs
of [#73](../../matters-ui-list-detail-page-creation-par/design/README.md) (matter header) and
[#45](../../dashboard-shell-card-framework-and-dashb/design/README.md) (cards). Dark uses the same classes.

## Files (PNG, `-light` and `-dark`)

| File | What it shows | Section in Harvey.figcraft |
| --- | --- | --- |
| `pin-01-button-every-state-sheet` | not pinned and pinned: rest, hover, keyboard focus, with the tooltips | Matters › Pin |
| `pin-02-matter-header-pinned-1200` | the pinned button in the header, timer slot empty | Matters › Pin |
| `recent-matters-01-one-column-360` | 8 lines of two rows, 3 pinned | Dashboard › Recent matters |
| `recent-matters-02-two-columns-720` | the same matters, one row each | same |
| `recent-matters-03-empty-and-loading-sheet` | empty and loading, in both widths | same |
| `recent-matters-04-text-150-narrow-1100` | the card in an 1100 px window at 150 % text, sidebar open | same |
| `recent-matters-05-with-demarrer-85-sheet` | room for « Démarrer » (#85): a stand-in, not to build | same |

In the card frames, line 2 has a title and a client that are too long, line 3 is pinned and was never opened.
Captions are notes, not UI copy.

## Pin button

`ICON_BUTTON` (32 px) in a `Tip`, with the Lucide `Pin` in `ICON` (16 px). No new token.

| State | Icon | Classes |
| --- | --- | --- |
| Not pinned | outline, `texte/secondaire`; hover `texte/principal` | `ICON_BUTTON` as it is |
| Pinned | **filled**, `marque/primaire`, also on hover and press | `cn(ICON_BUTTON, "text-primary hover:text-primary active:text-primary")`, icon `fill-current` |
| Hover | fill `surface/separateur` | from `ICON_BUTTON` |
| Keyboard focus | 2 px ring, 2 px offset | from `ICON_BUTTON` (`FOCUS_RING`) |

The tooltip shows on hover and on focus. Its text is the button's name (decision 14).

## Card

`DashboardCard` with its own header, empty and loading states: nothing to add to the chrome. Lines as the #45 list rows:
1 px `border-surface-separateur` under each line but the last.

| Element | One column | Two columns |
| --- | --- | --- |
| Line | two rows, `py-1.5`, 48 px | one row, `min-h-8`, `gap-2` |
| Reference | `mono text-foreground max-w-32 shrink-0 truncate`, row 1 | the same |
| Title box | `flex min-w-0 flex-1 items-center gap-2`, 8 px after the reference: the title, then the pin | the same, plus `pe-2` |
| Title | `corps text-foreground min-w-0 truncate`: it does not grow, so the pin follows it | the same |
| Client | `corps text-muted-foreground min-w-0 flex-1 truncate`, row 2 | `w-[12.5rem] shrink-0 truncate` |
| Day | `corps text-muted-foreground tabular-nums shrink-0`, right end of row 2 | `w-24 shrink-0 text-end` |

- **Switch on the width of the card, not on its span**: one row from `@min-[36rem]` of the card (its content box), two
  rows below. At 150 % text, a card of two columns can be too narrow for one row: the title would have almost no room.
- **Pinned line**: `Pin` with `cn(ICON_14, "fill-current text-muted-foreground")`. It is a mark, not a button, so it does
  not take the primary colour. To a screen reader, the line needs the word « Épinglé »: a new string, not in the spec.
- **Truncation**: title and client are cut on one line each; pin and day never are. A reference typed by hand can have 200
  characters, so it is cut at 8rem (about 16 characters); the usual ones fit.
- **Tooltip of a cut line**: one `Tip` per line, with the whole title, and the whole reference when it is cut.
  `MatterLinkRow` measures this on pointer enter and focus, in private code and for the title only: move that check to a
  shared helper that takes both texts, rather than copy it.
- **Day**: `todayLocalDate` and `addDays` of `lib/format.ts` give today and yesterday. The short date (« 16 déc. ») is the
  private `shortDate` of `features/backup/dashboard.tsx`: move it to `lib/format.ts`.
- **No day**: the place stays empty, without a dash. With two columns, the 6rem column stays, so the clients line up.
- **Hover and focus of a line** are not drawn: take those of `MatterLinkRow` (`-mx-2 px-2 rounded-(--rayon-petit)
  hover:bg-surface-separateur`, `FOCUS_RING`).
- **« Démarrer » (#85)**: the line is a flex row, the link `min-w-0 flex-1`, and the button comes after it, never inside.
  The line border is on the row, not on the link. The frame shows a 28 px icon button with one column, and icon and label
  with two. The room is in the structure only: until #85, the link takes the whole width, without an empty space.

## Contrast (WCAG 2.2 AA)

Computed from the variables of the design file. Text needs 4.5, icons and the focus ring need 3.

| Use | Pair | Needs | Light | Dark |
| --- | --- | --- | --- | --- |
| Pinned button | `marque/primaire` on `surface/fond` | 3 | 9.13 | 8.06 |
| Pinned button, hover | `marque/primaire` on `surface/separateur` | 3 | 8.21 | 6.60 |
| Pinned button, pressed | `marque/primaire` on `surface/bordure` | 3 | 6.72 | 5.89 |
| Not pinned | `texte/secondaire` on `surface/fond` | 3 | 5.94 | 7.08 |
| Not pinned, hover | `texte/principal` on `surface/separateur` | 3 | 13.42 | 12.10 |
| Focus ring | `marque/accent` on `surface/fond` | 3 | 5.27 | 8.39 |
| Tooltip | `surface/fond` on `texte/principal` | 4.5 | 14.93 | 14.77 |
| Pin, client and day of a line | `texte/secondaire` on `surface/surface` | 4.5 | 6.64 | 6.50 |
| The same, line hovered | `texte/secondaire` on `surface/separateur` | 4.5 | 5.34 | 5.80 |
| Reference and title | `texte/principal` on `surface/surface` | 4.5 | 16.68 | 13.56 |

The two colours of the button, pinned and not pinned, are close to each other (1.54 in light, 1.14 in dark). This is why
the filled icon is needed.

## In the design file

The button and the lines are built from existing masters: `Icon / pin`, `Icon / play`, `Tooltip`. The only change to a
master is in `Icon / pin`: its closed outline can now take a fill. Without one, it looks the same.
