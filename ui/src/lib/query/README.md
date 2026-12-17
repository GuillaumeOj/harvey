# Query keys

The first element of a query key is the `change_log.entity` name: `["person", id]`, `["matter", "list", filters]`.
`entity_changed` invalidates `[entity]` by prefix, so every key under it refetches.

Derived views (dashboard, search) use their own root key (`["dashboard", …]`, `["search", …]`). They are listed in
`DEFAULT_DERIVED` (invalidated for every entity) and `DERIVED` (extras per entity) in `entityEvents.ts`; a feature
that adds a derived view extends `DERIVED`.

A wildcard event (`entity: "*"`) invalidates every query.

Events are coalesced over 100 ms, so a burst triggers one invalidation per root key.

`ref_value`: `["ref_value"]` (all lists) and `["ref_value", list]` (one list), from `refValueKeys` in `lib/reference/useRefList.ts`.
