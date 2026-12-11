# UX brief: startup states (#36)

Harvey.app now opens and migrates the database before the app can be used. The main window opens immediately. Until
`app_ready` answers, the UI shows a **startup** state, and if startup fails it shows a **blocking error** screen.
These are the only two screens this feature adds. Entity-change refreshes are invisible: data simply updates.

## States

1. **Loading** (usually under 200 ms, longer during a migration):
   - Calm, with no spinner flash: show nothing for the first ~300 ms, then a discreet indicator.
   - Proposed copy after ~300 ms: « Ouverture de Harvey… ». During a migration the app cannot tell this phase apart in
     v1, so one generic copy is enough.
2. **Blocking error**: full window, centred, no app chrome. It cannot be dismissed, and the user is told what to do.
   There is one title and one body per kind, plus an action where one makes sense:

   | kind | title | body | action |
   |------|-------|------|--------|
   | `schema_mismatch` | « Version de Harvey trop ancienne » | « Cette base de données a été créée par une version plus récente de Harvey. Mettez Harvey à jour. » | « Quitter » |
   | `migration_failed` | « Mise à jour impossible » | « La mise à jour de la base de données a échoué. Vos données n’ont pas été modifiées. Harvey ne peut pas démarrer. » | « Quitter » |
   | `maintenance` | « Harvey est en maintenance » | « Une opération de maintenance est en cours. Relancez Harvey dans un instant. » | « Quitter » (see note) |
   | `storage` | « Base de données inaccessible » | « Harvey ne parvient pas à ouvrir ses données. Vérifiez l’espace disque puis relancez Harvey. » | « Quitter » |
   | `internal` (and any other kind) | « Harvey ne peut pas démarrer » | « Une erreur inattendue est survenue. Relancez Harvey. » | « Quitter » |

   Note: `app_ready` returns the stored startup result, so a « Réessayer » button would need a backend command that
   restarts startup. That is out of scope, so v1 offers « Quitter » for every kind.

   « Quitter » closes the app. The frontend uses `getCurrentWindow().close()` (closing the only window quits) or
   an `app_quit` command if needed; this is the frontend's call. The error kind is never shown raw, and no technical
   detail appears (NFR-02).
3. **Second instance**: nothing is shown. The second process quits before it opens a window (spec decision 5).

## Constraints

- Use the brand tokens and type styles already in `ui/src/styles` (`titre-page`, `corps`, the Bordeaux & Pierre
  palette, the `brand/` direction). The screens are French only.
- Accessibility: `role="alert"` on the error, focus on the action button, and enough contrast in light and dark
  themes.
- The screens need a window width of 800 px or more. No responsive work is needed below the window's minimum size.

## Deliverables

- `ux`: confirm or adjust the states, the copy and the actions above, in
  `design/startup-states.md` in this feature folder. Then hand off to `ui`.
- `ui`: frames for loading (after ~300 ms) and for the blocking error (one frame showing `schema_mismatch`, plus the
  variant table), exported as PNG under `design/` with a short `design/README.md` that lists the tokens used.
