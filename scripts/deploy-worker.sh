#!/bin/bash
# Deploys the sync server (server/) exactly as it is in a given commit, not as it is in the
# working tree, so uncommitted edits never go live. Used by .githooks/pre-push.
#   scripts/deploy-worker.sh <commit> [extra wrangler args, e.g. --dry-run]
# Needs a Wrangler login on this machine (npx wrangler login).
set -euo pipefail
WRANGLER_VERSION=4.172.1
commit=${1:?usage: scripts/deploy-worker.sh <commit> [wrangler args]}
shift
commit=$(git rev-parse --verify "$commit^{commit}")   # the same one to the end, even if HEAD moves on
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/biorhythm-deploy.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive "$commit" server | tar -x -C "$tmp"
cd "$tmp/server"
npx --yes "wrangler@$WRANGLER_VERSION" deploy "$@" </dev/null
# If a push skipped its deploy, its commit is in a note for the next push (.githooks/pre-push). Once
# a commit with the same change is live, the note can go. Not after extra arguments: with those this
# may not have put the sync server live (--dry-run, --env), and a deploy too many does no harm.
[ $# -eq 0 ] || exit 0
cd "$root"
note=$(git rev-parse --git-common-dir)/worker-deploy-skipped
if [ -e "$note" ]; then
  skipped=$(cat "$note")
  if git merge-base --is-ancestor "$skipped" "$commit" 2>/dev/null ||
    git diff --quiet "$skipped" "$commit" -- server/ 2>/dev/null; then rm -f "$note"; fi
fi
