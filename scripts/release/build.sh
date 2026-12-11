#!/usr/bin/env bash
# Builds the unsigned release: dist/<App>.app, dist/<App>-<v>-arm64-unsigned.zip and dist/SHA256SUMS.
# Runs 10 → 20 → 30 → 40 → 50. Never runs 60–80 (signing, notarization, DMG: #116 / #117). See README.md.
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
# Fails here, before any build, on Linux or on a bad HARVEY_CHANNEL / HARVEY_VERSION.
release_init

here="$(dirname "${BASH_SOURCE[0]}")"
rm -rf "${DIST}"
mkdir -p "${DIST}"

for step in 10-build-app 20-build-mcp 30-assemble 40-verify 50-package-unsigned; do
  printf '==> %s\n' "${step}"
  "${here}/${step}.sh"
done

printf '==> done (%s %s)\n' "${APP_NAME}" "${VERSION}"
printf '%s\n' "${APP}" "${DIST}/${ZIP_NAME}" "${DIST}/SHA256SUMS"
