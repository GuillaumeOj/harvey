# UX brief — Spike: BlockNote in WKWebView (#29)

**No design deliverable.** The spike screen is a dev-only test bench, never shipped. The production editor, its
theming, the French slash menu and the mention/date chips are designed in figcraft under #50 and #51
(`needs-design`).

What the spike screen needs, built directly by the front:

- One column: a toolbar row of spike controls, the editor, a collapsible side panel « Diagnostic » (latency live
  stats, autosave size/duration, last clipboard types, self-test report).
- Controls, in French: « Document vide », « Charger le document de 50 pages », « Lancer les vérifications
  automatiques », « Copier le rapport », « Thème : système / clair / sombre », « Afficher le presse-papiers ».
- Brand tokens only (colours, radii, spacing, text styles from `globals.css`); light and dark.

**ui** reviews, when the front asks: does the BlockNote shadcn variant read as Harvey with the token mapping (editor
body in the `note-corps` style, menus and toolbars in the UI styles, focus rings, dark mode)? Findings go to the front
and, for anything production-relevant, into ADR-006 as input for #50. No figcraft frames are needed.
