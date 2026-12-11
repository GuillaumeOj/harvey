#!/usr/bin/env bash
# Step 20 (SPEC §13 step 2, harvey-mcp part): build the harvey-mcp binary for arm64.
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
release_init

cd "${ROOT}"
log "cargo build harvey-mcp"
cargo build --release --locked -p harvey-mcp --target "${TARGET}"
[[ -f "${MCP_BIN}" ]] || die "cargo did not produce ${MCP_BIN}"
log "built ${MCP_BIN}"
