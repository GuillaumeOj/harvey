# UX brief — Editor autosave and conflicts (#52)

For `ux` (states, copy, placement, accessibility) then `ui` (hi-fi frames in **Harvey.figcraft**, light + dark,
`Harvey · Couleurs` / `Harvey · Dimensions` variables, existing components from the Brand guide and the #50 editor
frames). Exports go to `.orchestrator/features/editor-autosave-and-optimistic-concurren/design/`.

## What the user must feel

Saving is invisible and trustworthy: no "Save" button, no modal. The indicator is quiet when all is well and only
asks for attention when something happened elsewhere or saving is stuck. Nothing the user typed is ever lost: when
Harvey cannot keep it in the document, it keeps it one click away.

## Elements

1. **Save status** — a short text (optionally an icon) attached to the editor, in both variants:
   - compact field (time-entry description, Inter): small, next to or under the field, must not shift layout;
   - long document (notes, Newsreader): in the document header area or top-right of the editor.
   States and default copy (ux may refine wording, keep it short):

   | State | Text | When |
   | --- | --- | --- |
   | idle | (nothing) | just opened, no edit yet |
   | saving | « Enregistrement… » | a save is in flight or pending |
   | saved | « Enregistré » | last save succeeded (may fade to subdued after a few seconds) |
   | offline | « Hors ligne — nouvel essai… » | storage busy / unreachable, retrying with backoff |
   | conflict_resolved | « Conflit résolu » | a remote append was merged and saved |
   | failed | « Non enregistré » | refused (validation / internal); retried on the next edit |

   Avoid flicker: a save shorter than ~300 ms should not flash « Enregistrement… » (ux decides the threshold).

2. **Notices** — inline, in the editor's notice area (same family as the #50 paste notice « Images distantes
   retirées »), dismissible, never blocking typing:
   - **rebased**: « Du contenu a été ajouté ailleurs (par exemple par Claude) et a été intégré. » — informational.
   - **reloaded**: « Ce contenu a été modifié ailleurs. La dernière version a été chargée. » + action
     « Copier ma version » (puts the user's version on the clipboard as Markdown). After a copy: confirmation
     (« Copié » or similar); on clipboard failure: an error line, action still available.
   - **deleted**: « Ce contenu a été supprimé ailleurs. » + « Copier ma version »; the editor turns read-only.
   The reloaded / deleted notices stay until dismissed (the user may want to copy later); rebased can auto-dismiss.

## Questions for ux

- Exact placement of the status per variant, and whether `saved` fades out.
- Which states are announced to VoiceOver (suggestion: `offline`, `failed` and the notices in a polite live region;
  `saving` / `saved` not announced) and the announcement texts.
- Icon or not per state; colour roles (warning for offline / failed, info for notices) — reuse existing tokens.
- How the read-only state after `deleted` reads (reuse the #50 read-only mode).

## Frames for ui

Compact and document variants × light and dark: each status state; each notice (reloaded before and after
« Copier ma version », copy failure; rebased; deleted with read-only editor). Export one PNG per frame and a short
`design/ui-notes.md` (tokens used, spacing, any new token).
