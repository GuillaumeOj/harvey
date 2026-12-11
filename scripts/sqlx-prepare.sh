#!/usr/bin/env bash
# Regenerates (or, with --check, verifies) the committed `.sqlx/` offline query data (#32).
# Creates a throwaway database at the latest schema with harvey-db-dev, then runs `cargo sqlx prepare --workspace`
# against it. Run it after adding or changing a `sqlx::query!` family macro or a migration, and commit `.sqlx/`.
#
# The sqlx-cli version is the `sqlx` version pinned in the root Cargo.toml (the one place); a different one fails with
# the install command. `scripts/sqlx-prepare.sh --install` runs that command (CI uses it).
# Usage: scripts/sqlx-prepare.sh [--check | --install]
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

version="$(sed -nE 's/^sqlx = \{ version = "=([0-9][^"]*)".*/\1/p' Cargo.toml)"
if [[ -z "$version" ]]; then
  echo "sqlx-prepare: cannot read the pinned sqlx version from Cargo.toml" >&2
  exit 1
fi
install=(cargo install sqlx-cli --version "=$version" --locked --no-default-features --features sqlite)

case "${1:-}" in
  "" | --check) mode="${1:-}" ;;
  --install)
    exec "${install[@]}"
    ;;
  *)
    echo "usage: scripts/sqlx-prepare.sh [--check | --install]" >&2
    exit 2
    ;;
esac

installed="$(cargo sqlx --version 2>/dev/null | awk '{ print $NF }' || true)"
if [[ "$installed" != "$version" ]]; then
  echo "sqlx-prepare: sqlx-cli ${version} is required, found '${installed:-none}'. Install it with:" >&2
  echo "  ${install[*]}" >&2
  exit 1
fi

dev="$root/target/sqlx-dev"
rm -rf "$dev"
cargo run --quiet --locked -p harvey-db --features migrate --bin harvey-db-dev -- create "$dev" >/dev/null

# `SQLX_OFFLINE=true` (.cargo/config.toml) is overridden: the macros must read the live database to write `.sqlx/`.
# `cargo sqlx prepare` runs `cargo check`, so a stale `.sqlx/` cannot hide a change.
SQLX_OFFLINE=false DATABASE_URL="sqlite:$dev/harvey.sqlite" \
  cargo sqlx prepare --workspace ${mode:+"$mode"} -- --locked
