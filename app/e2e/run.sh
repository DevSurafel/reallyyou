#!/usr/bin/env bash
# End-to-end test on a running emulator. Needs: the release APK, Maestro, and a relay on the host at :8080.
# Usage: app/e2e/run.sh <apk> <output dir>
set -euo pipefail
apk=$1; out=$(mkdir -p "$2" && cd "$2" && pwd); cd "$(dirname "$0")/.."
peer=$out/peer; rm -rf "$peer"
node e2e/peer.mjs http://127.0.0.1:8080 "$peer" http://10.0.2.2:8080 > "$out/peer.log" 2>&1 & pid=$!
finish() { code=$?
  if [ $code != 0 ]; then
    adb exec-out screencap -p > "$out/failure.png" || true
    adb logcat -d -b crash,main | grep -v 'Skipping invisible' | grep -iE 'reallyyou|FATAL|AndroidRuntime|ReactNative|ExpoModules' | tail -80 || true
    adb exec-out uiautomator dump /dev/tty | tr '>' '\n' | grep -oE '(text|resource-id)="[^"]+"' | sort | uniq -c | head -40 || true
  fi
  find "$out/maestro" "$HOME/.maestro/tests" -name '[0-9]*-*.png' -exec cp {} "$out/shots/" \; 2>/dev/null || true
  kill $pid $log || true; cat "$out/peer.log"; grep -h '\[timing\]' "$out/app.log" || true; adb shell locksettings clear --old 1234 || true; exit $code; }
log=; trap finish EXIT
adb logcat -c || true
adb logcat -s ReactNativeJS:V AndroidRuntime:E > "$out/app.log" & log=$! # streamed: the buffer is too small for a whole run
adb shell settings put global hide_error_dialogs 1 # a slow emulator would cover the app with "Launcher isn't responding"
adb shell svc power stayon true
adb shell locksettings set-pin 1234
adb shell settings put global window_animation_scale 0
adb shell settings put global transition_animation_scale 0
adb shell settings put global animator_duration_scale 0
adb install -r "$apk"
wait_file() { for _ in $(seq 60); do [ -s "$1" ] && return; sleep 1; done; echo "missing $1"; return 1; }
wait_file "$peer/invite.txt"
flow() { f=$1; shift; maestro test --test-output-dir "$out/maestro" "$@" ".maestro/$f"; }
mkdir -p "$out/shots"
flow 1-pair.yaml -e INVITE="$(cat "$peer/invite.txt")"
wait_file "$peer/code.txt"
code=$(cat "$peer/code.txt")
flow 2-check.yaml -e CODE="$code" -e SPELLED="$(echo -n "$code" | sed 's/./& /g; s/ $//')"
touch "$peer/ask"
flow 3-answer.yaml
wait_file "$peer/asked.txt"
[ "$(cat "$peer/asked.txt")" = confirmed ] && echo "the other phone received a valid yes"
