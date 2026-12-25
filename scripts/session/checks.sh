#!/usr/bin/env bash
# checks.sh: every check a commit or a push needs, in the checkout it is started in. The first one
# that fails ends the script with its own output and a non-zero status; nothing hides an exit code
# (owner, 24 Dec 2026). Usage: checks.sh [--unchanged-label]
set -euo pipefail

BASE="${BASE:-origin/main}"
here="$(git rev-parse --show-toplevel)"
cd "$here"
log="$(mktemp)"
trap 'rm -f "$log"' EXIT

# step <name> <command…>: silent when it passes, its output when it does not.
step() {
  local name="$1" status=0
  shift
  "$@" >"$log" 2>&1 || status=$?
  if [ "$status" -ne 0 ]; then
    cat "$log"
    echo "STOP: $name (exit $status)"
    exit "$status"
  fi
}

changed="$(mktemp)"
trap 'rm -f "$log" "$changed"' EXIT
{
  git diff --name-only --diff-filter=ACMR "$BASE"
  git ls-files --others --exclude-standard
} | sort -u >"$changed"

mapfile -t pretty < <(sed '/\.sql$/d' "$changed")
# The stored archives in packages/export/golden/ are output, compared byte for byte by their own test;
# CI does not lint them either (each package lints its `src`).
mapfile -t code < <(sed -n '/^packages\/export\/golden\//d; /\.\(ts\|tsx\|mjs\)$/p' "$changed")
[ "${#pretty[@]}" -eq 0 ] || step "format" npx prettier --ignore-unknown --check "${pretty[@]}"
[ "${#code[@]}" -eq 0 ] || step "eslint" npx eslint --no-warn-ignored "${code[@]}"
step "ipb-check" node scripts/ipb-check.mjs
step "migration lint" pnpm --silent migration:lint
step "export map" node packages/export/dist/cli.js map-gate --base "$BASE" "$@"
echo "checks passed"
