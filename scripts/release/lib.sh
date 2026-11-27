#!/usr/bin/env bash
# Shared helpers for the release steps. Sourced by every step, never run directly.
#
# After sourcing, a step calls `release_init` to validate HARVEY_CHANNEL / HARVEY_VERSION and set:
#   ROOT DIST TARGET CHANNEL VERSION APP_NAME APP BUNDLE_ID URL_SCHEME ZIP_NAME TAURI_CONF_ARGS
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
TAURI_CONF="${ROOT}/crates/harvey-app/tauri.conf.json"
TAURI_DEV_CONF="${ROOT}/crates/harvey-app/tauri.dev.conf.json"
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
      TAURI_CONF_ARGS=()
      conf="${TAURI_CONF}"
      ;;
    dev)
      URL_SCHEME="harvey-dev"
      TAURI_CONF_ARGS=(--config "${TAURI_DEV_CONF}")
      conf="${TAURI_DEV_CONF}"
      ;;
    *) die "HARVEY_CHANNEL must be 'release' or 'dev' (got '${CHANNEL}')" ;;
  esac
  # Product name and identifier come from the Tauri config (the dev overlay overrides both), never hard-coded.
  APP_NAME="$(jq -er '.productName' "${conf}")" || die "no productName in ${conf}"
  BUNDLE_ID="$(jq -er '.identifier' "${conf}")" || die "no identifier in ${conf}"
  APP="${DIST}/${APP_NAME}.app"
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

require_app() {
  [[ -d "${APP}" ]] || die "${APP} not found: run 10-build-app.sh first"
}
