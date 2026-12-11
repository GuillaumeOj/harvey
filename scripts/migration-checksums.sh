#!/usr/bin/env bash
# Appends a `sha256sum` line to crates/harvey-db/migrations/CHECKSUMS for every migration not listed yet.
# Append only: it never rewrites an existing line. A released migration is never edited; add a new one
# (docs/schema.md). tests/checksums.rs fails when a listed file no longer matches its line.
# Usage: scripts/migration-checksums.sh
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root/crates/harvey-db/migrations"

if command -v sha256sum >/dev/null; then
  hash() { sha256sum "$1"; }
else
  hash() { shasum -a 256 "$1"; }
fi

last="$(awk '!/^#/ && NF { f = $2 } END { print f }' CHECKSUMS)"
added=0
shopt -s nullglob
for file in [0-9][0-9][0-9][0-9]_*.sql; do
  if grep -qE "^[0-9a-f]{64}  ${file//./\\.}\$" CHECKSUMS; then
    continue
  fi
  # Lines stay in version order: a new file must come after the last listed one.
  if [[ -n "$last" && ! "$file" > "$last" ]]; then
    echo "migration-checksums: $file sorts before $last, which is already listed; renumber it" >&2
    exit 1
  fi
  line="$(hash "$file")"
  echo "${line%% *}  $file" >>CHECKSUMS
  echo "migration-checksums: added $file"
  last="$file"
  added=$((added + 1))
done
echo "migration-checksums: $added line(s) added"
