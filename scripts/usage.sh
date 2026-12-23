#!/bin/bash
# How much BioRhythm is used: the sync server's anonymous usage counts (server/room-core.js note,
# written by server/worker.js to the Analytics Engine dataset biorhythm_usage).
#   scripts/usage.sh [days=30] [report]
# reports: daily (default: games made, players joining, resets, games ended, per day),
#          games (games ended: how many players, phones and tables, and how long they lasted),
#          tables (how many players joined with a phone or as a table display)
# Needs jq, and in the environment (never in the repo):
#   CLOUDFLARE_ACCOUNT_ID  the account's id (npx wrangler whoami shows it)
#   CLOUDFLARE_API_TOKEN   an API token with Account > Account Analytics > Read
#                          (dash.cloudflare.com > My Profile > API Tokens > Create Token)
# Counts are kept for 3 months. Rows can be sampled when there are very many, so totals are
# SUM(_sample_interval), not count().
set -euo pipefail
days=${1:-30}
report=${2:-daily}
: "${CLOUDFLARE_ACCOUNT_ID:?set CLOUDFLARE_ACCOUNT_ID (npx wrangler whoami shows it)}"
: "${CLOUDFLARE_API_TOKEN:?set CLOUDFLARE_API_TOKEN (a token with Account Analytics Read)}"
command -v jq >/dev/null || { echo "needs jq (https://jqlang.org)" >&2; exit 2; }
[[ $days =~ ^[0-9]+$ ]] || { echo "days must be a number" >&2; exit 2; }
since="timestamp > NOW() - INTERVAL '$days' DAY"
case $report in
  daily) sql="SELECT toStartOfDay(timestamp) AS day,
      SUM(if(blob1 = 'game', _sample_interval, 0)) AS games,
      SUM(if(blob1 = 'join', _sample_interval, 0)) AS players,
      SUM(if(blob1 = 'reset', _sample_interval, 0)) AS resets,
      SUM(if(blob1 = 'end', _sample_interval, 0)) AS ended
    FROM biorhythm_usage WHERE $since GROUP BY day ORDER BY day" ;;
  games) sql="SELECT double1 + double3 AS players, double1 AS phones, double2 AS tables, blob3 AS mode,
      SUM(_sample_interval) AS games, round(avg(double4)) AS avg_minutes
    FROM biorhythm_usage WHERE blob1 = 'end' AND $since
    GROUP BY players, phones, tables, mode ORDER BY games DESC" ;;
  tables) sql="SELECT blob2 AS joined_as, SUM(_sample_interval) AS n
    FROM biorhythm_usage WHERE blob1 = 'join' AND $since GROUP BY joined_as ORDER BY n DESC" ;;
  *) echo "unknown report: $report (daily, games or tables)" >&2; exit 2 ;;
esac
# FORMAT JSON (the API takes no Pretty* format): a tab-separated table, a header line first.
# A bad query is answered in plain text, not JSON: that is shown as it came
body=$(curl -sS "https://api.cloudflare.com/client/v4/accounts/$CLOUDFLARE_ACCOUNT_ID/analytics_engine/sql" \
  -H "Authorization: Bearer $CLOUDFLARE_API_TOKEN" --data-binary "$sql FORMAT JSON")
if ! jq -e 'type == "object" and has("data")' <<<"$body" >/dev/null 2>&1; then
  printf '%s\n' "$body" >&2; exit 1
fi
jq -r '(.meta | map(.name)) as $c | ($c | @tsv), (.data[] | [.[$c[]]] | @tsv)' <<<"$body"
