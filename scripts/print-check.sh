#!/usr/bin/env bash
# Print PDF check on one edition (reads only): preflight, print pages against screen pages, word positions.
#   scripts/print-check.sh <edition-id> <out-folder> [page]
# On the server it runs inside the worker container; with DATABASE_URL set it runs here (needs built apps/worker,
# Ghostscript (GS_BIN), poppler and the newsprint profile (PRINT_ICC_DIR)). Exit 1 = something failed.
set -euo pipefail
ED=${1:?edition id}; OUT=${2:?out folder}; PAGE=${3:-}
[[ $ED =~ ^[0-9a-f-]{36}$ && $PAGE =~ ^[0-9]*$ ]] || { echo "bad edition id or page" >&2; exit 2; }
mkdir -p "$OUT"
cd "$(dirname "$0")/.."
if [ -n "${DATABASE_URL:-}" ]; then
  OUT=$(cd "$OLDPWD" && cd "$OUT" && pwd)
  export TEMPLATES_DIR=${TEMPLATES_DIR:-$PWD/templates} FONTS_DIR=${FONTS_DIR:-$PWD/templates/fonts}
  cd apps/worker && exec node dist/print-check.js "$ED" "$OUT" $PAGE
fi
C=${WORKER_CONTAINER:-epaper-worker}
T=/tmp/print-check-$ED-$$
rc=0
docker exec "$C" node dist/print-check.js "$ED" "$T" $PAGE || rc=$?
docker cp "$C:$T/." "$OUT/"
exit $rc
