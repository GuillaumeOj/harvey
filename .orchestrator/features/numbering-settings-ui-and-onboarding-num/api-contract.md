# API contract: numbering settings and onboarding step (#72)

What this feature **adds or changes**. The four `numbering_*` commands are described in the
[contract of #69](../numbering-engine-pattern-grammar-validat/api-contract.md), the onboarding commands in the
[contract of #46](../onboarding-framework-firm-profile-step-a/api-contract.md).
`back` may adjust a name, and then updates this page in the same branch. The exact TypeScript is in `bindings.ts`.

## Changed: `NumberingPreset`

```ts
type NumberingPresetId = "year" | "short_year" | "area_year";

type NumberingPreset = {
  id: NumberingPresetId;
  pattern: string;
  reset: NumberingReset;
  scope: NumberingScope;
  example: string;
};
```

| `id` | Pattern | Reset, scope | Example on 2026-07-14 |
| --- | --- | --- | --- |
| `year` (default, first) | `{YYYY}-{SEQ:4}` | yearly, global | `2026-0042` |
| `short_year` | `{YY}/{SEQ:3}` | yearly, global | `26/042` |
| `area_year` | `{AREA}-{YYYY}-{SEQ:3}` | yearly, practice_area | `FAM-2026-001` |

`example` is rendered by the engine for today's local date, with the sequence values 42, 42 and 1, and the code `FAM`
whatever the practice areas are. It is an illustration: it reads no counter.

## Changed: `NumberingPreviewInput`

```ts
type NumberingPreviewInput = NumberingUpdate & {
  practice_area_id: string | null;
  client_short_code: string | null;
  start_at: number | null; // new: preview as if the counter were moved to this value
};
```

- `null`: unchanged.
- A number: `reference` is the one that the next record would get after `numbering_set_next` with this value, skipping
  the taken ones. `next_value` stays the **current** counter, the lowest value accepted.
- A refused number comes in `errors`, field `value`, with the keys of `numbering_set_next`: `numbering.next_below_one`,
  `numbering.next_too_large`, `numbering.next_below_current`. Then `reference` is `null` and, as an exception to #69,
  `next_value` is still given, so that the screen can say what the minimum is.
- The value equal to the counter is accepted. Nothing is ever written.
- A refused value is reported beside a missing sample code (`practice_area_id`, `client.short_code`). With a per-area
  scope and no area, the counter is unknown: only `next_below_one` and `next_too_large` can come, and `next_value` is
  `null`.

`errors` mixes two kinds, which the screen treats differently:

| `field` | About | « Enregistrer » |
| --- | --- | --- |
| `pattern`, `reset`, `scope` | the scheme | disabled |
| `practice_area_id`, `client.short_code` | the sample values of the preview | not affected |
| `value` | `start_at` | not affected |

## Changed: onboarding

```ts
type OnboardingPayload =
  | /* … #46 */
  | { kind: "numbering"; preset: NumberingPresetId | null };

type OnboardingState = {
  // … #46, plus:
  numbering: OnboardingNumbering | null; // null while the step is not available
};

type OnboardingNumbering = {
  presets: NumberingPreset[];
  current: NumberingPresetId | null; // the preset in force; null for a custom scheme
  pattern: string;                   // the pattern in force
};
```

`onboarding_complete_step("numbering", { kind: "numbering", preset })`:

- a preset: makes it the active matter scheme, in the transaction that records the step. The preset in force writes no
  scheme. Both **complete** the step.
- `null`: keeps the scheme in force and completes the step. For a custom scheme.
- `{ kind: "skip" }` records the step skipped, as for the others. `{ kind: "complete" }` is refused with
  `onboarding.payload_mismatch`.
- Without an active matter scheme: `not_found`, entity `numbering_scheme`.

`needs_attention` of a skipped `numbering` step is false once the active scheme is not the seeded one, or a matter counter
exists. This check must not turn a completion into a skip: see decision 22.

The state now also derives from the scheme and the counters, and the UI keeps it with `staleTime: Infinity`. So
`entity_changed` for `numbering_scheme`, `numbering_counter` and, from #70, `matter` must invalidate `["onboarding"]`, as
`settings` and `firm_profile` do (`front` adds them in `ui/src/features/onboarding/query.ts`).

A new scheme sends `entity_changed` for `numbering_scheme`, as `numbering_update` does, so that an open settings window
refreshes.

## Capabilities

- `capabilities/main.json`: no change.
- `capabilities/settings.json`: `allow-settings-window-close` is added, for the close guard. No core permission:
  `core:window:allow-destroy` takes any window label, so it is **not** granted.

## New command: `settings_window_close`

No argument, no result (`commands.settingsWindowClose()`). It destroys the window `settings` and no other; a window that
is gone already is a success. Granted to the settings window only.

Tauri holds the close while the page listens to the close event. The page listens only while it has unsaved changes,
with this call, and **`preventDefault()` on every request**, first and before any `await`: without it,
`onCloseRequested` calls `destroy()` itself, which is refused.

```ts
const unlisten = await getCurrentWindow().onCloseRequested((event) => {
  event.preventDefault();
  // Ask; once the user saved or discards: commands.settingsWindowClose().
});
```

Without a listener (nothing unsaved), the window closes as before. Do not call `destroy()` or `close()` from the page.
