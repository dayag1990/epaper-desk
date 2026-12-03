#!/usr/bin/env bash
# Give an existing account a new temporary password and show it ON YOUR SCREEN ONLY.
#   scripts/reset-password.sh EMAIL
# Role and paper stay exactly as they are. The password must be changed at the next sign-in.
# Run it in your own SSH session. It refuses to run when its output goes anywhere but a terminal.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ $# -ne 1 ] || [ -z "$1" ]; then echo "Say whose password: scripts/reset-password.sh EMAIL" >&2; exit 2; fi
if [ ! -t 1 ]; then echo "Run this in your own SSH terminal: the temporary password is only ever shown on a real screen." >&2; exit 2; fi
DC=(docker compose -p epaper)
"${DC[@]}" cp prisma/reset-password.mts api:/app/prisma/reset-password.mts >/dev/null
"${DC[@]}" exec -T -e RESET_EMAIL="$1" api sh -c 'cd /app && node_modules/.bin/tsx prisma/reset-password.mts'
