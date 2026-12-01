#!/usr/bin/env bash
# Stub (SPEC §13 step 3). Signing: #116.
set -euo pipefail
# When #116 implements it:
# - Sign INSIDE-OUT, one item at a time: frameworks/dylibs → Contents/MacOS/harvey-mcp → the widget .appex
#   (sandbox + App Group) → Harvey.app (App Group, hardened runtime).
# - NEVER `codesign --deep`.
# - Each item gets its own entitlements file from scripts/release/entitlements/ (*.dev.entitlements for the dev channel).
# - Identity and certificate only in the tag-only sign-notarize job (#117), never in build.sh or CI on PRs.
printf '%s\n' "60-sign.sh: not implemented — see #116 / #117 (SPEC §13 step 3)" >&2
exit 1
