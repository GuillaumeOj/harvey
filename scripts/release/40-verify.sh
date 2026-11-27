#!/usr/bin/env bash
# Step 40 (SPEC §13 step 4, unsigned part): check the assembled bundle. Read-only.
# Each failure names its check: "FAIL [check N: name] detail", then exit 1.
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
release_init
require_tool plutil lipo codesign strings
require_app

contents="${APP}/Contents"
plist="${contents}/Info.plist"
strings_file="${contents}/Resources/fr.lproj/InfoPlist.strings"
mcp="${contents}/MacOS/harvey-mcp"

fail() {
  printf '[%s] FAIL [check %s] %s\n' "${STEP}" "$1" "$2" >&2
  exit 1
}
pass() { log "ok   [check $1]"; }

plist_get() { plutil -extract "$1" raw -o - "${plist}" 2>/dev/null || true; }

# 1. plutil -lint
for f in "${plist}" "${strings_file}"; do
  [[ -f "${f}" ]] || fail "1: plutil -lint" "${f#"${DIST}/"} is missing"
  plutil -lint -s "${f}" >/dev/null 2>&1 || fail "1: plutil -lint" "${f#"${DIST}/"} is not valid"
done
pass "1: plutil -lint"

# 2. Patched keys
expect_key() {
  local got
  got="$(plist_get "$1")"
  [[ "${got}" == "$2" ]] || fail "2: Info.plist keys" "$1 is '${got}', expected '$2'"
}
expect_key NSCalendarsFullAccessUsageDescription "${CALENDARS_USAGE}"
expect_key NSRemindersFullAccessUsageDescription "${REMINDERS_USAGE}"
expect_key LSMinimumSystemVersion "${MIN_MACOS}"
expect_key CFBundleDevelopmentRegion "fr"
url_types="$(plutil -extract CFBundleURLTypes json -o - "${plist}" 2>/dev/null || true)"
jq -e --arg id "${BUNDLE_ID}" --arg scheme "${URL_SCHEME}" \
  '. == [{CFBundleURLName: $id, CFBundleURLSchemes: [$scheme]}]' <<<"${url_types:-null}" >/dev/null 2>&1 ||
  fail "2: Info.plist keys" "CFBundleURLTypes is '${url_types}', expected one entry ${BUNDLE_ID} / ${URL_SCHEME}"
pass "2: Info.plist keys (scheme ${URL_SCHEME})"

# 4. harvey-mcp present and executable (before 3, so a missing file is named as such)
[[ -f "${mcp}" && ! -L "${mcp}" ]] || fail "4: harvey-mcp" "Contents/MacOS/harvey-mcp is missing or not a regular file"
[[ -x "${mcp}" ]] || fail "4: harvey-mcp" "Contents/MacOS/harvey-mcp is not executable"
pass "4: harvey-mcp"

# 3. arm64 only
main_exe_name="$(plist_get CFBundleExecutable)"
[[ -n "${main_exe_name}" ]] || fail "3: lipo -archs" "CFBundleExecutable is missing"
main_exe="${contents}/MacOS/${main_exe_name}"
for bin in "${main_exe}" "${mcp}"; do
  archs="$(lipo -archs "${bin}" 2>/dev/null || true)"
  [[ "${archs}" == "arm64" ]] || fail "3: lipo -archs" "${bin#"${APP}/"} is '${archs}', expected exactly arm64"
done
pass "3: lipo -archs arm64"

# 5. Version
short="$(plist_get CFBundleShortVersionString)"
[[ "${short}" == "${VERSION}" ]] || fail "5: version" "CFBundleShortVersionString is '${short}', expected ${VERSION}"
pass "5: version ${VERSION}"

# 6. No e2e / devtools in the release build
tree="$(cd "${ROOT}" && cargo tree --locked -p harvey-app --target "${TARGET}" -e features)" ||
  fail "6: no e2e/devtools" "cargo tree failed"
if grep -q 'tauri feature "devtools"' <<<"${tree}"; then
  fail "6: no e2e/devtools" "tauri feature devtools is enabled"
fi
if grep -qi 'webdriver' <<<"${tree}"; then
  fail "6: no e2e/devtools" "a webdriver crate is in the dependency graph"
fi
# No `grep -q` after a pipe: it exits on the first match, strings dies of SIGPIPE, and pipefail hides the match.
if strings -a "${main_exe}" | grep -i 'webdriver' >/dev/null; then
  fail "6: no e2e/devtools" "the main binary contains 'webdriver'"
fi
pass "6: no e2e/devtools"

# 7. Code signature status.
# The pipeline signs nothing (60-sign.sh is #116). But ld always gives an arm64 Mach-O an ad-hoc "linker-signed"
# signature, which the kernel needs to run it, and which binds neither Info.plist nor resources. On a bundle whose
# executable is linker-signed, `codesign --verify` reports "code has no resources but signature indicates they must
# be present": that is the expected unsigned state, not a broken seal. So the check accepts:
#   - `codesign --verify` passes, or reports "not signed at all";
#   - or the bundle has no sealed resources and every Mach-O in Contents/MacOS is linker-signed (or unsigned), and
#     its own signature still matches its code (`codesign --verify` on it passes or only reports "no resources").
# It fails when the bundle carries a seal that does not verify (for example one the Info.plist patch broke), or when a
# binary was modified after linking ("invalid signature": the kernel would kill it at launch).
if verify_out="$(codesign --verify --strict "${APP}" 2>&1)"; then
  pass "7: code signature (valid signature)"
elif grep -q 'not signed at all' <<<"${verify_out}"; then
  pass "7: code signature (not signed at all)"
else
  if codesign -dv "${APP}" 2>&1 | grep '^Sealed Resources version' >/dev/null; then
    fail "7: code signature" "the bundle is sealed but the seal does not verify: ${verify_out}"
  fi
  for bin in "${contents}"/MacOS/*; do
    info="$(codesign -dv "${bin}" 2>&1 || true)"
    if ! grep -q 'not signed at all' <<<"${info}" && ! grep -q 'flags=.*linker-signed' <<<"${info}"; then
      fail "7: code signature" "${bin#"${APP}/"} has a signature that is not linker-signed and does not verify"
    fi
    if ! bin_out="$(codesign --verify --strict "${bin}" 2>&1)" &&
      ! grep -q -e 'not signed at all' -e 'code has no resources but signature indicates they must be present' \
        <<<"${bin_out}"; then
      fail "7: code signature" "${bin#"${APP}/"} does not verify: ${bin_out}"
    fi
  done
  pass "7: code signature (unsealed, linker-signed ad-hoc binaries only)"
fi

# 8. Bundle tree
log "bundle tree:"
(cd "${DIST}" && find "${APP_NAME}.app" -maxdepth 4 | sort)
pass "8: bundle tree"
log "all checks passed for ${APP}"
