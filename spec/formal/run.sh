#!/usr/bin/env bash
# Runs every model and compares ProVerif's RESULT lines with expected/*.txt.
# Usage: spec/formal/run.sh [--update]
set -euo pipefail
cd "$(dirname "$0")"
mkdir -p expected out
fail=0
for f in *.pv; do
  n=${f%.pv}; lib=common.pvl
  [ "$n" = neg_unbound_answer ] && lib=neg_common_unbound.pvl
  start=$(date +%s)
  if ! timeout "${PV_TIMEOUT:-900}" proverif -lib "$lib" "$f" > "out/$n.log" 2>&1; then
    echo "== $n: ProVerif error or timeout"; tail -15 "out/$n.log"; fail=1; continue
  fi
  grep '^RESULT' "out/$n.log" > "out/$n.txt" || true
  echo "== $n ($(( $(date +%s) - start ))s)"; cat "out/$n.txt"
  [ "${1:-}" = --update ] && cp "out/$n.txt" "expected/$n.txt"
  diff -u "expected/$n.txt" "out/$n.txt" || fail=1
done
exit $fail
