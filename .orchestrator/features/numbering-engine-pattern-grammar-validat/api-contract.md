# API contract: `numbering_*` commands (#69)

Every command returns `Result<T, AppError>`. Types are generated into `ui/src/bindings.ts` by
`cargo test -p harvey-app export_bindings`: never write them by hand. The four commands are granted in
`capabilities/settings.json` only. First user: the settings screen (#72).

## Types

```ts
type NumberingTarget = "matter" | "invoice";
type NumberingReset = "never" | "yearly" | "monthly";
type NumberingScope = "global" | "practice_area";

type NumberingScheme = { id: string; target: NumberingTarget; pattern: string; reset: NumberingReset; scope: NumberingScope };
type NumberingPreset = { pattern: string; reset: NumberingReset; scope: NumberingScope };

type NumberingState = {
  scheme: NumberingScheme;            // the active one
  next_value: number;                 // the counter for today (and for practice_area_id with the practice_area scope)
  practice_area_id: string | null;    // the first active area: a default for the preview's area picker
  presets: NumberingPreset[];         // the default one first
};

type NumberingUpdate = { target: NumberingTarget; pattern: string; reset: NumberingReset; scope: NumberingScope };

type NumberingPreviewInput = NumberingUpdate & {
  practice_area_id: string | null;
  client_short_code: string | null;   // a sample, from the settings screen
};
type NumberingPreview = {
  reference: string | null;           // null exactly when errors is not empty
  next_value: number | null;          // the counter: the lowest value set_next accepts. null when errors is not empty
  errors: NumberingIssue[];           // every error at once
};
type NumberingIssue = { field: string; key: string };

type NumberingSetNext = { target: NumberingTarget; value: number; practice_area_id: string | null };
```

`NumberingUpdate & …` is generated as a flat type. As for the other commands, tauri-specta splits a type with a nullable
field in two: `…_Deserialize` for an argument (the nullable fields may be left out) and `…_Serialize` for a result (they
are always there). `numberingGet` and `numberingUpdate` return `NumberingState_Serialize`, `numberingPreview` returns
`NumberingPreview_Serialize`; the names without a suffix are the unions.

The reference may hold a higher number than `next_value`, when that number is already taken by a reference edited by
hand.

## Commands

| Command (TS accessor) | Args | Returns |
| --- | --- | --- |
| `numbering_get` (`numberingGet`) | `target` | `NumberingState` |
| `numbering_update` (`numberingUpdate`) | `input: NumberingUpdate` | `NumberingState` |
| `numbering_preview` (`numberingPreview`) | `input: NumberingPreviewInput` | `NumberingPreview` |
| `numbering_set_next` (`numberingSetNext`) | `input: NumberingSetNext` | `null` |

## Errors

The fields and keys of the validation errors are in `spec.md` › Pure engine. `numbering_preview` puts them in `errors`;
`numbering_update` fails with the first one. Besides:

- `numbering_set_next`: `validation`, field `value`: `numbering.next_below_one`, `numbering.next_too_large`,
  `numbering.next_below_current`; field `practice_area_id`: `numbering.area_required`.
- `not_found`: no active scheme for the target (invoices, until #94), or an unknown area.
- `validation`, `ref.wrong_list`: the id is not a practice area.

## Change events

`entity_changed` comes with entity `numbering_scheme` (update) or `numbering_counter` (set next).
