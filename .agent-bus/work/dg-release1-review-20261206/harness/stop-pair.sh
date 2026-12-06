#!/usr/bin/env bash
# bash stop-pair.sh <outDir> [appPort] [mockPort]: stop the mock + app started by start-pair.sh
OUT="$1"
# On Windows the recorded subshell pids are not the node pids, so kill by listening port when given.
for p in "${2:-}" "${3:-}"; do
  [ -n "$p" ] || continue
  pid=$(netstat -ano 2>/dev/null | grep -E "127.0.0.1:$p |0.0.0.0:$p |\[::\]:$p " | grep LISTENING | awk '{print $NF}' | head -1)
  [ -n "$pid" ] && taskkill //PID "$pid" //T //F >/dev/null 2>&1 && echo "stopped port $p (pid $pid)"
done
[ -f "$OUT/pids" ] && while read -r pid; do kill "$pid" 2>/dev/null; done < "$OUT/pids"
exit 0
