# API contract: pinned and recent matters (#74)

For `front`, and for #84 to #88. `spec.md` has the decisions. Specta generates the types into `ui/src/bindings.ts`, and may split one
into `_Serialize` / `_Deserialize`.

## Commands (main window)

| Command | Arguments | Returns |
| --- | --- | --- |
| `matter_pin` | `id` | `Matter` |
| `matter_unpin` | `id` | `Matter` |
| `matter_get` (changed) | `id`, `options: { record_recent: boolean }` | `Matter` |
| `dashboard_get` (changed) | none | `Dashboard` with `cards.recent_matters` |

`matter_pin` on a pinned matter and `matter_unpin` on one that is not pinned return the matter and write nothing.

`record_recent: true` records the opening. It never makes the read fail, and it does nothing for an archived matter.
On a busy database, the matter is returned after 1 s at most and the opening is not recorded.

## Types

```ts
type Matter = {
  // ...everything it has today
  pinned: boolean;            // always false for an archived matter
};

type DashboardCards = {
  // ...
  recent_matters: RecentMatters | null;   // null only when the section failed
};

type RecentMatters = {
  matters: QuickMatter[];     // at most 8; pinned first, then the latest used; [] is the empty state
};

type QuickMatter = {
  matter_id: string;
  reference: string;
  title: string | null;        // null only with ReferenceOnly; always set on the dashboard
  client_name: string | null;  // same rule; "Prénom Nom" or the company name
  pinned: boolean;
  last_used_at: string | null; // UTC; null for a pinned matter never opened, or pruned from the recents
};
```

`DashboardSection` gains `"recent_matters"`.

## Errors

| Command | Error |
| --- | --- |
| `matter_pin`, `matter_unpin`, `matter_get` | `not_found` (`matter`) |
| `matter_pin` | `validation`, field `matter_id`, key `matter.archived` |

`reorder_pins` (Rust only): `validation`, field `ids`, key `matter.pins_mismatch`.

## Events

`entity_changed` with entity `pinned_matter` or `recent_matter`; `ids` are matter ids. Pinning or opening a matter emits nothing for
`matter`.

## Rust (`harvey_core::matters`)

```rust
pub enum DisplayPrivacy { Full, ReferenceOnly }
impl DisplayPrivacy { pub const fn from_reference_only(on: bool) -> Self; }

impl MatterService {
    pub async fn get(&self, id: Id, record_recent: bool) -> Result<Matter, CoreError>;
    pub async fn pin(&self, id: Id) -> Result<Matter, CoreError>;
    pub async fn unpin(&self, id: Id) -> Result<Matter, CoreError>;
    pub async fn reorder_pins(&self, ids: &[Id]) -> Result<(), CoreError>;
    pub async fn touch_recent(&self, id: Id, at: UtcInstant) -> Result<(), CoreError>;
    pub async fn quick_matters(&self, limit: u32, privacy: DisplayPrivacy) -> Result<Vec<QuickMatter>, CoreError>;
}

/// On an open transaction, for `timer_start` (#84).
/// `false`: nothing was written, so the caller must have another change to record, or return `NOTHING_TO_DO`.
pub(crate) async fn touch_recent(tx: &mut WriteTx<'_>, id: Id, at: UtcInstant) -> Result<bool, CoreError>;
```

`touch_recent`: `not_found` for an unknown matter, nothing for an archived one. `QuickMatter`'s `Debug` shows the id only (NFR-02).

## Setting

`display.reference_only`: `bool`, default `true`, shared (database), visible to the UI. It replaces `widget.reference_only`. Callers for the
widget and the menu bar read it and pass `DisplayPrivacy::from_reference_only(value)`.
