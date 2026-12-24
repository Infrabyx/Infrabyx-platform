#!/usr/bin/env bash
# kubeconform over every CI values render of the chart (IPB-01-32; PL6 plan §5.4), against the
# Kubernetes and CRD JSON schemas pinned to commits, so a test never reads a moving branch.
set -euo pipefail
CHART="$(cd "$(dirname "$0")/.." && pwd)"
HELM="${IPB_HELM:-helm}"
KUBECONFORM="${IPB_KUBECONFORM:-kubeconform}"
K8S_VERSION="1.33.0"
K8S_SCHEMAS="89a35a5e9a1412a692a2603d79c3786f602238a4" # yannh/kubernetes-json-schema
CRD_SCHEMAS="3eb90d47aba8d61919d4419dd38301536e32a94b" # datreeio/CRDs-catalog
TRIES=4
PAUSE="${IPB_KUBECONFORM_PAUSE:-5}" # seconds before the second try, more before each later one
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
mkdir "$TMP/schemas"

# Checks one rendered file. Only a schema that could not be downloaded is tried again (what arrived is
# kept in the cache); anything else kubeconform reports ends the run at once.
check() {
  local try
  for ((try = 1; ; try++)); do
    if "$KUBECONFORM" -strict -summary -kubernetes-version "$K8S_VERSION" -cache "$TMP/schemas" \
      -schema-location "https://raw.githubusercontent.com/yannh/kubernetes-json-schema/$K8S_SCHEMAS/{{.NormalizedKubernetesVersion}}-standalone{{.StrictSuffix}}/{{.ResourceKind}}{{.KindSuffix}}.json" \
      -schema-location "https://raw.githubusercontent.com/datreeio/CRDs-catalog/$CRD_SCHEMAS/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json" \
      "$1" >"$TMP/out" 2>&1; then
      cat "$TMP/out"
      return 0
    fi
    cat "$TMP/out"
    if ! grep -q "failed downloading schema" "$TMP/out" || ((try == TRIES)); then return 1; fi
    echo "a schema could not be downloaded; try $((try + 1)) of $TRIES"
    sleep $((PAUSE * try))
  done
}

for values in "$CHART"/ci/*.yaml; do
  echo "== $(basename "$values")"
  "$HELM" template r "$CHART" -f "$values" >"$TMP/rendered.yaml"
  check "$TMP/rendered.yaml"
done
