#!/usr/bin/env bash
# SPIKE(#26): measurement runbook for the widget spike. The USER runs it, outside the agent
# sandbox, after `scripts/spike/widget-build.sh --signed` and after adding the
# "Harvey (spike)" widget to the desktop.
#
# Usage: HARVEY_TEAM_ID=<TeamID> scripts/spike/widget-measure.sh [--taps N] [--cold N] [--label L]
#   --taps N   warm taps to make on the widget's +1 button (default 20)
#   --cold N   cold taps: the script kills the extension before each one (default 5)
#   --label L  suffix of the evidence files (default: macos-<version>)
#
# It records, into docs/adr/evidence/003-widget/ (home directory and Team ID redacted):
#   <label>-environment.txt  macOS, Xcode, hardware model class, .appex size
#   <label>-memory.txt       footprint / vmmap samples of the extension + logged phys_footprint
#   <label>-latency.txt      intent and getTimeline timings from the spike's log points
#   <label>-log.txt          raw `log show` of subsystem com.harvey.dev.spike
#   <label>-jetsam.txt       memorystatus lines and JetsamEvent reports naming the extension
#   <label>-same-path.txt    host, CLI stand-in and widget paths and counter values
#   <label>-pluginkit.txt    pluginkit registration of the extension
set -euo pipefail
root="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$root"

taps=20
cold=5
label="macos-$(sw_vers -productVersion)"
while [[ $# -gt 0 ]]; do
  case "$1" in
    --taps) taps="${2:?}"; shift 2 ;;
    --cold) cold="${2:?}"; shift 2 ;;
    --label) label="${2:?}"; shift 2 ;;
    *) echo "usage: $0 [--taps N] [--cold N] [--label L]" >&2; exit 2 ;;
  esac
done
for n in "$taps" "$cold"; do
  [[ "$n" =~ ^[0-9]+$ ]] || { echo "--taps and --cold take a non-negative integer" >&2; exit 2; }
done

team="${HARVEY_TEAM_ID:?set HARVEY_TEAM_ID to your Apple Team ID}"
app=/Applications/HarveySpikeHost.app
appex="$app/Contents/PlugIns/HarveyWidgetExtension.appex"
proc=HarveyWidgetExtension
subsystem=com.harvey.dev.spike
out="$root/docs/adr/evidence/003-widget"
work="$(mktemp -d "${TMPDIR:-/tmp}/widget-measure.XXXXXX")"
trap 'kill "${sampler:-}" 2>/dev/null || true; rm -rf "$work"' EXIT
mkdir -p "$out"

[[ -d "$appex" ]] || { echo "not installed: $app (run widget-build.sh --signed)" >&2; exit 1; }

redact() {
  # Literal matches (\Q…\E). The user name only as a standalone token, so a short one
  # (e.g. "dev") leaves identifiers such as "com.harvey.dev" intact.
  R_HOME="$HOME" R_TEAM="$team" R_USER="$(id -un)" perl -pe '
    s/\Q$ENV{R_HOME}\E/~/g;
    s/\Q$ENV{R_TEAM}\E/<TeamID>/g;
    s/(?<![\w.-])\Q$ENV{R_USER}\E(?![\w.-])/<user>/g;
  '
}
save() { redact > "$out/$label-$1.txt"; echo "wrote docs/adr/evidence/003-widget/$label-$1.txt"; }
pause() { read -r -p "$1 [Enter] " _; }
pid_of() { pgrep -x "$proc" | head -n 1 || true; }
snap_vmmap() {
  local pid
  pid="$(pid_of)"
  if [[ -n "$pid" ]]; then vmmap --summary "$pid" > "$work/vmmap-$1.txt" 2>&1 || true; fi
}

start="$(date '+%Y-%m-%d %H:%M:%S')"

{
  echo "date: $start"
  sw_vers
  echo "hardware model: $(sysctl -n hw.model) ($(sysctl -n machdep.cpu.brand_string))"
  echo "memory: $(( $(sysctl -n hw.memsize) / 1073741824 )) GiB"
  xcodebuild -version
  echo "appex du -sk: $(du -sk "$appex" | cut -f1) KiB"
  echo "extension binary bytes: $(stat -f %z "$appex/Contents/MacOS/$proc")"
  echo "== extension signature"
  codesign -dv "$appex" 2>&1 | grep -E '^(Identifier|Authority|TeamIdentifier|Signature)' || true
  echo "== extension entitlements"
  codesign -d --entitlements - --xml "$appex" 2>/dev/null | plutil -p - || true
  echo "== embedded provisioning profile"
  if [[ -f "$appex/Contents/embedded.provisionprofile" ]]; then echo present; else echo absent; fi
} | save environment

pluginkit -m -v -p com.apple.widgetkit-extension 2>&1 | grep -i harvey | save pluginkit || true

# Memory: sample the extension's footprint in the background for the whole tap session.
sample_memory() {
  while :; do
    pid="$(pid_of)"
    if [[ -n "$pid" ]]; then
      echo "--- $(date '+%H:%M:%S') pid=$pid"
      footprint --noCategories -p "$pid" 2>&1 | grep -iE 'footprint|peak' || true
    fi
    sleep 0.5
  done
}
sample_memory > "$work/samples.txt" 2>&1 &
sampler=$!

echo
echo "== Quit HarveySpikeHost now: the widget must work while the host app is not running."
pause "Host app quit?"
if pgrep -x HarveySpikeHost >/dev/null; then echo "HarveySpikeHost is still running; quit it first." >&2; exit 1; fi
echo "host app running during taps: no" > "$work/host-state.txt"

echo
echo "== Warm taps: tap the widget's +1 button $taps times (about one per second)."
pause "Ready?"
pause "Done tapping $taps times?"
snap_vmmap warm

echo
echo "== Cold taps: the script stops the extension before each tap ($cold taps)."
# Not `seq 1 "$cold"`: BSD seq counts down, so --cold 0 would make two taps.
for (( i = 1; i <= cold; i++ )); do
  killall -9 "$proc" 2>/dev/null || true
  sleep 2
  pause "Cold tap $i/$cold: tap +1 once, wait for the number to change, then"
done
snap_vmmap cold
kill "$sampler" 2>/dev/null || true

log show --start "$start" --info --debug --signpost --style ndjson \
  --predicate "subsystem == \"$subsystem\"" > "$work/log.ndjson" 2>/dev/null || true
log show --start "$start" --info --debug --signpost --style compact \
  --predicate "subsystem == \"$subsystem\"" > "$work/log-raw.txt" 2>&1 || true
save log < "$work/log-raw.txt"

# Timings from the log points (SpikeStore.logPoint): per intent, perform → FFI return →
# reload requested → next getTimeline completion. The extension pid tells cold from warm.
# Non-fatal: a parse failure must not discard the memory, jetsam and same-path evidence below.
python3 -I - "$work/log.ndjson" > "$work/latency.txt" <<'PY' || echo "latency analysis failed (see log.txt)" >> "$work/latency.txt"
import json, statistics, sys
from datetime import datetime
events = []
for line in open(sys.argv[1]):
    try:
        e = json.loads(line)
    except ValueError:
        continue
    msg = e.get("eventMessage", "")
    point = msg.split(" ", 1)[0]
    ts = datetime.strptime(e["timestamp"][:26], "%Y-%m-%d %H:%M:%S.%f")
    fp = next((int(t.split("=")[1]) for t in msg.split() if t.startswith("phys_footprint=")), None)
    events.append((ts, e.get("processID"), point, fp))
events.sort()
seen_pids, taps, peak = set(), [], {}
for i, (ts, pid, point, fp) in enumerate(events):
    if fp is not None:
        kind = point.split(".")[0]
        peak[kind] = max(peak.get(kind, 0), fp)
    if point != "intent.perform":
        continue
    cold = pid not in seen_pids
    seen_pids.add(pid)
    t = {"cold": cold}
    for ts2, pid2, p2, _ in events[i + 1:]:
        ms = (ts2 - ts).total_seconds() * 1000
        if pid2 == pid:
            first_ffi = {"ffi", "ffi_failed"}.isdisjoint(t)
            if p2 == "intent.ffiReturned" and first_ffi:
                t["ffi"] = ms
            elif p2 == "intent.ffiFailed" and first_ffi:
                t["ffi_failed"] = True
            elif p2 == "intent.reloadRequested" and "reload" not in t:
                t["reload"] = ms
        if p2 == "getTimeline.completed" and "reload" in t:
            t["timeline"] = ms
            break
    taps.append(t)
print("intent taps:", len(taps), "(cold = first intent of an extension process)")
for kind in ("cold", "warm"):
    sel = [t for t in taps if t["cold"] == (kind == "cold")]
    print(f"== {kind}: {len(sel)} taps, {sum(1 for t in sel if t.get('ffi_failed'))} failed writes")
    for key, name in (("ffi", "perform -> FFI committed"), ("reload", "perform -> reload requested"),
                      ("timeline", "perform -> timeline completed")):
        vals = [t[key] for t in sel if key in t]
        if vals:
            print(f"  {name}: median {statistics.median(vals):.1f} ms, max {max(vals):.1f} ms (n={len(vals)})")
print("== peak phys_footprint from log points (bytes)")
for kind, value in sorted(peak.items()):
    print(f"  {kind}: {value} ({value / 1048576:.1f} MiB)")
PY
cat "$work/host-state.txt" "$work/latency.txt" | save latency

{
  echo "== footprint samples of $proc (every 0.5 s while it runs)"
  cat "$work/samples.txt"
  for f in "$work"/vmmap-*.txt; do
    [[ -f "$f" ]] || continue
    echo "== $(basename "$f" .txt)"
    grep -E 'Physical footprint|^TOTAL|MALLOC|__TEXT|__LINKEDIT' "$f" || cat "$f"
  done
  echo "== phys_footprint logged by the spike (see latency.txt for the peaks)"
  grep -E 'phys_footprint=' "$work/log-raw.txt" || true
} | save memory

{
  echo "== memorystatus / jetsam log lines naming $proc since $start"
  log show --start "$start" --predicate "eventMessage CONTAINS[c] \"$proc\" AND (eventMessage CONTAINS[c] \"memorystatus\" OR eventMessage CONTAINS[c] \"jetsam\" OR eventMessage CONTAINS[c] \"memory limit\")" \
    --style compact 2>&1 | tail -n 50 || true
  echo "== JetsamEvent reports mentioning $proc"
  for f in "$HOME"/Library/Logs/DiagnosticReports/JetsamEvent*.ips /Library/Logs/DiagnosticReports/JetsamEvent*.ips; do
    # An `if`, not `&&`: a false test as the loop's last command would fail the pipeline and,
    # under `set -e -o pipefail`, end the script before the same-path check.
    if [[ -f "$f" ]] && grep -q "$proc" "$f" 2>/dev/null; then
      echo "$f"
      grep -A3 "\"$proc\"" "$f" | head -n 20 || true
    fi
  done
} | save jetsam

echo
echo "== Same-path check"
{
  echo "-- paths logged by the host and the widget"
  grep -oE '(host|extension) group path: .*' "$work/log-raw.txt" | sort -u || true
  echo "-- CLI stand-in (harvey-mcp stand-in, not sandboxed)"
  # A CLI failure (e.g. the group container is not readable) is evidence: record its exit code.
  HARVEY_TEAM_ID="$team" cargo run -q -p harvey-ffi --locked --example spike_cli -- get 2>&1 \
    || echo "spike_cli get exited with $?"
} > "$work/same-path.txt"
redact < "$work/same-path.txt"
pause "Launch HarveySpikeHost again (it was quit for the taps), click Relire, then"
read -r -p "Counter value shown by the widget now: " widget_value
read -r -p "Counter value shown by the host app: " host_value
HARVEY_TEAM_ID="$team" cargo run -q -p harvey-ffi --locked --example spike_cli -- increment > "$work/cli-inc.txt" 2>&1 \
  || echo "spike_cli increment exited with $?" >> "$work/cli-inc.txt"
redact < "$work/cli-inc.txt"
pause "Click 'Recharger le widget' in the host app, check the widget shows the new value, then"
read -r -p "Counter value shown by the widget after the CLI increment: " widget_after
{
  cat "$work/same-path.txt"
  echo "widget value: $widget_value"
  echo "host value: $host_value"
  echo "-- CLI increment"
  cat "$work/cli-inc.txt"
  echo "widget value after CLI increment + reload: $widget_after"
} | save same-path

echo
echo "Done. Review the files (no personal data should remain), then hand them to the lead."
