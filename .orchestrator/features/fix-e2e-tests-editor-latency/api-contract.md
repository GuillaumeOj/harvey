# API contract: latency report

Extends §2 and §3 of `editor-focus-mode-and-50-page-performanc/api-contract.md`. Additive: `schema` stays 1, no field is
renamed or removed (#118 reads the file).

## `PositionReport` (`ui/e2e-pages/latency/recorder.ts`)

New field `overlapping: number`: recorded samples during which at least one later input arrived before their paint.
Timed-out samples are not counted. `start()` resets it.

## `e2e/artifacts/editor-latency/results.json`

| Field | Type | Meaning |
| --- | --- | --- |
| `cadenceMs` (top level) | number | Time between two characters (100) |
| `positions.<position>.overlapping` | number | From the report above; 0 expected at 100 ms on a desktop Mac |
| `withSpellcheck.<position>` | as `positions.<position>` | The same measure with the native spell check on, as in the app; not asserted |

`positions` is measured with the spell check off and is what the budget applies to.

`input` keeps its values. `webdriver-keys` means WebDriver « send keys », which the plugin runs as
`execCommand('insertText')`: `beforeinput` then `input`, no `keydown`. A sample starts at `beforeinput`.

## `RichTextEditor`

Props and behaviour unchanged: a `value` equal to the last emitted or applied document, by reference or by content, is a
no-op.

## `window.__harveyLatency.start`

`start(position, options?: { spellcheck?: boolean })`: `false` sets `spellcheck="false"` on the page's editable region,
`true` or absent removes the attribute (the app's state). E2E page only: no product prop.
