#!/usr/bin/env bash
# Builds the EventKit spike and wraps it in a dev .app so TCC attributes the
# permission prompt to it (bundle id com.fusily.harvey.dev.eventkit-spike).
# Usage: crates/harvey-calendar/examples/eventkit_spike/bundle.sh [--release]
set -euo pipefail

here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../../../.." && pwd)"
cd "$root"

profile=debug
cargo_flags=()
if [[ "${1:-}" == "--release" ]]; then
  profile=release
  cargo_flags+=(--release)
fi

cargo build --locked -p harvey-calendar --example eventkit_spike ${cargo_flags[@]+"${cargo_flags[@]}"}

# Honour CARGO_TARGET_DIR / build.target-dir instead of assuming ./target.
target="$(cargo metadata --locked --format-version 1 --no-deps | python3 -c 'import json,sys; print(json.load(sys.stdin)["target_directory"])')"

out="$target/spike"
app="$out/HarveyEventKitSpike.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp "$target/$profile/examples/eventkit_spike" "$app/Contents/MacOS/HarveyEventKitSpike"
cp "$here/Info.plist" "$app/Contents/Info.plist"
plutil -lint "$app/Contents/Info.plist" >/dev/null

# Ad-hoc signature, hardened runtime, spike entitlements.
codesign --force --sign - --options runtime --timestamp=none \
  --entitlements "$here/spike.entitlements" "$app"
codesign --verify --strict --verbose=2 "$app"
codesign --display --entitlements - --xml "$app" >/dev/null

echo
echo "Built $app"
echo "Run a command (stdout/stderr go to files; -W waits for exit):"
echo
echo "  open -W --stdout \"$out/out.log\" --stderr \"$out/err.log\" \"$app\" --args status --report \"$out/report.md\""
echo
echo "then: cat \"$out/out.log\" \"$out/err.log\""
echo "Replace \`status\` with any command: request, sources, roundtrip, keep, check-url, cleanup, watch, bench, all."
