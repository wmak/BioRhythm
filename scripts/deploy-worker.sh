#!/bin/bash
# Deploys the sync server (server/) exactly as it is in a given commit, not as it is in the
# working tree, so uncommitted edits never go live. Used by .githooks/pre-push.
#   scripts/deploy-worker.sh <commit> [extra wrangler args, e.g. --dry-run]
# Needs a Wrangler login on this machine (npx wrangler login).
set -euo pipefail
WRANGLER_VERSION=4.172.1
commit=${1:?usage: scripts/deploy-worker.sh <commit> [wrangler args]}
shift
root=$(git rev-parse --show-toplevel)
tmp=$(mktemp -d "${TMPDIR:-/tmp}/biorhythm-deploy.XXXXXX")
trap 'rm -rf "$tmp"' EXIT
git -C "$root" archive "$commit" server | tar -x -C "$tmp"
cd "$tmp/server"
npx --yes "wrangler@$WRANGLER_VERSION" deploy "$@" </dev/null
