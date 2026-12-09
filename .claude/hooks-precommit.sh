#!/bin/bash
# Claude Code PreToolUse hook (Bash): before any `git commit`, run the test suite and block
# the commit (exit 2, reasons on stderr) if anything fails. Quiet when the command isn't a commit.
input=$(cat)
cmd=$(printf '%s' "$input" | python3 -c 'import sys, json; print(json.load(sys.stdin).get("tool_input", {}).get("command", ""))' 2>/dev/null)
case "$cmd" in
  *"git commit"*) exec "$CLAUDE_PROJECT_DIR/scripts/precommit.sh" ;;
  *) exit 0 ;;
esac
