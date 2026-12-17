#!/usr/bin/env bash
# Formats or lints SQL migrations with the pinned sqlfluff from .venv/ (see requirements-dev.txt).
# Usage: scripts/sqlfluff.sh {fix|lint} [files…]   (file paths relative to the repo root)
#   No files: every migration directory below (exit 0 when none holds an SQL file): the production
#   migrations and the concurrency harness's test migrations (#38).
#   FTS5 / trigger migrations are skipped through .sqlfluffignore (see docs/dev-setup.md); sqlfluff
#   honours it for explicit paths too because this script runs from the repo root.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

usage() {
  echo "usage: scripts/sqlfluff.sh {fix|lint} [files…]" >&2
  exit 2
}
mode="${1:-}"
case "$mode" in
  fix | lint) ;;
  *) usage ;;
esac
shift

sqlfluff=".venv/bin/sqlfluff"
if [[ ! -x "$sqlfluff" ]]; then
  echo "sqlfluff: $sqlfluff not found; run \`uv venv .venv && uv pip install --python .venv --require-hashes -r requirements-dev.txt\` (see docs/dev-setup.md)" >&2
  exit 1
fi

if [[ $# -eq 0 ]]; then
  for dir in crates/harvey-db/migrations crates/harvey-core/tests/concurrency/migrations; do
    if compgen -G "$dir/*.sql" >/dev/null; then
      set -- "$@" "$dir"
    fi
  done
  if [[ $# -eq 0 ]]; then
    echo "sqlfluff: no SQL files in the migration directories, nothing to do"
    exit 0
  fi
fi

exec "$sqlfluff" "$mode" "$@"
