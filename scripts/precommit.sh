#!/bin/bash
# Runs the BioRhythm checks (syntax + Playwright suite) and prints only what failed.
# Used by the Claude Code pre-commit hook and by .githooks/pre-commit.
cd "$(dirname "$0")/.." || exit 1
out=$(npm test --silent 2>&1)
status=$?
if [ $status -ne 0 ]; then
  echo "BioRhythm tests failed, commit blocked:" >&2
  echo "$out" | grep -E "✘|Syntax error|Error:|failed" | head -30 >&2
  exit 2
fi
exit 0
