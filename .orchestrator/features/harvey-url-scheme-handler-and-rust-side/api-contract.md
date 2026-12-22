# API contract: links and navigation (#48)

`back` owns this file's Rust side and generates `ui/src/bindings.ts`. Tell `front` and `lead` before changing a name.

## Core (`harvey-core`, no Tauri)

```rust
// harvey_url.rs
pub const HARVEY_SCHEME: &str = "harvey";
pub const MAX_HARVEY_URL_BYTES: usize = 64;

/// Closed: a new entity is a reviewed change. snake_case in serde and specta.
pub enum HarveyEntity { Person, Company, Client, Matter }

pub struct HarveyUrl { entity: HarveyEntity, id: Id }   // getters; Display = the canonical URL (used by #103)
impl HarveyUrl { pub fn new(entity, id) -> Self; pub fn parse(&str) -> Result<Self, UrlRejected>; }

/// Why a URL was refused. Holds no input. `as_str()` is the snake_case log value.
pub enum UrlRejected {
    TooLong, Characters /* whitespace, control, non-ASCII, `%`, `\` */, Scheme, Userinfo, Port, Query, Fragment,
    Path /* missing, extra segment, trailing slash */, Entity, Id,
}

// links.rs
pub enum LinkScheme { Https, Mailto, Tel, Harvey }      // one per ALLOWED_LINK_SCHEMES entry (tested)
pub enum LinkRejected { SchemeNotAllowed, Invalid }
pub fn check_href(href: &str) -> Result<LinkScheme, LinkRejected>;
pub fn is_allowed_href(href: &str) -> bool;             // = check_href(href).is_ok(); behaviour unchanged
```

`check_href` returns `SchemeNotAllowed` for a missing or unknown scheme, whatever else is wrong with the text, and `Invalid`
when the scheme is allowed but the rest is not. `is_allowed_href` keeps accepting any `harvey:` text, as stored documents
rely on it; the strict grammar applies on open.

## Commands (`capabilities/main.json` only)

| Command | TypeScript | Result |
| --- | --- | --- |
| `link_open(url: String)` | `commands.linkOpen(url)` | `null` |
| `navigation_take()` | `commands.navigationTake()` | `NavigationTarget \| null` |

```ts
type HarveyEntity = "person" | "company" | "client" | "matter";
type NavigationTarget = { entity: HarveyEntity; id: string };   // id: canonical UUIDv7
```

`link_open` errors:

| Case | `AppError` |
| --- | --- |
| Scheme missing or not allowed | `Validation { field: "url", key: "link.scheme_not_allowed" }` |
| Allowed scheme, malformed link or bad `harvey` grammar | `Validation { field: "url", key: "link.invalid" }` |
| macOS could not open it | `Internal` |

`navigation_take` returns the pending target and clears it. It returns `null` when there is none or while maintenance is
active (the target then stays pending). It does not wait for startup.

## Event

`navigation_requested` (`events.navigationRequested`, wire name `navigation-requested`), empty payload, emitted to `main`
only: a target may be waiting, call `navigation_take`. Sent on each valid URL and at the end of maintenance if a target is
pending. A `null` answer is normal.

## Frontend

| Export | Contract |
| --- | --- |
| `openLink(url: string): Promise<void>` (`ui/src/lib/open-link.ts`) | Trims, calls `linkOpen`. Never throws, never logs. On error: an error toast. No allowlist check of its own: Rust decides. |
| `<ExternalLink href>` (`ui/src/components/ui-kit`) | An `<a href>`. Click, ⌘-click, middle click and Enter call `openLink`; default navigation is always prevented. |
| `useHarveyNavigation()` (`ui/src/app/`) | Mounted once in `AppShell`. Takes on listener ready, on each event and when the last modal closes; never while a modal is open. |

Routes: `person` → `/personnes/$id`, `company` → `/societes/$id`, `client` → `/clients/$id`, `matter` → `/dossiers/$id`.
