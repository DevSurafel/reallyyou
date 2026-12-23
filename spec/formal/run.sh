#!/usr/bin/env bash
# Runs the models and compares ProVerif's RESULT lines with expected/<model>.txt.
# Usage: run.sh [--update] [model ...]     (no model: all of them)
set -uo pipefail
cd "$(dirname "$0")"
update=0; [ "${1:-}" = --update ] && { update=1; shift; }
models=("$@"); [ $# -eq 0 ] && models=($(ls *.pv | sed 's/\.pv$//'))
mkdir -p expected out
fail=0
for n in "${models[@]}"; do
  lib=common.pvl
  [ "$n" = neg_unbound_answer ] && lib=neg_common_unbound.pvl
  start=$(date +%s)
  if ! timeout "${PV_TIMEOUT:-420}" proverif -lib "$lib" "$n.pv" > "out/$n.log" 2>&1; then
    echo "== $n: ProVerif error or timeout"; cut -c1-400 "out/$n.log" | tail -25; fail=1; continue
  fi
  grep '^RESULT' "out/$n.log" | sed -E 's/_[0-9]+//g' > "out/$n.txt"
  echo "== $n ($(( $(date +%s) - start ))s)"; cat "out/$n.txt"
  [ $update = 1 ] && cp "out/$n.txt" "expected/$n.txt"
  diff -u "expected/$n.txt" "out/$n.txt" || fail=1
done
exit $fail
