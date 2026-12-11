#!/usr/bin/env bash
# SPIKE(#26): builds the widget spike (host app + sandboxed WidgetKit extension) and reports
# the .appex size.
#
# Usage: scripts/spike/widget-build.sh [--unsigned | --adhoc | --signed] [--variant async|sync] [--test]
#   --unsigned  (default) CODE_SIGNING_ALLOWED=NO. Works in the agent sandbox.
#   --adhoc     ad-hoc signature ("-") with entitlements, for the signing matrix (ADR-003 §6.5).
#               Needs widget/Local.xcconfig (DEVELOPMENT_TEAM) so the group ID is complete.
#   --signed    Apple Development identity + DEVELOPMENT_TEAM from widget/Local.xcconfig;
#               installs the host into /Applications/HarveySpikeHost.app. Run outside the sandbox.
#   --variant   runtime passed to scripts/build-ffi.sh (default async = runtime A).
#   --test      also runs the HarveySpikeTests unit tests (Swift → UniFFI → Rust round trip).
#
# Output: widget/build/ (git-ignored); the size report is printed on stdout.
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

mode=unsigned
variant=async
run_tests=0
while [[ $# -gt 0 ]]; do
  case "$1" in
    --unsigned) mode=unsigned; shift ;;
    --adhoc) mode=adhoc; shift ;;
    --signed) mode=signed; shift ;;
    --variant) variant="${2:?--variant needs a value}"; shift 2 ;;
    --test) run_tests=1; shift ;;
    *) echo "usage: $0 [--unsigned | --adhoc | --signed] [--variant async|sync] [--test]" >&2; exit 2 ;;
  esac
done

if [[ "$(uname -s)" != Darwin ]]; then
  echo "widget-build: macOS only" >&2
  exit 2
fi

widget="$root/widget"
want="$(tr -d '[:space:]' < "$widget/.xcodegen-version")"
have="$(xcodegen --version 2>/dev/null | sed -n 's/^Version: //p' || true)"
if [[ "$have" != "$want" ]]; then
  echo "widget-build: XcodeGen $want required (widget/.xcodegen-version), found '${have:-none}'" >&2
  exit 1
fi

if [[ "$mode" != unsigned && ! -f "$widget/Local.xcconfig" ]]; then
  echo "widget-build: --$mode needs widget/Local.xcconfig (copy Local.xcconfig.example)" >&2
  exit 1
fi

# xcodebuild and swift need writable temp/cache dirs; inside the agent sandbox only $TMPDIR is.
export TMPDIR="${TMPDIR:-/tmp}"
build="$widget/build"
derived="$build/DerivedData"
mkdir -p "$build"

# The spike never ships: fall back to the placeholder Team ID that build-ffi.sh / harvey-db/build.rs require.
export HARVEY_TEAM_ID="${HARVEY_TEAM_ID:-0000000000}"
scripts/build-ffi.sh --variant "$variant"
# --use-cache: regenerate only when project.yml (or the file list) changed.
xcodegen generate --spec "$widget/project.yml" --project "$widget" --quiet \
  --use-cache --cache-path "$build/xcodegen.cache"

xcb=(xcodebuild -project "$widget/HarveySpike.xcodeproj"
  -destination 'platform=macOS,arch=arm64' -derivedDataPath "$derived"
  HARVEY_SKIP_FFI_BUILD=YES)
case "$mode" in
  unsigned) xcb+=(CODE_SIGNING_ALLOWED=NO) ;;
  adhoc) xcb+=(CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual) ;;
  signed) xcb+=(CODE_SIGN_IDENTITY="Apple Development" -allowProvisioningUpdates) ;;
esac

log="$build/xcodebuild.log"
run_xcb() {
  if ! "${xcb[@]}" "$@" >"$log" 2>&1; then
    grep -E 'error:|\*\* (BUILD|TEST) FAILED' "$log" | head -n 40 >&2 || true
    echo "widget-build: xcodebuild $* failed, full log: $log" >&2
    exit 1
  fi
  grep -E '^\*\* (BUILD|TEST)' "$log" || true
}
run_xcb -scheme HarveySpikeHost -configuration Release build
if [[ "$run_tests" == 1 ]]; then
  # Tests run unsigned in Debug: they only exercise the FFI against a temp dir.
  # `xcrun xctest` runs the bundle in-process: `xcodebuild test` needs testmanagerd, which
  # the agent sandbox blocks.
  run_xcb -scheme HarveySpikeTests CODE_SIGNING_ALLOWED=NO -configuration Debug build-for-testing
  xcrun xctest "$derived/Build/Products/Debug/HarveySpikeTests.xctest"
fi

app="$derived/Build/Products/Release/HarveySpikeHost.app"
appex="$app/Contents/PlugIns/HarveyWidgetExtension.appex"
bin="$appex/Contents/MacOS/HarveyWidgetExtension"
[[ -x "$bin" ]] || { echo "widget-build: $bin not found" >&2; exit 1; }

echo "== widget-build: mode=$mode variant=$variant xcode=$(xcodebuild -version | head -n 1 | cut -d' ' -f2) macos=$(sw_vers -productVersion)"
echo "appex du -sk: $(du -sk "$appex" | cut -f1) KiB"
echo "host app du -sk: $(du -sk "$app" | cut -f1) KiB"
echo "extension binary bytes: $(stat -f %z "$bin")"
echo "size (segments) of the extension binary:"
size -m "$bin" | grep -E '^(Segment|	Section __text|total)' || size "$bin"
if [[ "$mode" != unsigned ]]; then
  echo "extension entitlements:"
  codesign -d --entitlements - --xml "$appex" 2>/dev/null | plutil -p - || true
fi

if [[ "$mode" == signed ]]; then
  dest=/Applications/HarveySpikeHost.app
  rm -rf "$dest"
  ditto "$app" "$dest"
  echo "installed: $dest (launch it once, then add the widget from the gallery)"
fi
