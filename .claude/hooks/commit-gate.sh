#!/usr/bin/env bash
# PreToolUse hook (Bash): before `git commit` or `gh pr create`, run the
# project's heavier checks listed in .claude/hooks/gate-commands.txt (one shell
# command per line). Silent on success; on failure exit 2 blocks the command and
# shows Claude the trimmed output.
set -u

input=$(cat)
cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty')
printf '%s' "$cmd" | grep -Eq '(^|[;&|(])[[:space:]]*(git[[:space:]]+(-C[[:space:]]+[^[:space:]]+[[:space:]]+)?commit([[:space:]]|$)|gh[[:space:]]+pr[[:space:]]+create([[:space:]]|$))' || exit 0

# The repo is the git checkout the command runs in, not the session's start
# folder: a cloud session starts one level above the clone, and a gate that
# looked there found no gate file and let every commit through.
cwd=$(printf '%s' "$input" | jq -r '.cwd // empty')
root=$(git -C "${cwd:-$PWD}" rev-parse --show-toplevel 2>/dev/null) ||
  root=$(git -C "${CLAUDE_PROJECT_DIR:-$PWD}" rev-parse --show-toplevel 2>/dev/null) ||
  root="${CLAUDE_PROJECT_DIR:-$PWD}"
gate="$root/.claude/hooks/gate-commands.txt"
[ -f "$gate" ] || exit 0
cd "$root" || exit 0
export PATH="$root/node_modules/.bin:$PATH"

while IFS= read -r line; do
  [ -z "$line" ] && continue
  case "$line" in \#*) continue ;; esac
  if ! out=$(bash -c "$line" 2>&1); then
    printf 'Commit gate failed on `%s`. Fix this, then retry:\n%s\n' "$line" "$(printf '%s\n' "$out" | tail -n 60)" >&2
    exit 2
  fi
done < "$gate"
exit 0
