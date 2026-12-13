#!/bin/bash
# Opens the BioRhythm 4-player demo (macOS, Google Chrome): three phone-sized windows side by side,
# the table display on the left and two players' phones on the right (the other 2 players are
# simulated). All reload by themselves
# whenever a file in this folder changes.
# Usage: scripts/demo.sh   (or: npm run demo)
set -euo pipefail

DIR="$(cd "$(dirname "$0")/.." && pwd)"
PORT="${DEMO_PORT:-8090}"
BASE="http://127.0.0.1:$PORT/"
W=390 H=844

# 1. Make sure the demo server (static files + live reload) is serving this folder.
# Any other server on this port (e.g. an old plain one) is replaced.
if ! curl -fs -m 1 "${BASE}__livereload" -o /dev/null -w '%{content_type}' 2>/dev/null | grep -q event-stream; then
  lsof -tiTCP:"$PORT" -sTCP:LISTEN 2>/dev/null | xargs kill 2>/dev/null || true
  sleep 0.3
  nohup node "$DIR/scripts/demo-server.mjs" "$PORT" > /tmp/biorhythm-demo-server.log 2>&1 &
  for _ in $(seq 1 25); do curl -fs "$BASE" >/dev/null 2>&1 && break; sleep 0.2; done
fi

TABLE_URL="${BASE}?demo=table"
PLAYER1_URL="${BASE}?demo&seat=1"
PLAYER2_URL="${BASE}?demo&seat=2"

# 2. Three separate Chrome app windows (own profiles, so each has its own storage).
# Running it again closes the old demo windows and starts clean, so it always shows the latest code.
CHROME="/Applications/Google Chrome.app"
if [ -d "$CHROME" ]; then
  pkill -f "user-data-dir=/tmp/biorhythm-demo-" 2>/dev/null || true
  sleep 0.5
  rm -rf /tmp/biorhythm-demo-table /tmp/biorhythm-demo-player /tmp/biorhythm-demo-player2
  open_window() { # url x profile width height
    open -na "$CHROME" --args --user-data-dir="/tmp/biorhythm-demo-$3" --app="$1" \
      --window-size="$4,$5" --window-position="$2",60 --no-first-run --no-default-browser-check
  }
  # The table phone lies on its side, so its window is landscape
  open_window "$TABLE_URL" 40 table $H $W
  open_window "$PLAYER1_URL" $((40 + H + 20)) player $W $H
  open_window "$PLAYER2_URL" $((40 + H + 20 + W + 20)) player2 $W $H
else
  # Fallback: whatever the default browser is (window sizes can't be set from here)
  open "$TABLE_URL"
  open "$PLAYER1_URL"
  open "$PLAYER2_URL"
fi

echo "Table:    $TABLE_URL"
echo "Player 1: $PLAYER1_URL"
echo "Player 2: $PLAYER2_URL"
echo "All three in one page: ${BASE}split.html"
