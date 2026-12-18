# Settings window: WCAG AA contrast (#42)

Computed from `brand/tokens.json` (WCAG 2.2 relative luminance). Text is 13 px regular or 12 px,
so every text pair needs **4.5:1**. Non-text UI elements and the states that identify them need
**3:1** (1.4.11). The section list background is translucent in the app
(`translucide.barre-laterale`); the ratios use the solid `surface.barre-laterale` it falls back to.
Disabled controls (maintenance, 50 % opacity) are exempt (1.4.3, 1.4.11).

| Text (13 px regular / 12 px) | Foreground | Background | Light | Dark | Needs |
|---|---|---|---|---|---|
| Section heading h1, row label, group values | `texte.principal` | `surface.fond` | 14.93:1 ✓ | 14.77:1 ✓ | 4.5:1 |
| Row label, value text | `texte.principal` | `surface.surface` | 16.68:1 ✓ | 13.56:1 ✓ | 4.5:1 |
| Sidebar item label (rest) | `texte.principal` | `surface.barre-laterale` | 13.42:1 ✓ | 14.77:1 ✓ | 4.5:1 |
| Sidebar item label (hover) | `texte.principal` | `surface.survol` | 11.90:1 ✓ | 12.58:1 ✓ | 4.5:1 |
| Sidebar item label (selected) | `marque.primaire-teinte-texte` | `marque.primaire-teinte` | 9.38:1 ✓ | 9.36:1 ✓ | 4.5:1 |
| Sidebar item label (pressed) | `marque.primaire-teinte-texte` | `marque.primaire-teinte-appuye` | 8.15:1 ✓ | 8.12:1 ✓ | 4.5:1 |
| Help text under a row label, « Enregistré » | `texte.secondaire` | `surface.surface` | 6.64:1 ✓ | 6.50:1 ✓ | 4.5:1 |
| Intro line, group title (legende), placeholder body, « Version 0.1.0 », local-data paragraph | `texte.secondaire` | `surface.fond` | 5.94:1 ✓ | 7.08:1 ✓ | 4.5:1 |
| Inline error message | `statut.erreur` | `surface.surface` | 6.25:1 ✓ | 7.35:1 ✓ | 4.5:1 |
| Maintenance banner title and body | `texte.principal` | `statut.attention-fond` | 13.96:1 ✓ | 12.18:1 ✓ | 4.5:1 |
| Success banner title and body | `texte.principal` | `statut.succes-fond` | 14.15:1 ✓ | 12.02:1 ✓ | 4.5:1 |
| « Réessayer » (secondary button) | `texte.principal` | `surface.surface` | 16.68:1 ✓ | 13.56:1 ✓ | 4.5:1 |

| Non-text UI element | Foreground | Background | Light | Dark | Needs |
|---|---|---|---|---|---|
| Field / select border (identifies the control) | `surface.bordure-controle` | `surface.surface` | 3.89:1 ✓ | 4.26:1 ✓ | 3:1 |
| Field / select border on the window background | `surface.bordure-controle` | `surface.fond` | 3.48:1 ✓ | 4.64:1 ✓ | 3:1 |
| Toggle track, off | `surface.bordure-controle` | `surface.surface` | 3.89:1 ✓ | 4.26:1 ✓ | 3:1 |
| Toggle track, on | `marque.primaire` | `surface.surface` | 10.20:1 ✓ | 7.40:1 ✓ | 3:1 |
| Toggle knob on the on track | `surface.surface` | `marque.primaire` | 10.20:1 ✓ | 7.40:1 ✓ | 3:1 |
| Select chevron icon | `texte.secondaire` | `surface.surface` | 6.64:1 ✓ | 6.50:1 ✓ | 3:1 |
| Focus ring on a control (row) | `marque.accent` | `surface.surface` | 5.89:1 ✓ | 7.71:1 ✓ | 3:1 |
| Focus ring on a sidebar item | `marque.accent` | `surface.barre-laterale` | 4.74:1 ✓ | 8.39:1 ✓ | 3:1 |
| Focus ring on the window background | `marque.accent` | `surface.fond` | 5.27:1 ✓ | 8.39:1 ✓ | 3:1 |
| Field border in error | `statut.erreur` | `surface.surface` | 6.25:1 ✓ | 7.35:1 ✓ | 3:1 |
| Error icon (circle-alert 14) | `statut.erreur` | `surface.surface` | 6.25:1 ✓ | 7.35:1 ✓ | 3:1 |
| « Enregistré » check icon | `statut.succes` | `surface.surface` | 5.56:1 ✓ | 7.90:1 ✓ | 3:1 |
| Banner icon (wrench), maintenance | `statut.attention` | `statut.attention-fond` | 4.66:1 ✓ | 7.38:1 ✓ | 3:1 |
| Banner icon (check), success | `statut.succes` | `statut.succes-fond` | 4.72:1 ✓ | 7.00:1 ✓ | 3:1 |
| Sidebar item icon (rest) | `texte.secondaire` | `surface.barre-laterale` | 5.34:1 ✓ | 7.08:1 ✓ | 3:1 |
| Sidebar item icon (selected) | `marque.primaire-teinte-texte` | `marque.primaire-teinte` | 9.38:1 ✓ | 9.36:1 ✓ | 3:1 |
| Placeholder / error circle icon | `texte.secondaire` | `surface.fond` | 5.94:1 ✓ | 7.08:1 ✓ | 3:1 |

| Decorative (exempt, WCAG 1.4.11) | Foreground | Background | Light | Dark |
|---|---|---|---|---|
| Card border (group) | `surface.bordure` | `surface.fond` | 1.36:1 | 1.37:1 |
| Row separator | `surface.bordure` | `surface.surface` | 1.52:1 | 1.26:1 |
| Header hairline (scrolled), sidebar edge | `surface.bordure` | `surface.fond` | 1.36:1 | 1.37:1 |
| Skeleton bar | `surface.separateur` | `surface.surface` | 1.24:1 | 1.12:1 |
| Banner border (status at 35 %) | `statut.attention@0.35` | `statut.attention-fond` | 1.60:1 | 2.15:1 |

Card borders, separators, hairlines and skeleton bars only group content; the control inside a
card carries its own 3:1 edge, so they stay soft on purpose.
