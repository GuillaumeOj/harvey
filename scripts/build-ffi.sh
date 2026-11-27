#!/usr/bin/env bash
# Builds libharvey_ffi.a for the widget and generates its Swift bindings with the pinned
# uniffi-bindgen (same uniffi version as the library, versioned by Cargo.lock).
#
# Usage: scripts/build-ffi.sh [--variant async|sync] [--profile <cargo profile>]
#   --variant async  (default) runtime A: sqlx + tokio current_thread
#   --variant sync   runtime B: rusqlite, no async (SPIKE(#26) comparison only)
#
# Output (git-ignored): widget/Generated/{harvey_ffi.swift,harvey_ffiFFI.h,
#   harvey_ffiFFI.modulemap,lib/libharvey_ffi.a}
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

variant=async
profile=release
while [[ $# -gt 0 ]]; do
  case "$1" in
    --variant) variant="${2:?--variant needs a value}"; shift 2 ;;
    --profile) profile="${2:?--profile needs a value}"; shift 2 ;;
    *) echo "usage: $0 [--variant async|sync] [--profile <name>]" >&2; exit 2 ;;
  esac
done

target=aarch64-apple-darwin
features=()
case "$variant" in
  async) ;;
  sync) features=(--no-default-features --features spike-sync) ;;
  *) echo "unknown variant: $variant" >&2; exit 2 ;;
esac

out="$root/widget/Generated"
target_dir="$(cargo metadata --format-version 1 --no-deps | sed -n 's/.*"target_directory":"\([^"]*\)".*/\1/p')"
# Cargo writes the built-in `dev`/`test` profiles to `debug/` and `bench` to `release/`.
case "$profile" in
  dev|test) profile_dir=debug ;;
  bench) profile_dir=release ;;
  *) profile_dir="$profile" ;;
esac
lib="$target_dir/$target/$profile_dir/libharvey_ffi.a"

cargo build -p harvey-ffi --profile "$profile" --locked --target "$target" ${features[@]+"${features[@]}"}

rm -rf "$out"
mkdir -p "$out/lib"
# Library mode reads the proc-macro metadata embedded in the static library.
cargo run -q -p harvey-ffi --locked --features bindgen --bin uniffi-bindgen -- \
  generate --library "$lib" --language swift --out-dir "$out"
cp "$lib" "$out/lib/libharvey_ffi.a"

echo "variant: $variant, profile: $profile"
(cd "$out" && find . -type f | sort | while read -r f; do
  printf '%10s  %s\n' "$(stat -f %z "$f" 2>/dev/null || stat -c %s "$f")" "${f#./}"
done)
