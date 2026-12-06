#!/usr/bin/env bash
# Start a strict mock OpenAI + a `next start` of a build wired to it.
#   bash start-pair.sh <appDir> <appPort> <mockPort> <outDir> [OPENAI_COMPATIBLE_MODEL] [LLM_PROVIDER] [extra env assignments...]
# Use the literal value UNSET for model/provider to leave the variable out.
# Writes <outDir>/server.log (app stdout+stderr), <outDir>/mock.log, <outDir>/mock-requests.jsonl, <outDir>/outbound.jsonl, <outDir>/pids
# Stop with: bash stop-pair.sh <outDir>
set -u
H="$(cd "$(dirname "$0")" && pwd)"
APP="$1"; APORT="$2"; MPORT="$3"; OUT="$4"; MODEL="${5:-UNSET}"; PROV="${6:-openai-compatible}"; shift 6 2>/dev/null || shift $#
mkdir -p "$OUT"; OUT="$(cd "$OUT" && pwd)"; APP="$(cd "$APP" && pwd)"; : > "$OUT/server.log"; : > "$OUT/mock-requests.jsonl"; : > "$OUT/outbound.jsonl"
node "$H/mock-openai.cjs" "$MPORT" "$OUT/mock-requests.jsonl" > "$OUT/mock.log" 2>&1 < /dev/null &
echo $! > "$OUT/pids"
ENVV=(NEXT_TELEMETRY_DISABLED=1 OPENAI_COMPATIBLE_API_KEY=sk-mock-qa ADMIN_SESSION_SECRET=qa-secret-qa-secret-qa-secret-32 MOCK_OPENAI_PORT="$MPORT" OUTBOUND_LOG="$(cygpath -m "$OUT/outbound.jsonl")" NODE_OPTIONS="--require $(cygpath -m "$H/preload.cjs")")
[ "$MODEL" != "UNSET" ] && ENVV+=(OPENAI_COMPATIBLE_MODEL="$MODEL")
[ "$PROV" != "UNSET" ] && ENVV+=(LLM_PROVIDER="$PROV")
ENVV+=("$@")
( cd "$APP" && env -u DATABASE_URL -u DIRECT_URL -u OPENAI_API_KEY -u ANTHROPIC_API_KEY -u OPENAI_COMPATIBLE_BASE_URL -u OPENAI_COMPATIBLE_MODEL -u LLM_PROVIDER "${ENVV[@]}" node node_modules/next/dist/bin/next start -p "$APORT" >> "$OUT/server.log" 2>&1 ) > /dev/null 2>&1 &
echo $! >> "$OUT/pids"
for i in $(seq 1 60); do
  curl -s -o /dev/null -w "%{http_code}" "http://127.0.0.1:$APORT/privacy-policy" 2>/dev/null | grep -q 200 && { echo "ready app=$APORT mock=$MPORT model=$MODEL provider=$PROV"; exit 0; }
  sleep 1
done
echo "app did not become ready; tail:"; tail -20 "$OUT/server.log"; exit 1
