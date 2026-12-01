#!/usr/bin/env bash
# Step 50 (unsigned stand-in for SPEC §13 step 5): zip the bundle and write dist/SHA256SUMS.
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
release_init
require_tool ditto shasum
require_app

cd "${DIST}"
rm -f ./*.zip SHA256SUMS
log "zip ${ZIP_NAME}"
ditto -c -k --keepParent "${APP_NAME}.app" "${ZIP_NAME}"
shasum -a 256 "${ZIP_NAME}" >SHA256SUMS
log "wrote ${DIST}/${ZIP_NAME} and ${DIST}/SHA256SUMS"
