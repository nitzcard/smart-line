#!/usr/bin/env bash
# PreToolUse hook (Edit|Write|MultiEdit): block edits to generated/protected
# paths, keep credentials out of the diff, and (when .claude/fix-mode exists)
# stop test files being edited during a bug-fix task. exit 2 = blocked; the
# message goes to Claude.
set -u

input=$(cat)
f=$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty')
[ -n "$f" ] || exit 0

root=$(git -C "$(dirname "$f")" rev-parse --show-toplevel 2>/dev/null) || root="${CLAUDE_PROJECT_DIR:-$PWD}"
case "$f" in "$root"/*) rel="${f#"$root"/}" ;; *) exit 0 ;; esac

block() { printf 'Blocked: %s\n' "$1" >&2; exit 2; }

# 1. Generated / protected paths (project-specific globs: .claude/hooks/protected-paths.txt)
case "$rel" in
  node_modules/*|dist/*|dist-ssr/*|coverage/*|test-results/*|playwright-report/*|.vitest/*|.vite-hooks/_/*)
    block "$rel is generated output; change the source and rebuild instead." ;;
  package-lock.json)
    block "package-lock.json is generated; use npm install / npm uninstall instead." ;;
  .env.example) ;;
  .env|.env.*|*/.env|*/.env.*)
    block "$rel holds credentials; ask the user to edit it themselves." ;;
esac
list="$root/.claude/hooks/protected-paths.txt"
if [ -f "$list" ]; then
  while IFS= read -r glob; do
    [ -z "$glob" ] && continue
    case "$glob" in \#*) continue ;; esac
    # shellcheck disable=SC2254
    case "$rel" in $glob) block "$rel is protected (see .claude/hooks/protected-paths.txt)." ;; esac
  done < "$list"
fi

# 2. Fix mode: `touch .claude/fix-mode` to forbid editing tests while fixing a bug
if [ -f "$root/.claude/fix-mode" ]; then
  case "$rel" in
    *.test.*|*.spec.*|e2e/*|*/__tests__/*)
      block "fix-mode is on (.claude/fix-mode): fix the code, not the test. Ask the user to rm the file if the test itself is wrong." ;;
  esac
fi

# 3. Credentials in the content being written
content=$(printf '%s' "$input" | jq -r '[.tool_input.content, .tool_input.new_string, (.tool_input.edits[]?.new_string)] | map(select(. != null)) | join("\n")')
if printf '%s' "$content" | grep -Eiq 'sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9]{32,}|AKIA[0-9A-Z]{16}|gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xox[abp]-[A-Za-z0-9-]{10,}|-----BEGIN [A-Z ]*PRIVATE KEY-----|(api[_-]?key|secret|token|passw(or)?d)[A-Za-z_]*["'"'"']?[[:space:]]*[:=][[:space:]]*["'"'"'][A-Za-z0-9/+_.=-]{24,}["'"'"']'; then
  block "the content looks like it contains a credential. Read it from process.env / .env instead of hard-coding it."
fi
exit 0
