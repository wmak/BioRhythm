#!/bin/bash
# Stamps the release Sentry reports (release.js) at each commit: the commit's UTC time, so an
# error can be traced to the commit that shipped it (git log release.js). There's no build step,
# so the site can't know its commit hash; this is the next best thing. Run by .githooks/pre-commit
# after the tests pass, and staged with the commit.
root=$(git rev-parse --show-toplevel) || exit 1
release="biorhythm@$(date -u +%Y-%m-%d.%H%M%S)"
printf '%s\n' \
  '// Written by scripts/stamp-release.sh at each commit (do not edit): the release Sentry reports' \
  "self.RELEASE = '$release'" > "$root/release.js"
git -C "$root" add release.js
