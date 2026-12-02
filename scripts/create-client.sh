#!/usr/bin/env bash
# Make (or reset) the one client login and show its temporary password ON YOUR SCREEN ONLY.
#   scripts/create-client.sh [email] [paper-slug] [display name]
# Run it in your own SSH session. It refuses to run when its output goes anywhere but a terminal.
set -euo pipefail
cd "$(dirname "$0")/.."
if [ ! -t 1 ]; then echo "Run this in your own SSH terminal: the temporary password is only ever shown on a real screen." >&2; exit 2; fi
DC=(docker compose -p epaper)
"${DC[@]}" cp prisma/create-client.mts api:/app/prisma/create-client.mts >/dev/null
"${DC[@]}" exec -T -e CLIENT_EMAIL="${1:-client@formedesk.com}" -e CLIENT_PAPER="${2:-thenpothigai}" -e CLIENT_NAME="${3:-Client}" api \
  sh -c 'cd /app && node_modules/.bin/tsx prisma/create-client.mts'
