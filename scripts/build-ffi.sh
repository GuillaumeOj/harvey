#!/usr/bin/env bash
# Builds libharvey_ffi.a for the widget and generates its Swift bindings with the pinned
# uniffi-bindgen (same uniffi version as the library, versioned by Cargo.lock).
#
# Usage: scripts/build-ffi.sh [--variant async|sync]
#   --variant async  (default) runtime A: sqlx + tokio current_thread
#   --variant sync   runtime B: rusqlite, no async (SPIKE(#26) comparison only)
#
# Output (git-ignored): widget/Generated/{harvey_ffi.swift,harvey_ffiFFI.h,
#   harvey_ffiFFI.modulemap,lib/libharvey_ffi.a}
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

variant=async
while [[ $# -gt 0 ]]; do
  case "$1" in
    --variant) variant="${2:?--variant needs a value}"; shift 2 ;;
    *) echo "usage: $0 [--variant async|sync]" >&2; exit 2 ;;
  esac
done

target=aarch64-apple-darwin
features=()
case "$variant" in
  async) ;;
  sync) features=(--no-default-features --features spike-sync) ;;
  *) echo "unknown variant: $variant" >&2; exit 2 ;;
esac

# harvey-db/build.rs refuses a release build without a Team ID (it names the App Group directory).
# Inside the Xcode HarveyFFI build phase (widget/project.yml), take the team Xcode signs with.
if [[ -z "${HARVEY_TEAM_ID:-}" && -n "${DEVELOPMENT_TEAM:-}" ]]; then
  export HARVEY_TEAM_ID="$DEVELOPMENT_TEAM"
fi
if [[ -z "${HARVEY_TEAM_ID:-}" ]]; then
  echo "error: HARVEY_TEAM_ID is required (10-character Apple Team ID); see docs/dev-setup.md" >&2
  exit 2
fi

out="$root/widget/Generated"
target_dir="$(cargo metadata --format-version 1 --no-deps | sed -n 's/.*"target_directory":"\([^"]*\)".*/\1/p')"
lib="$target_dir/$target/release/libharvey_ffi.a"

cargo build -p harvey-ffi --release --locked --target "$target" ${features[@]+"${features[@]}"}

# Generate into a staging dir and swap it in only on success, so a failed bindgen run does
# not leave widget/Generated/ deleted (XcodeGen would then drop harvey_ffi.swift).
# A sibling of $out keeps the final mv a same-filesystem rename.
staging="$out.new"
rm -rf "$staging"
trap 'rm -rf "$staging"' EXIT
mkdir -p "$staging/lib"
# Library mode reads the proc-macro metadata embedded in the static library.
cargo run -q -p harvey-ffi --locked --features bindgen --bin uniffi-bindgen -- \
  generate --library "$lib" --language swift --out-dir "$staging"
cp "$lib" "$staging/lib/libharvey_ffi.a"
rm -rf "$out"
mv "$staging" "$out"

echo "variant: $variant"
(cd "$out" && find . -type f | sort | while read -r f; do
  printf '%10s  %s\n' "$(wc -c < "$f" | tr -d ' ')" "${f#./}"
done)
