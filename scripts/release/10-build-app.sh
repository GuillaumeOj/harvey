#!/usr/bin/env bash
# Step 10 (SPEC §13 step 1): build the Tauri app bundle, unsigned, and copy it to dist/.
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
release_init
require_tool bun ditto codesign

# No signing material may reach Tauri: without an identity its bundler does not sign.
unset APPLE_SIGNING_IDENTITY APPLE_CERTIFICATE APPLE_CERTIFICATE_PASSWORD APPLE_ID APPLE_PASSWORD APPLE_TEAM_ID \
  APPLE_API_KEY APPLE_API_ISSUER APPLE_API_KEY_PATH

cd "${ROOT}"
log "bun install --frozen-lockfile"
bun install --frozen-lockfile

log "tauri build (${CHANNEL})"
bunx tauri build --bundles app --target "${TARGET}" --ci ${TAURI_CONF_ARGS[@]+"${TAURI_CONF_ARGS[@]}"}

src="${ROOT}/target/${TARGET}/release/bundle/macos/${APP_NAME}.app"
[[ -d "${src}" ]] || die "tauri build did not produce ${src}"

# Tauri must not seal the bundle: 30 patches Info.plist and would break the seal (see README, check 7).
# (No `grep -q` here: an early exit would SIGPIPE codesign and pipefail would hide the match.)
if codesign -dv "${src}" 2>&1 | grep '^Sealed Resources version' >/dev/null; then
  die "tauri signed and sealed ${src}; the unsigned pipeline expects no seal (is a signing identity configured?)"
fi

mkdir -p "${DIST}"
rm -rf "${APP}"
ditto "${src}" "${APP}"
log "built ${APP}"
