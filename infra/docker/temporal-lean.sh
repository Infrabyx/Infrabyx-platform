#!/bin/sh
# temporal-lean.sh <app folder>: takes out of @temporalio/core-bridge what an image never runs (R1-D-731).
# The npm package carries its Rust sources and the built program for five platforms. The image needs the
# built program for Linux. `Cargo.lock` stays: it lists what that program was built from, and the scanner
# reads it. The lock file of `sdk-core` goes with its sources: it lists more than the program holds, such
# as a driver for S3 that is not built in.
set -eu
[ -d "${1:?an app folder}/node_modules" ] || { echo "no node_modules in $1" >&2; exit 1; }
find "$1/node_modules" -type d -path '*/@temporalio/core-bridge' | while read -r d; do
  [ -f "$d/Cargo.lock" ] || { echo "$d has no Cargo.lock: look at it again" >&2; exit 1; }
  rm -rf "$d/sdk-core" "$d/src" "$d/bridge-macros" "$d/ts"
  find "$d/releases" -mindepth 1 -maxdepth 1 -type d ! -name '*-unknown-linux-gnu' -exec rm -rf {} +
  ls "$d"/releases/*-unknown-linux-gnu/index.node >/dev/null
done
