# Startup states and copy (#36)

Status: **final**. Confirms `ux-brief.md` with two copy adjustments (marked ✎). The screens are French only.

## States

The `StartupGate` calls `app_ready` and is always in one of four states:

| state | when | what the user sees |
|-------|------|--------------------|
| `pending-quiet` | `app_ready` has not answered, first 300 ms | the window background only, no content |
| `loading` | still pending after 300 ms | a discreet indicator and « Ouverture de Harvey… » |
| `error` | `app_ready` answered `Err(AppError)` | the blocking error screen |
| `ready` | `app_ready` answered `Ok` | `<App />` |

A second instance shows nothing: it quits before opening a window (spec decision 5).

## Timings

- **0–300 ms**: nothing is drawn except the window background (same colour as the app background, so there is no
  white flash in dark theme). Most launches end here and go straight to `ready`.
- **300 ms**: the loading indicator appears. It fades in over 150 ms (opacity only, no movement). With
  `prefers-reduced-motion` it appears with no fade.
- **Minimum display**: once the indicator is shown, an `Ok` answer waits until it has been visible for 400 ms before
  rendering `<App />`, so a late answer does not make it flicker. An `Err` answer ignores this minimum (see Error).
  Below the 300 ms threshold the indicator is never shown.
- **No timeout**: a long migration waits as long as it needs. There is no « ça prend du temps » message and no
  progress, because v1 cannot tell the migration phase apart.
- **Error**: shown at once when `app_ready` answers `Err`, with no transition. If the loading indicator was visible,
  it is replaced, not stacked.
- **Ready**: the indicator is removed with the app render, with no exit animation.

## Loading

- Centred in the window, vertically and horizontally. No app chrome, no sidebar.
- A small indeterminate indicator (a quiet ring or three dots, `ui` chooses; Bordeaux accent, low weight) above the
  line « Ouverture de Harvey… » in `corps`, muted foreground colour.
- Container: `role="status"` with `aria-live="polite"`, so a screen reader announces the line once. The indicator
  itself is `aria-hidden`.
- No focusable element, so no focus management.

## Blocking error

- Full window, centred column, no app chrome, cannot be dismissed (no close icon, no Escape handling).
- Order: title (`titre-page`), body (`corps`), then the action. Maximum text width about 480 px.
- No icon that suggests a crash (no red warning triangle). The tone is calm. `ui` may use the Harvey mark.
- Never show the kind, an error code, a path, a SQL or Rust message (NFR-02). The kind only selects the copy.

### Copy table (final)

| kind | title | body | action |
|------|-------|------|--------|
| `schema_mismatch` | « Version de Harvey trop ancienne » | « Cette base de données a été créée par une version plus récente de Harvey. Mettez Harvey à jour. » | « Quitter » |
| `migration_failed` | « Mise à jour impossible » | « La mise à jour de la base de données a échoué. Vos données n’ont pas été modifiées. Harvey ne peut pas démarrer. » | « Quitter » |
| `maintenance` | « Harvey est en maintenance » | « Une opération de maintenance est en cours. Relancez Harvey dans un instant. » | « Quitter » |
| `storage` ✎ | « Base de données inaccessible » | « Harvey ne parvient pas à ouvrir ses données. Vérifiez l’espace disque et les droits d’accès, puis relancez Harvey. » | « Quitter » |
| `internal` | « Harvey ne peut pas démarrer » | « Une erreur inattendue est survenue. Relancez Harvey. » | « Quitter » |
| any other kind (fallback) ✎ | « Harvey ne peut pas démarrer » | « Une erreur inattendue est survenue. Relancez Harvey. » | « Quitter » |

Adjustments:

- ✎ `storage`: « les droits d’accès » added, because the kind also covers a file or folder that cannot be opened, not
  only a full disk.
- ✎ Fallback: the table lists it as its own row, with the same copy as `internal`, so the frontend maps unknown kinds
  (and a malformed error) to it explicitly.
- `migration_failed`: « Vos données n’ont pas été modifiées » is true because a failed migration is rolled back
  (api-contract). Keep it.
- Typographic apostrophe `’` and French quotes are the final characters. Strings are literal, not interpolated.

## Focus and `role="alert"`

- The error container (title, body and button) has `role="alert"`, so a screen reader reads title then body when
  the screen appears. Render it in one pass: do not mount an empty alert and fill it later.
- On mount, focus moves to the « Quitter » button (`autoFocus` or a ref focus in an effect). Enter and Space
  activate it.
- Focus stays there: the button is the only focusable element, so Tab keeps it on the button. No focus trap is needed.
- The button shows a visible focus ring (brand focus token), at least 3:1 against the background, in both themes.
- Contrast: title and body at least 4.5:1, in light and dark themes. The primary button uses the Bordeaux fill with
  the on-accent text colour from the tokens.
- The loading state sets no focus, and the app takes focus normally after `ready`.

## What « Quitter » does

- Closes the app, for every kind. There is no « Réessayer » in v1: `app_ready` returns the stored startup result, so
  retrying would need a command that restarts startup (out of scope).
- Implementation: the `app_quit` command (`commands.appQuit()`, task 608). `getCurrentWindow().close()` is not an
  option: `main` is not granted `core:window:allow-close`, and the capability guard refuses core window permissions.
- No confirmation dialog: nothing can be lost, since the app never became usable.
- If the close call fails, the screen stays as it is. Do not show a second error.
- Closing the window with the system control (⌘W, ⌘Q, the red traffic light) quits the same way.

## Hand-off to `ui`

Frames: loading (after 300 ms) and the blocking error for `schema_mismatch`, plus the variant table for the other
kinds. Both in light and dark themes, at 800 px width and more. Use `titre-page`, `corps` and the Bordeaux & Pierre
tokens, and list the tokens used in `design/README.md`.
