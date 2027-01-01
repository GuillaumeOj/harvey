# Fix the unused import warning in harvey-core

## Problem

`cargo check -p harvey-core --lib --features backup` warns on main:

```text
warning: unused import: `crate::CoreError`
 --> crates/harvey-core/src/backup/restore/source.rs:6:5
```

## Cause

In `source.rs`, only `FakeCloudDownload` uses `CoreError`, and that type is behind `#[cfg(feature = "test-util")]`. The
import is not. With `backup` on and `test-util` off, as in the shipped app, nothing uses it.

Removing the import, as `cargo fix` suggests, breaks the build with `test-util` on.

CI does not see the warning: its clippy steps use `--all-targets`, and the dev-dependencies then turn `test-util` on.

## Change

Put the import behind the same feature as its only user:

```rust
#[cfg(feature = "test-util")]
use crate::CoreError;
```

One file changes: `crates/harvey-core/src/backup/restore/source.rs`. Behavior does not change, and there is no frontend
work, so there is no UX brief and no API contract.

## Done when

- `cargo check -p harvey-core --lib --locked --features backup` shows no warning from harvey-core's code.
- `cargo check -p harvey-core --lib --locked --features backup,test-util` still compiles, without such a warning.
- `bun run check` passes.

## Out of scope

A CI step that lints the libraries without `test-util`, which would catch the next warning of this kind.

## Tasks

1. `back`: gate the import and run the checks above.
