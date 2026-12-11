#!/usr/bin/env bash
# Shared helpers for the release steps. Sourced by every step, never run directly.
#
# After sourcing, a step calls `release_init` to validate HARVEY_CHANNEL / HARVEY_VERSION and set:
#   CHANNEL APP_NAME BUNDLE_ID URL_SCHEME URL_TYPES_JSON TAURI_CONF_ARGS APP CONTENTS PLIST VERSION ZIP_NAME
# Set on source: ROOT DIST TARGET MCP_BIN CALENDARS_USAGE REMINDERS_USAGE MIN_MACOS.
# shellcheck disable=SC2034 # the variables set here are used by the steps that source this file
set -euo pipefail

STEP="$(basename "${0}" .sh)"

log() { printf '[%s] %s\n' "${STEP}" "$*"; }
die() {
  printf '[%s] error: %s\n' "${STEP}" "$*" >&2
  exit 1
}

require_tool() {
  local tool
  for tool in "$@"; do
    command -v "${tool}" >/dev/null 2>&1 || die "required tool not found: ${tool}"
  done
}

require_macos() {
  [[ "$(uname -s)" == "Darwin" ]] || die "macOS only"
}

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
DIST="${ROOT}/dist"
TARGET="aarch64-apple-darwin"
MCP_BIN="${ROOT}/target/${TARGET}/release/harvey-mcp"

# The French usage strings (Info.plist and fr.lproj/InfoPlist.strings).
CALENDARS_USAGE="Harvey ajoute les audiences, rendez-vous et échéances que vous créez dans les calendriers que vous avez choisis."
REMINDERS_USAGE="Harvey crée les rappels que vous lui demandez dans les listes que vous avez choisies."
MIN_MACOS="14.0"

load_channel() {
  CHANNEL="${HARVEY_CHANNEL:-release}"
  local conf
  case "${CHANNEL}" in
    release)
      URL_SCHEME="harvey"
      conf="${ROOT}/crates/harvey-app/tauri.conf.json"
      TAURI_CONF_ARGS=()
      ;;
    dev)
      URL_SCHEME="harvey-dev"
      conf="${ROOT}/crates/harvey-app/tauri.dev.conf.json"
      TAURI_CONF_ARGS=(--config "${conf}")
      ;;
    *) die "HARVEY_CHANNEL must be 'release' or 'dev' (got '${CHANNEL}')" ;;
  esac
  # Product name and identifier come from the Tauri config (the dev overlay overrides both), never hard-coded.
  APP_NAME="$(jq -er '.productName' "${conf}")" || die "no productName in ${conf}"
  BUNDLE_ID="$(jq -er '.identifier' "${conf}")" || die "no identifier in ${conf}"
  APP="${DIST}/${APP_NAME}.app"
  CONTENTS="${APP}/Contents"
  PLIST="${CONTENTS}/Info.plist"
  # The CFBundleURLTypes value 30 writes and 40 expects.
  URL_TYPES_JSON="$(jq -cn --arg id "${BUNDLE_ID}" --arg scheme "${URL_SCHEME}" \
    '[{CFBundleURLName: $id, CFBundleURLSchemes: [$scheme]}]')"
}

load_version() {
  # Single source: [workspace.package] version, as cargo resolves it for harvey-app.
  VERSION="$(cd "${ROOT}" && cargo metadata --no-deps --format-version 1 --locked |
    jq -r '.packages[] | select(.name == "harvey-app") | .version')" || VERSION=""
  [[ -n "${VERSION}" ]] || die "could not read the workspace version with cargo metadata"
  if [[ -n "${HARVEY_VERSION:-}" && "${HARVEY_VERSION}" != "${VERSION}" ]]; then
    die "version mismatch: HARVEY_VERSION=${HARVEY_VERSION} but the workspace version is ${VERSION}"
  fi
  ZIP_NAME="${APP_NAME// /-}-${VERSION}-arm64-unsigned.zip"
}

release_init() {
  require_macos
  require_tool jq cargo
  load_channel
  load_version
}

# True when the bundle carries a resource seal. Output is captured before grep: `cmd | grep -q` would SIGPIPE cmd
# on an early match, and pipefail would turn the match into a failure.
has_seal() {
  local info
  info="$(codesign -dv "$1" 2>&1 || true)"
  grep -q '^Sealed Resources version' <<<"${info}"
}

require_app() {
  [[ -d "${APP}" ]] || die "${APP} not found: run 10-build-app.sh first"
}
