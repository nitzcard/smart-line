#!/usr/bin/env bash
# PostToolUse hook (Edit|Write|MultiEdit): run `vp check --fix` (format + lint
# [+ type check when configured]) on the edited file, then only the tests related
# to it. Silent on success (zero tokens); on failure prints a trimmed report to
# stderr and exits 2 so Claude sees and fixes it. Heavy checks live in commit-gate.sh.
set -u

f=$(jq -r '.tool_input.file_path // empty')
[ -n "$f" ] || exit 0

root=$(git -C "$(dirname "$f")" rev-parse --show-toplevel 2>/dev/null) || root="${CLAUDE_PROJECT_DIR:-$PWD}"
case "$f" in "$root"/*) rel="${f#"$root"/}" ;; *) exit 0 ;; esac
case "$rel" in
  node_modules/*|dist/*|coverage/*|test-results/*) exit 0 ;;
  *.ts|*.tsx|*.js|*.jsx|*.mjs) ;;
  *) exit 0 ;;
esac
[ -f "$f" ] || exit 0

cd "$root" || exit 0
vp=./node_modules/.bin/vp
[ -x "$vp" ] || exit 0

report=""

# Format + lint this file; mirror the project's own lint script flags.
flags=(--fix --no-error-on-unmatched-pattern)
jq -e '.scripts.lint | strings | contains("--deny-warnings")' package.json >/dev/null 2>&1 \
  && flags+=(--deny-warnings)
if ! out=$("$vp" check "${flags[@]}" "$rel" 2>&1); then
  report+="CHECK (format/lint) failed for $rel:"$'\n'"$(printf '%s\n' "$out" | tail -n 40)"$'\n'
fi

# Related tests only, and only if the project has a test script (not e2e specs).
if jq -e '.scripts.test' package.json >/dev/null 2>&1; then
  case "$rel" in
    e2e/*) ;;
    *)
      if ! out=$("$vp" test related --run --passWithNoTests --reporter=agent "$rel" 2>&1); then
        report+="RELATED TESTS failed for $rel:"$'\n'"$(printf '%s\n' "$out" | tail -n 60)"$'\n'
      fi
      ;;
  esac
fi

if [ -n "$report" ]; then
  printf '%s' "$report" >&2
  exit 2
fi
exit 0
