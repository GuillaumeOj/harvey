#!/usr/bin/env bash
# Step 30 (SPEC §13 step 2): put harvey-mcp in the bundle, patch Info.plist, write fr.lproj/InfoPlist.strings.
# Idempotent: every write replaces (install, plutil -replace, whole-file rewrite), so a second run changes nothing.
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
release_init
require_tool plutil install
require_app
[[ -f "${MCP_BIN}" ]] || die "${MCP_BIN} not found: run 20-build-mcp.sh first"

contents="${APP}/Contents"
plist="${contents}/Info.plist"
[[ -f "${plist}" ]] || die "${plist} not found: run 10-build-app.sh first"

log "copy harvey-mcp into Contents/MacOS"
install -m 755 "${MCP_BIN}" "${contents}/MacOS/harvey-mcp"

log "patch Info.plist"
plutil -replace NSCalendarsFullAccessUsageDescription -string "${CALENDARS_USAGE}" "${plist}"
plutil -replace NSRemindersFullAccessUsageDescription -string "${REMINDERS_USAGE}" "${plist}"
url_types="$(jq -cn --arg id "${BUNDLE_ID}" --arg scheme "${URL_SCHEME}" \
  '[{CFBundleURLName: $id, CFBundleURLSchemes: [$scheme]}]')"
plutil -replace CFBundleURLTypes -json "${url_types}" "${plist}"
plutil -replace LSMinimumSystemVersion -string "${MIN_MACOS}" "${plist}"
plutil -replace CFBundleDevelopmentRegion -string "fr" "${plist}"

# .strings escaping: backslash and double quote. The texts hold neither today; escape anyway.
strings_escape() {
  local s="${1//\\/\\\\}"
  printf '%s' "${s//\"/\\\"}"
}

log "write fr.lproj/InfoPlist.strings"
lproj="${contents}/Resources/fr.lproj"
mkdir -p "${lproj}"
{
  printf '/* Usage strings shown by macOS when Harvey asks for access (SPEC §6.6). */\n'
  printf '"NSCalendarsFullAccessUsageDescription" = "%s";\n' "$(strings_escape "${CALENDARS_USAGE}")"
  printf '"NSRemindersFullAccessUsageDescription" = "%s";\n' "$(strings_escape "${REMINDERS_USAGE}")"
} >"${lproj}/InfoPlist.strings"
plutil -lint -s "${lproj}/InfoPlist.strings" || die "InfoPlist.strings is not valid"

log "SKIPPED widget build and embedding (PlugIns/*.appex) — TODO(#116)"
log "SKIPPED actool (Assets.car, CFBundleIconName) — TODO(#116)"
log "assembled ${APP}"
