# UX brief: pinned and recent matters (#74)

For `ui`. No new screen: a button in a header and a dashboard card, both already placed in validated designs. Draw what those designs do
not show. `spec.md` decisions 14 and 16 have the behaviour.

## Start from

- Pin: `matters-41` and `matters-52a` to `52c` in `matters-ui-list-detail-page-creation-par/design/`, and its `README.md`
  (`ICON_BUTTON`, `Icon / pin`).
- Card: `dashboard-01` to `-05` and §5.3 of `dashboard-ux.md` in `dashboard-shell-card-framework-and-dashb/design/`.

Keep their components, tokens and spacing.

## Frames (light and dark)

1. **Pin button, every state** (one sheet): not pinned, pinned, hover, keyboard focus, each with its tooltip « Épingler » or
   « Désépingler ». The pinned state must not rely on colour alone (a filled icon, say).
2. **Matter header, pinned**, 1200: the button in its place, timer slot empty.
3. **Card, one column** (span 1): 8 lines, 3 of them pinned. Each line has two rows: reference (mono) and title; client and day at the right.
   Show how a pinned line is marked, a pinned matter without a day, a title and a client too long for the line.
4. **Card, two columns** (span 2): the same matters, one row each.
5. **Card, empty** (« Aucun dossier pour le moment. ») and **loading**.
6. **Card, 150 % text**, narrow.
7. **Card with « Démarrer » on each line**, as a stand-in: it proves that #85 fits, outside the link.

## Deliver

- Frames on the Matters and Dashboard pages of Harvey.figcraft, by the rules of `docs/design-file.md`. Other people edit the file.
- PNG exports and a short `README.md` in `design/`: tokens, sizes, icons, and the contrast of the pinned state.
