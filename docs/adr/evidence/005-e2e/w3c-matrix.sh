#!/usr/bin/env bash
# Reproduces the W3C command matrix of plugin-evaluation.md against the real WKWebView (ADR-005, spec #28 §2.2).
# Builds a throwaway variant of the e2e test app with a second webview window `probe` (injected through
# TAURI_CONFIG, never committed), launches it with fresh temp dirs on a loopback port, drives it with curl, quits it.
# Run from the repo root on macOS, outside any sandbox (it opens windows): docs/adr/evidence/005-e2e/w3c-matrix.sh
# Output: target/e2e-matrix/{matrix.log,app.log,page.png,element.png,probe.png}.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

OUT="target/e2e-matrix"
PORT="${PORT:-4445}"
BASE="http://127.0.0.1:${PORT}"
ACCENTED='« Éléonore Dupré-Çà, cœur »'
NEW_SESSION='{"capabilities":{"alwaysMatch":{"wdio:tauriServiceOptions":{"windowLabel":"main"}}}}'
rm -rf "${OUT}" && mkdir -p "${OUT}"
LOG="${OUT}/matrix.log"
exec > >(tee "${LOG}") 2>&1

# Same main window as tauri.e2e.conf.json (arrays replace on merge), plus the throwaway `probe` window.
probe_config="$(jq -c '{app: {windows: (.app.windows + [{label: "probe", title: "Probe", url: "index.html",
  width: 480, height: 360, incognito: true}])}}' crates/harvey-app/tauri.e2e.conf.json)"

echo "== build (ui + e2e app with a probe window, own target dir)"
bun run --cwd ui build >/dev/null
TAURI_CONFIG="${probe_config}" CARGO_TARGET_DIR=target/e2e-probe \
  cargo build -p harvey-app --features e2e,fake-platform --locked
app="target/e2e-probe/debug/harvey-app"

# A stale app on the port would answer instead of the one launched below: refuse to start.
if curl -s -o /dev/null --max-time 2 "${BASE}/status"; then
  echo "port ${PORT} is already in use (a stale harvey-app?): stop it or set PORT=… and run again" >&2
  exit 1
fi

data="$(mktemp -d)" && local_dir="$(mktemp -d)"
HARVEY_DATA_DIR="${data}" HARVEY_LOCAL_DIR="${local_dir}" TAURI_WEBDRIVER_PORT="${PORT}" "${app}" \
  >"${OUT}/app.log" 2>&1 &
app_pid=$!
trap 'kill "${app_pid}" 2>/dev/null || true; rm -rf "${data}" "${local_dir}"' EXIT

start=$(date +%s)
until curl -sf "${BASE}/status" | jq -e '.value.ready' >/dev/null 2>&1; do
  kill -0 "${app_pid}" 2>/dev/null || { echo "app exited before ready"; tail -20 "${OUT}/app.log"; exit 1; }
  (($(date +%s) - start < 60)) || { echo "not ready after 60 s"; tail -20 "${OUT}/app.log"; exit 1; }
  sleep 0.5
done
echo "== ready after $(($(date +%s) - start)) s: $(curl -s "${BASE}/status")"

# wd METHOD PATH [JSON]: prints the HTTP code and the body (long values cut), keeps the body in LAST.
wd() {
  local method="$1" path="$2" body="${3:-}" response code
  local args=()
  [[ -n "${body}" ]] && args=(-H 'Content-Type: application/json' -d "${body}")
  response="$(curl -s -w '\n%{http_code}' -X "${method}" ${args[@]+"${args[@]}"} "${BASE}${path}")"
  code="${response##*$'\n'}"
  LAST="${response%$'\n'*}"
  printf '   %s %s -> %s %s\n' "${method}" "${path/${SID:-none}/\{sid\}}" "${code}" \
    "$(jq -c '.value | if type == "string" and length > 120 then .[:60] + "…(\(length) chars)" else . end' \
      <<<"${LAST}" 2>/dev/null || head -c 200 <<<"${LAST}")"
}
# wd_wait METHOD PATH JSON: like wd, but retries silently for up to 5 s until the endpoint answers 2xx (an implicit
# wait for finds that must succeed: the page may not have rendered yet), then logs the final answer.
wd_wait() {
  local deadline=$((SECONDS + 5))
  until curl -sf -o /dev/null -X "$1" -H 'Content-Type: application/json' -d "$3" "${BASE}$2" ||
    ((SECONDS >= deadline)); do sleep 0.2; done
  wd "$@"
}
value() { jq -r "${1:-.value}" <<<"${LAST}"; }
element_id() { jq -r '.value | to_entries[0].value' <<<"${LAST}"; }
row() { echo; echo "== $*"; }

row "new session (window main)"
wd POST /session "${NEW_SESSION}"
SID="$(value .value.sessionId)"
S="/session/${SID}"
echo "   capabilities: $(jq -c .value.capabilities <<<"${LAST}")"

row "get title"
wd GET "${S}/title"

row "find element: css, xpath, tag name, link text"
wd_wait POST "${S}/element" '{"using":"css selector","value":"h1"}'
h1="$(element_id)"
wd_wait POST "${S}/element" '{"using":"xpath","value":"//button[normalize-space()=\"Commencer\"]"}'
button="$(element_id)"
wd POST "${S}/elements" '{"using":"tag name","value":"p"}'
wd POST "${S}/element" '{"using":"css selector","value":"[data-testid=\"does-not-exist\"]"}'

row "element text / attribute / property / displayed / enabled / computed role + label"
wd GET "${S}/element/${h1}/text"
wd_wait POST "${S}/element" '{"using":"css selector","value":"[role=\"status\"]"}'
status_el="$(element_id)"
wd GET "${S}/element/${status_el}/text"
wd GET "${S}/element/${status_el}/attribute/role"
wd GET "${S}/element/${button}/property/type"
wd GET "${S}/element/${h1}/displayed"
wd GET "${S}/element/${button}/enabled"
wd GET "${S}/element/${button}/computedrole"
wd GET "${S}/element/${button}/computedlabel"

row "click"
wd POST "${S}/element/${button}/click" '{}'
wd POST "${S}/execute/sync" '{"script":"return document.activeElement && document.activeElement.textContent","args":[]}'

row "execute script sync (with args) + inject a probe input"
wd POST "${S}/execute/sync" '{"script":"return arguments[0] + arguments[1]","args":[40,2]}'
wd POST "${S}/execute/sync" '{"script":"const i = document.createElement(\"input\"); i.id = \"wd-probe\"; i.setAttribute(\"aria-label\", \"Sonde\"); document.body.appendChild(i); return i","args":[]}'
input="$(element_id)"

row "send keys (accented, no IME) then read back"
wd POST "${S}/element/${input}/value" "$(jq -cn --arg t "${ACCENTED}" '{text: $t}')"
wd GET "${S}/element/${input}/property/value"
got="$(value)"
[[ "${got}" == "${ACCENTED}" ]] && echo "   send keys round trip: OK" || echo "   send keys round trip: MISMATCH (${got})"
wd POST "${S}/execute/sync" '{"script":"return document.getElementById(\"wd-probe\").value","args":[]}'

row "clear"
wd POST "${S}/element/${input}/clear" '{}'
wd GET "${S}/element/${input}/property/value"

row "execute script async"
wd POST "${S}/execute/async" '{"script":"const done = arguments[arguments.length - 1]; setTimeout(() => done(\"async-ok\"), 200)","args":[]}'

row "page screenshot / element screenshot"
wd GET "${S}/screenshot"
value | base64 -d >"${OUT}/page.png" && file "${OUT}/page.png"
wd GET "${S}/element/${h1}/screenshot"
value | base64 -d >"${OUT}/element.png" && file "${OUT}/element.png"

row "window handles / switch window (main + probe)"
wd GET "${S}/window"
wd GET "${S}/window/handles"
wd POST "${S}/window" '{"handle":"probe"}'
wd GET "${S}/window"
wd_wait POST "${S}/element" '{"using":"css selector","value":"h1"}'
wd GET "${S}/screenshot"
value | base64 -d >"${OUT}/probe.png" && file "${OUT}/probe.png"
wd POST "${S}/window" '{"handle":"main"}'
wd GET "${S}/title"
wd POST "${S}/window/new" '{"type":"window"}'

row "navigation (blocked by the app's navigation guard, expected)"
wd GET "${S}/url"
wd POST "${S}/url" '{"url":"https://example.com/"}'
wd GET "${S}/url"

row "delete session"
wd DELETE "${S}"
wd GET "${S}/title"

row "behaviour when the app quits"
wd POST /session "${NEW_SESSION}"
SID="$(value .value.sessionId)"
kill -TERM "${app_pid}"
quit_start=$(date +%s)
while kill -0 "${app_pid}" 2>/dev/null && (($(date +%s) - quit_start < 5)); do sleep 0.2; done
kill -0 "${app_pid}" 2>/dev/null && echo "   app still alive 5 s after SIGTERM" || echo "   app exited after SIGTERM"
curl -s -m 3 "${BASE}/session/${SID}/title" && echo || echo "   request after quit: curl exit $? (no listener)"

echo
echo "== hermeticity: files under the temp dirs"
find "${data}" "${local_dir}" -type f | head || true
echo "== done, log in ${LOG}"
