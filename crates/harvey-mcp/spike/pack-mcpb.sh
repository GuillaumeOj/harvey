#!/usr/bin/env bash
# SPIKE(#27): hand-builds the two .mcpb files for the manual session.
#
# Usage: crates/harvey-mcp/spike/pack-mcpb.sh <path to HarveyMcpSpike.app> [variant]
#   A: manifest only, mcp_config.command = absolute path of <app>/Contents/MacOS/harvey-mcp.
#   B: ships the launcher built by bundle.sh (target/mcp-spike/<variant>/harvey-mcp-launcher).
# Packs with the official CLI, exact version below; if npx is missing or the registry is not
# reachable, falls back to a plain zip (the .mcpb format is a zip with manifest.json at the root).
# Output (gitignored): target/mcp-spike/mcpb/harvey-spike-{a,b}.mcpb
set -euo pipefail

MCPB_CLI="@anthropic-ai/mcpb@2.1.2"

[[ $# -ge 1 ]] || { echo "usage: $0 <HarveyMcpSpike.app> [adhoc|team]" >&2; exit 2; }
app="$(cd "$1" && pwd)"
variant="${2:-adhoc}"
here="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
root="$(cd "$here/../../.." && pwd)"
out="$root/target/mcp-spike/mcpb"
server="$app/Contents/MacOS/harvey-mcp"
launcher="$root/target/mcp-spike/$variant/harvey-mcp-launcher"
[[ -x "$server" ]] || { echo "no executable at $server" >&2; exit 2; }
[[ -x "$launcher" ]] || { echo "run bundle.sh $variant first (no $launcher)" >&2; exit 2; }

rm -rf "$out"
mkdir -p "$out/stage-a" "$out/stage-b/server"
# JSON-escape is not needed for normal paths; reject quotes and backslashes to be safe, and the
# sed delimiter `|` and `&` (sed's "whole match" in a replacement).
[[ "$server" != *'"'* && "$server" != *\\* && "$server" != *'|'* && "$server" != *'&'* ]] ||
  { echo "unsupported path" >&2; exit 2; }
sed "s|@HARVEY_MCP_PATH@|$server|g" "$here/mcpb/a/manifest.json" > "$out/stage-a/manifest.json"
cp "$here/mcpb/b/manifest.json" "$out/stage-b/manifest.json"
cp "$launcher" "$out/stage-b/server/harvey-mcp-launcher"

pack() {
  local stage="$1" file="$2"
  if command -v npx >/dev/null 2>&1 && npx -y "$MCPB_CLI" pack "$stage" "$file"; then
    echo "packed $(basename "$file") with $MCPB_CLI"
  else
    echo "mcpb CLI unavailable or failed: zipping $(basename "$file") by hand" >&2
    (cd "$stage" && rm -f "$file" && zip -qrX "$file" .)
  fi
}
pack "$out/stage-a" "$out/harvey-spike-a.mcpb"
pack "$out/stage-b" "$out/harvey-spike-b.mcpb"
ls -l "$out"/*.mcpb
