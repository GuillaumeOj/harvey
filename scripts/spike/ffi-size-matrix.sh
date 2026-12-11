#!/usr/bin/env bash
# SPIKE(#26): size matrix for libharvey_ffi.a (variants A and B).
#
# Builds `--profile ffi-size --target aarch64-apple-darwin --locked` for every combination of
# lto {off, thin, fat} x opt-level {3, s, z} x panic {unwind, abort}, varying the profile
# with `--config 'profile.ffi-size.…'` (the committed Cargo.toml only declares the base
# profile). For each cell it prints the static library size and the size of a minimal,
# dead-stripped, stripped executable that references every exported UniFFI symbol (a proxy
# for what the library adds to the widget extension binary).
#
# Usage: scripts/spike/ffi-size-matrix.sh [--variants "async sync"] [--lto "off thin fat"]
#        [--opt "3 s z"] [--panic "unwind abort"]
# macOS only. Note: UniFFI turns panics into Swift errors only with panic = "unwind".
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

if [[ "$(uname -s)" != Darwin ]]; then
  echo "ffi-size-matrix: macOS only (aarch64-apple-darwin)" >&2
  exit 0
fi

variants="async sync"; ltos="off thin fat"; opts="3 s z"; panics="unwind abort"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --variants) variants="${2:?--variants needs a value}"; shift 2 ;;
    --lto) ltos="${2:?--lto needs a value}"; shift 2 ;;
    --opt) opts="${2:?--opt needs a value}"; shift 2 ;;
    --panic) panics="${2:?--panic needs a value}"; shift 2 ;;
    *) echo "unknown argument: $1" >&2; exit 2 ;;
  esac
done

# Size measurement only, never shipped: harvey-db/build.rs needs a Team ID for a release-like profile.
export HARVEY_TEAM_ID="${HARVEY_TEAM_ID:-0000000000}"
target=aarch64-apple-darwin
work="$(mktemp -d "${TMPDIR:-/tmp}/ffi-size.XXXXXX")"
trap 'rm -rf "$work"' EXIT
# One target dir per matrix run, so the profile overrides never touch target/release.
target_dir="$root/target/ffi-size-matrix"
lib="$target_dir/$target/ffi-size/libharvey_ffi.a"

features_for() {
  case "$1" in
    async) echo "" ;;
    sync) echo "--no-default-features --features spike-sync" ;;
  esac
}

build() { # variant lto opt panic
  local opt_value="$3"
  # Numeric levels are TOML integers; only "s" and "z" are strings.
  [[ "$opt_value" =~ ^[0-9]+$ ]] || opt_value="\"$opt_value\""
  # shellcheck disable=SC2046
  CARGO_TARGET_DIR="$target_dir" cargo build -q -p harvey-ffi --profile ffi-size --locked \
    --target "$target" $(features_for "$1") \
    --config "profile.ffi-size.lto=\"$2\"" \
    --config "profile.ffi-size.opt-level=$opt_value" \
    --config "profile.ffi-size.panic=\"$4\"" 2> "$work/build.log" \
    || { cat "$work/build.log" >&2; exit 1; }
}

# The C proxy takes the address of every function the generated header declares.
proxy_source() { # header dir
  local header="$1/harvey_ffiFFI.h"
  {
    echo '#include "harvey_ffiFFI.h"'
    echo 'void *volatile sink;'
    echo 'int main(void) {'
    grep -oE '\b(uniffi|ffi)_harvey_ffi_[a-z0-9_]+\(' "$header" | tr -d '(' | sort -u \
      | sed 's/.*/    sink = (void *)\&&;/'
    echo '    return sink == 0;'
    echo '}'
  } > "$work/proxy.c"
}

size_of() { wc -c < "$1" | tr -d ' '; }
kib() { echo $(( ($1 + 1023) / 1024 )); }

echo "| variant | lto | opt-level | panic | libharvey_ffi.a (KiB) | stripped proxy exe (KiB) |"
echo "|---|---|---|---|---:|---:|"
for variant in $variants; do
  header_ready=0
  for lto in $ltos; do
    for opt in $opts; do
      for panic in $panics; do
        build "$variant" "$lto" "$opt" "$panic"
        if [[ $header_ready == 0 ]]; then
          cargo run -q -p harvey-ffi --locked --features bindgen --bin uniffi-bindgen -- \
            generate --library "$lib" --language swift --out-dir "$work/gen" > /dev/null
          proxy_source "$work/gen"
          header_ready=1
        fi
        cc -Os -I "$work/gen" "$work/proxy.c" "$lib" -Wl,-dead_strip -o "$work/proxy" 2> "$work/link.log" \
          || { cat "$work/link.log" >&2; exit 1; }
        strip "$work/proxy"
        echo "| $variant | $lto | $opt | $panic | $(kib "$(size_of "$lib")") | $(kib "$(size_of "$work/proxy")") |"
      done
    done
  done
done
