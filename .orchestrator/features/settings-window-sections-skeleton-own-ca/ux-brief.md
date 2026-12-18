# UX brief: Settings window (#42)

The Réglages window works like the settings window of a well-made native Mac app (System Settings, Mail, Notes). It is
sober and warm (§8.1), keyboard first (§9.3), fully French with *vouvoiement* and short, plain labels (NFR-05), and
accessible (NFR-07). This feature builds the window, its navigation and the section skeleton. Most sections are
filled in by later issues.

Read first: `spec.md` (decisions), `api-contract.md`, and the #40 shell design in
`.orchestrator/features/app-shell-sidebar-router-toolbar-theme-f/design/shell-ux.md`. Reuse its sidebar item states,
focus ring, empty-state style and copy tone.

## What to design

### The window

- A separate window in front of the main window. It is not a sheet and not modal. It has an overlay title bar with
  the native traffic lights, and the window title or toolbar shows the current section's name.
- Fix the size: the default, the minimum, and what happens when the window is resized. The spec proposes 760 × 540,
  minimum 640 × 460.
- **The section list**, a sidebar as in System Settings. Confirm this pattern, or argue for toolbar tabs. It shows,
  in this order and with these exact labels: **Général**, **Listes de référence**, **Numérotation**, **Agenda &
  rappels**, **Temps & facturation**, **Sauvegarde**, **Connecteur Claude**, **Widget & barre de menus**,
  **Démarrage**, **À propos**.
  - One Lucide icon per section. Name each icon.
  - Item states: rest, hover, selected, focus-visible, pressed.
  - Should À propos be set apart (a separator, or placed at the bottom)? Decide.
- Keyboard:
  - how focus moves between the list and the content;
  - ↑ / ↓ in the list;
  - `⌘W` closes the window, `Échap` does nothing;
  - `⌘,` when the window is already open (it re-focuses).
  - Is there a shortcut to go to the next or previous section? Decide.

### Generic section layout (for the later issues)

- A section title, then **grouped rows**. Each row has a label, a control on the right, and help text under the label.
  - Show a toggle, a select and a short text field as sample controls. The real kit is #41; draw them with the Brand
    guide components.
- Row states: rest, focus, disabled (maintenance), inline validation error (message under the control, in the
  catalog's style).
- **Autosave feedback « Enregistré »**: where it shows (by the row, or in the window header), how long it stays, and
  how VoiceOver hears it (polite live region). There is no Save button anywhere: every change saves itself.
- A long section that scrolls: the header and title stay fixed, or not. Decide.

### Placeholder section

« Disponible dans une prochaine version », in the minimal line style of the #40 « Bientôt disponible » state. It names
the section. Nine sections use it.

### À propos

- App icon: use `brand/icon/preview/harvey-icon-default-1024.png`, scaled.
- « Harvey », then the version (`0.1.0`), the database schema version and the build (« Production » or
  « Développement »).
- Font licences: Inter, Newsreader and JetBrains Mono, each under SIL Open Font License 1.1.
- A paragraph « Données stockées localement »: in plain words, all data stays on this Mac, and nothing is sent to a
  server. Write the copy.
- There is no link to the schema documentation in this issue (spec decision 11). Leave room for it if it fits
  naturally.

### Window states

- **First open**: no saved state, Général selected, window centred over the main window.
- **Reopened**: it shows the last section and the last frame.
- **Maintenance banner**: the database is being restored. Write a banner that explains it, plus the copy for when
  the banner goes away. Every control is disabled, but navigation between sections still works.
- **Loading**: the app is still starting, and the settings commands wait for it. Decide what the content area shows.
- **Error**: a command fails (`Storage`, `Internal`). Use the `AppError` messages in the #40 catalog.

## Deliverable

`design/settings-ux.md`, written in English (UI strings in French). It holds:
- the layout and measurements;
- every state above;
- a table of every visible string, with the i18n key you propose (namespace `settings.*`);
- the section ids ↔ labels ↔ icons;
- the keyboard map;
- VoiceOver labels and landmarks.
Then hand off to `ui`.

Conventions for `ui` (from your review of #40 and #50):
- Work in the shared `Harvey.figcraft` on Google Drive, on a new page `Settings window`, never in a repo
  `.figcraft`. Ask for sandbox access to the Drive folder on day one if `figcraft-app` refuses.
- Page and layer names are in English; UI copy in text layers is in French.
- Icons are Lucide **component instances**, never copies.
- A paragraph is one wrapping text node. Leave a gap between each icon and its label.
- Write a WCAG AA contrast table in light and dark for every text/background pair and for the non-text UI elements.
- With the window controls over the sidebar, the sidebar starts at the top. Follow the #40 rule for where the
  traffic lights sit.
