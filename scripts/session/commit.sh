#!/usr/bin/env bash
# commit.sh "<title>" <trailer file>: commits everything, only when every check passes.
set -euo pipefail

title="$1"
trailer="$2"
[ "${#title}" -le 90 ] || { echo "STOP: the title has ${#title} characters, at most 90"; exit 1; }
[ -s "$trailer" ] || { echo "STOP: no trailer"; exit 1; }
"$(dirname "$0")/checks.sh" ${CHECK_ARGS:-}
git add -A
message="$(mktemp)"
trap 'rm -f "$message"' EXIT
{ echo "$title"; cat "$trailer"; } >"$message"
npx commitlint --edit "$message"
git commit --quiet --file="$message"
git log --oneline -1
