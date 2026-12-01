#!/usr/bin/env bash
# SPIKE(#27): builds the spike server and wraps it in the dev host app HarveyMcpSpike.app
# (bundle id com.harvey.dev.mcp-spike, binary Contents/MacOS/harvey-mcp), then signs it.
#
# Usage: crates/harvey-mcp/spike/bundle.sh [adhoc|team]
#   adhoc (default): ad-hoc signature. With HARVEY_TEAM_ID set, the binary resolves the App Group
#                    path and carries the dev App Group entitlement; without it, only
#                    HARVEY_DATA_DIR works and no entitlement is added.
#   team:            needs HARVEY_TEAM_ID and HARVEY_SIGN_IDENTITY (e.g. "Developer ID Application: …"
#                    or "Apple Development: …") in the local environment. Never commit them.
# Output (gitignored): target/mcp-spike/<variant>/{HarveyMcpSpike.app, harvey-mcp-launcher,
#                      harvey-mcp.entitlements, claude_desktop_config.snippet.json}
set -euo pipefail

variant="${1:-adhoc}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
out="$root/target/mcp-spike/$variant"
app="$out/HarveyMcpSpike.app"
team="${HARVEY_TEAM_ID:-}"

case "$variant" in
  adhoc) identity="-" ;;
  team)
    [[ -n "$team" ]] || { echo "team variant: set HARVEY_TEAM_ID" >&2; exit 2; }
    identity="${HARVEY_SIGN_IDENTITY:-}"
    [[ -n "$identity" ]] || { echo "team variant: set HARVEY_SIGN_IDENTITY" >&2; exit 2; }
    ;;
  *) echo "usage: $0 [adhoc|team]" >&2; exit 2 ;;
esac
[[ "$(uname -s)" == "Darwin" ]] || { echo "macOS only" >&2; exit 2; }

echo "==> cargo build (release, HARVEY_TEAM_ID $([[ -n "$team" ]] && echo set || echo unset))"
(cd "$root" && HARVEY_TEAM_ID="$team" cargo build --release --locked -p harvey-mcp \
  --bin harvey-mcp-spike --bin harvey-mcp-launcher)

echo "==> assemble $variant/HarveyMcpSpike.app"
rm -rf "$app"
mkdir -p "$app/Contents/MacOS"
cp "$here/Info.plist" "$app/Contents/Info.plist"
cp "$root/target/release/harvey-mcp-spike" "$app/Contents/MacOS/harvey-mcp"
cp "$root/target/release/harvey-mcp-launcher" "$out/harvey-mcp-launcher"

sign_args=(--force --options runtime --sign "$identity")
if [[ -n "$team" ]]; then
  # Same entitlements as the dev harvey-mcp (ADR-001); scripts/release/ is only read.
  sed "s/\$(TeamID)/$team/" "$root/scripts/release/entitlements/harvey-mcp.dev.entitlements" \
    > "$out/harvey-mcp.entitlements"
  sign_args+=(--entitlements "$out/harvey-mcp.entitlements")
else
  echo "    no HARVEY_TEAM_ID: signing without the App Group entitlement"
  rm -f "$out/harvey-mcp.entitlements"
fi

# Never print the team ID or the identity: mask them.
redact() {
  local s
  s="$(cat)"
  [[ -n "$team" ]] && s="${s//$team/<TeamID>}"
  s="${s//$HOME/~}"
  s="${s//$(id -un)/<user>}"
  printf '%s\n' "$s"
}
echo "==> codesign ($variant)"
codesign "${sign_args[@]}" "$app" 2>&1 | redact
codesign --force --options runtime --sign "$identity" "$out/harvey-mcp-launcher" 2>&1 | redact
codesign --verify --strict "$app"

echo "==> codesign -dv HarveyMcpSpike.app"
codesign -dv "$app" 2>&1 | grep -E '^(Identifier|Format|CodeDirectory|Signature|Authority|TeamIdentifier|Runtime)' | redact
echo "==> entitlements"
codesign -d --entitlements - --xml "$app" 2>/dev/null | redact || true
echo

# Local only (contains the absolute path): gitignored under target/.
jq -n --arg name "harvey-spike-$variant" --arg cmd "$app/Contents/MacOS/harvey-mcp" \
  '{mcpServers: {($name): {command: $cmd}}}' > "$out/claude_desktop_config.snippet.json"
echo "==> claude_desktop_config.json snippet: target/mcp-spike/$variant/claude_desktop_config.snippet.json"
redact < "$out/claude_desktop_config.snippet.json"
