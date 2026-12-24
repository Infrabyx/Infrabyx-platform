#!/usr/bin/env bash
# Installs WebKit and the Ubuntu packages it needs, for the Safari leg of the browser tests
# (PR-FBX-994). A runner's own Ubuntu mirror can be very slow (35 kB/s on 24 Dec 2026, for 221 MB).
# So the packages are downloaded first, within a time limit; when it ends, the download goes on from
# Ubuntu's main server with what is already there. The packages are signed, whichever server sends
# them. Only the download has a limit: an installation that is cut off leaves a broken system.
set -euo pipefail

LIMIT="${WEBKIT_DOWNLOAD_SECONDS:-150}"
MIRRORS="${APT_MIRRORS:-/etc/apt/apt-mirrors.txt}"
CLI="${PLAYWRIGHT_CLI:-packages/ui/node_modules/playwright-core/cli.js}"
NODE="$(command -v node)"
conf="$(mktemp)"
trap 'rm -f "$conf"' EXIT
cat > "$conf" <<'APT'
APT::Get::Download-Only "true";
Acquire::Retries "3";
Acquire::http::Timeout "20";
APT

download() { sudo env "APT_CONFIG=$conf" timeout --kill-after=10 "$LIMIT" "$NODE" "$CLI" install-deps webkit; }

if ! download; then
  echo "::warning::the runner's Ubuntu mirror is slow or refuses; changing to archive.ubuntu.com"
  echo "http://archive.ubuntu.com/ubuntu/" | sudo tee "$MIRRORS" > /dev/null
  download
fi
sudo "$NODE" "$CLI" install-deps webkit
timeout 240 "$NODE" "$CLI" install webkit || timeout 240 "$NODE" "$CLI" install webkit
