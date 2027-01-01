#!/usr/bin/env bash
# Step 40 (SPEC §13 step 4, unsigned part): check the assembled bundle. Read-only.
# Each failure names its check: "FAIL [check N: name] detail", then exit 1.
set -euo pipefail
# shellcheck source-path=SCRIPTDIR source=lib.sh
source "$(dirname "${BASH_SOURCE[0]}")/lib.sh"
release_init
require_tool plutil lipo codesign strings
require_app

strings_file="${CONTENTS}/Resources/fr.lproj/InfoPlist.strings"
mcp="${CONTENTS}/MacOS/harvey-mcp"

fail() {
  printf '[%s] FAIL [check %s] %s\n' "${STEP}" "$1" "$2" >&2
  exit 1
}
pass() { log "ok   [check $1]"; }

plist_get() { plutil -extract "$1" raw -o - "${PLIST}" 2>/dev/null || true; }

# 1. plutil -lint
for f in "${PLIST}" "${strings_file}"; do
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
url_types="$(plutil -extract CFBundleURLTypes json -o - "${PLIST}" 2>/dev/null || true)"
jq -e --argjson want "${URL_TYPES_JSON}" '. == $want' <<<"${url_types:-null}" >/dev/null 2>&1 ||
  fail "2: Info.plist keys" "CFBundleURLTypes is '${url_types}', expected one entry ${BUNDLE_ID} / ${URL_SCHEME}"
pass "2: Info.plist keys (scheme ${URL_SCHEME})"

# 4. harvey-mcp present and executable (before 3, so a missing file is named as such)
[[ -f "${mcp}" && ! -L "${mcp}" ]] || fail "4: harvey-mcp" "Contents/MacOS/harvey-mcp is missing or not a regular file"
[[ -x "${mcp}" ]] || fail "4: harvey-mcp" "Contents/MacOS/harvey-mcp is not executable"
pass "4: harvey-mcp"

# 3. arm64 only
main_exe_name="$(plist_get CFBundleExecutable)"
[[ -n "${main_exe_name}" ]] || fail "3: lipo -archs" "CFBundleExecutable is missing"
main_exe="${CONTENTS}/MacOS/${main_exe_name}"
for bin in "${main_exe}" "${mcp}"; do
  archs="$(lipo -archs "${bin}" 2>/dev/null || true)"
  [[ "${archs}" == "arm64" ]] || fail "3: lipo -archs" "${bin#"${APP}/"} is '${archs}', expected exactly arm64"
done
pass "3: lipo -archs arm64"

# 5. Version
short="$(plist_get CFBundleShortVersionString)"
[[ "${short}" == "${VERSION}" ]] || fail "5: version" "CFBundleShortVersionString is '${short}', expected ${VERSION}"
pass "5: version ${VERSION}"

# 6. No e2e / devtools in the release build. The e2e test build (ADR-005) is debug only and refused by three guards in
# harvey-app; this is the fourth. The e2e WebDriver plugin (tauri-plugin-wdio-webdriver) is caught by the `webdriver`
# matches: if it is ever replaced by a crate whose name lacks "webdriver", add that name here.
E2E_IDENTIFIER="$(jq -er .identifier "${ROOT}/crates/harvey-app/tauri.e2e.conf.json")" ||
  fail "6: no e2e/devtools" "cannot read the e2e identifier from tauri.e2e.conf.json"
# Local paths are dropped before matching: the checkout's own path may contain "webdriver" or "e2e" (a worktree name).
tree="$(cd "${ROOT}" && cargo tree --locked -p harvey-app --target "${TARGET}" -e features)" ||
  fail "6: no e2e/devtools" "cargo tree failed"
tree="$(sed -E 's# \(/[^)]*\)##g' <<<"${tree}")"
if grep -q 'tauri feature "devtools"' <<<"${tree}"; then
  fail "6: no e2e/devtools" "tauri feature devtools is enabled"
fi
# The root package's own features only show in the inverted tree.
app_features="$(cd "${ROOT}" && cargo tree --locked -p harvey-app --target "${TARGET}" -e features -i harvey-app)" ||
  fail "6: no e2e/devtools" "cargo tree -i harvey-app failed"
if grep -q 'harvey-app feature "e2e"' <<<"${app_features}"; then
  fail "6: no e2e/devtools" "harvey-app feature e2e is enabled"
fi
if grep -qi 'webdriver' <<<"${tree}"; then
  fail "6: no e2e/devtools" "a webdriver crate (e.g. the e2e plugin) is in the dependency graph"
fi
# No `grep -q` after a pipe: it exits on the first match, strings dies of SIGPIPE, and pipefail hides the match.
# The checkout path is cut out of each string, not the whole line dropped: Rust string literals are not NUL-separated,
# so one `strings` line can hold several literals, and dropping it would hide a match next to the path.
main_strings="$(strings -a "${main_exe}" | ROOT="${ROOT}" awk '{
  root = ENVIRON["ROOT"]
  while (root != "" && (i = index($0, root)) > 0) $0 = substr($0, 1, i - 1) substr($0, i + length(root))
  print
}')" || fail "6: no e2e/devtools" "strings failed on the main binary"
if grep -i 'webdriver' >/dev/null <<<"${main_strings}"; then
  fail "6: no e2e/devtools" "the main binary contains 'webdriver'"
fi
# The test hooks of the e2e build: the variable of its panels and the row of its counter.
if grep -E 'HARVEY_E2E_|e2e\.counter' >/dev/null <<<"${main_strings}"; then
  fail "6: no e2e/devtools" "the main binary contains an e2e test hook"
fi
if grep -F "${E2E_IDENTIFIER}" >/dev/null <<<"${main_strings}"; then
  fail "6: no e2e/devtools" "the main binary embeds the e2e identifier ${E2E_IDENTIFIER}"
fi
# The e2e-only pages (`ui/e2e-pages`, the 50-page long-note host of the editor latency spec) are built into
# `ui/dist-e2e` only; the default build forbids them. Belt and braces: neither the embedded asset paths of the main
# binary nor the release frontend (`ui/dist`, when it is still on disk) may mention them.
if grep -Ei 'e2e-pages/|long-note\.(html|json)' >/dev/null <<<"${main_strings}"; then
  fail "6: no e2e/devtools" "the main binary embeds an e2e-pages or long-note asset"
fi
if [[ -d "${ROOT}/ui/dist" ]]; then
  e2e_assets="$(find "${ROOT}/ui/dist" \( -iname '*e2e-pages*' -o -iname '*long-note*' \) -print -quit)" ||
    fail "6: no e2e/devtools" "find failed on ui/dist"
  [[ -z "${e2e_assets}" ]] || fail "6: no e2e/devtools" "the bundled frontend contains ${e2e_assets#"${ROOT}/"}"
fi
pass "6: no e2e/devtools"

# 7. Code signature status. Nothing is signed, but ld gives every arm64 Mach-O an ad-hoc "linker-signed" signature
# with no sealed resources, so `codesign --verify` on the bundle reports "code has no resources…": that is the expected
# unsigned state. See README › "Signing: why check 7 accepts a linker-signed bundle".
check7="7: code signature"
if verify_out="$(codesign --verify --strict "${APP}" 2>&1)"; then
  pass "${check7} (valid signature)"
elif grep -q 'not signed at all' <<<"${verify_out}"; then
  pass "${check7} (not signed at all)"
elif has_seal "${APP}"; then
  fail "${check7}" "the bundle is sealed but the seal does not verify: ${verify_out}"
else
  for bin in "${CONTENTS}"/MacOS/*; do
    info="$(codesign -dv "${bin}" 2>&1 || true)"
    grep -q -e 'not signed at all' -e 'flags=.*linker-signed' <<<"${info}" ||
      fail "${check7}" "${bin#"${APP}/"} has a signature that is not linker-signed and does not verify"
    # The binary's own signature must still match its code (a post-link edit makes the kernel kill it).
    bin_out="$(codesign --verify --strict "${bin}" 2>&1)" ||
      grep -q -e 'not signed at all' -e 'code has no resources but signature indicates they must be present' \
        <<<"${bin_out}" ||
      fail "${check7}" "${bin#"${APP}/"} does not verify: ${bin_out}"
  done
  pass "${check7} (unsealed, linker-signed ad-hoc binaries only)"
fi

# 8. Bundle tree
log "bundle tree:"
(cd "${DIST}" && find "${APP_NAME}.app" -maxdepth 4 | sort)
pass "8: bundle tree"
log "all checks passed for ${APP}"
