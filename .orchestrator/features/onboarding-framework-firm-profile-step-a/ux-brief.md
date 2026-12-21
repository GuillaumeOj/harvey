# UX brief: onboarding (#46)

On first start Harvey guides the lawyer through a short setup before showing the app: **welcome → firm profile →
done** in M1. Later milestones add backup (#66), calendar (#102) and numbering (#72) between profile and done
(FR-150 order: welcome, firm profile, backup, calendar, numbering, done), so the container must look right with 3 steps
and with 6. It is sober and warm (§8.1), keyboard first (§9.3), fully French with *vouvoiement* (NFR-05), and
accessible (NFR-07). Nothing here is mandatory: every step can be skipped and found later in Settings.

Read first: `spec.md` (decisions 5, 8–11), `api-contract.md`, the #43 design in
`.orchestrator/features/firm-profile-table-service-commands-and/design/` (`general-ux.md` D13 and §9, the onboarding
frames `general-10*`), the #42 settings window design (section names), the #45 dashboard design (its `banner` region
and status chips) and the #40 shell (sidebar, toolbar). Brand icon: `brand/icon/`.

## What to design

### Container (full main window, no sidebar)

- Progress indicator over the available steps (3 now, up to 6 later): style, labels or not, current / completed /
  skipped look. Decide whether `welcome` and `done` appear in it.
- Actions: « Retour » (not on the first step), « Passer cette étape » (not on done), « Continuer » (primary). Their
  placement, and what `done`'s single action says (proposal: « Commencer »).
- Column width (the #43 onboarding form is a 480 px column), vertical rhythm, behaviour at the 640 px minimum window
  width and at 150 % / 200 % text.
- Keyboard: tab order, `↩` = Continuer (but not inside a multi-line field), a key for Retour? `Échap`? Focus on step
  change (step heading, announced). Decide each with a one-line reason.
- Loading (first read) and a failed save (a non-validation error): where the message shows.

### Welcome step

- Brand icon (from `brand/icon/`), a title and a **short promise**: data stays on this Mac, private, no account, no
  cloud unless the user chooses a backup folder. Final French copy.
- **FileVault status** on this step (spec decision 8), three variants:
  - `active`: a quiet reassurance (« Le chiffrement du disque FileVault est activé. »-style).
  - `inactive`: a **warning, never a blocker**, explaining why it matters for *secret professionnel* and how to turn
    it on: « Réglages Système › Confidentialité et sécurité › FileVault ». Harvey does not open System Settings here.
  - `unknown`: a neutral line (Harvey could not check), with the same path as a hint.
  Decide whether an `inactive` warning is repeated on the done step.

### Firm-profile step

- Mounts the #43 form in its `onboarding` variant (title « Profil du cabinet », intro, no per-field « Enregistré »,
  saved on « Continuer »). Frames: **empty**, **filled**, **validation errors** (focus moves to the first field in
  error, the step does not advance). Reuse the #43 `general-10*` frames inside the container; adjust only what the
  container changes.
- « Passer cette étape » with typed values: confirm or discard silently? Decide (recommendation: discard silently,
  the intro already says it can be completed later).
- Conflict (the profile was edited in Settings meanwhile): reuse the #43 notice.

### Done step

- A short closing message, and the **summary of skipped steps**, each with a link that opens the settings window at
  its section (« Profil du cabinet » → Réglages › Général). Variants: nothing skipped; one skipped; several skipped
  (draw with a 6-step fixture: profile, backup, numbering skipped).
- Optional: FileVault inactive reminder (see above).

### « Nouvelles étapes de configuration » (one-time prompt)

A later build adds a step for a user who already finished onboarding. Design how it is offered **once**, without a
full re-run: a dialog over the app or the container with only the new steps, its actions (do it now / « Plus tard »
— later skips them, they stay reachable in Settings and in the reminder). Draw it with a fixture step (e.g. the
calendar step as a placeholder card).

### Persistent reminder (after onboarding)

Skipped steps that still need attention (in M1: the profile has no name yet) are pointed to in the main window.
Decide **where** (candidates: the dashboard `banner` region or a status chip from #45; a sidebar footer item « Terminer
la configuration »), its copy, its link(s) to Settings, and « Masquer » (dismisses it until another step is skipped).
It must stay discreet: the dashboard is not a to-do list. Light and dark.

### Settings › À propos

A FileVault status line (active / inactive / unknown) in the #42 À propos section, with the same wording family as
the welcome step.

### Accessibility

Landmarks, heading per step, progress announced (« Étape 2 sur 3 »), the FileVault warning not conveyed by colour
alone, contrast AA in both themes, VoiceOver labels on the progress indicator.

## Deliverable

`design/onboarding-ux.md`: layouts, every string (final French copy, with catalog keys proposed under `onboarding.*`
and `settings.about.filevault.*`), the state list with what changes, keyboard behaviour, and the decisions asked above
with a one-line reason. Then hand off to `ui`, who builds the frames in Harvey.figcraft on a page `Onboarding`:
container with each step, welcome × 3 FileVault variants, profile empty / filled / errors, done × 3 variants,
new-steps prompt, reminder, À propos line, each light and dark.
