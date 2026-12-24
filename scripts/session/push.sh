#!/usr/bin/env bash
# push.sh <local branch> <remote branch>: pushes a clean checkout, never forced, only when every
# check, every commit's title, the types of the whole workspace and the secret scan pass. GITLEAKS
# names the scanner; without one nothing is pushed.
set -euo pipefail

local_branch="$1"
remote_branch="$2"
BASE="${BASE:-origin/main}"
[ "$remote_branch" != main ] || { echo "STOP: never main"; exit 1; }
[ -z "$(git status --porcelain)" ] || { echo "STOP: the checkout has uncommitted changes"; exit 1; }
[ "$(git rev-parse HEAD)" = "$(git rev-parse "$local_branch")" ] || { echo "STOP: $local_branch is not checked out"; exit 1; }
"$(dirname "$0")/checks.sh" ${CHECK_ARGS:-}
npx commitlint --from "$BASE" --to HEAD
npx turbo run typecheck
"${GITLEAKS:-gitleaks}" git --redact --no-banner --log-opts="$BASE..HEAD" .
git push --quiet origin "$local_branch:refs/heads/$remote_branch"
echo "pushed $(git rev-parse HEAD)"
