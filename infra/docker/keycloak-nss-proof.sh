#!/usr/bin/env bash
# CVE-2026-149235 (NSS in the Keycloak base; owner answer #328 (a), R1-D-532): the waiver in
# trivyignore.yaml holds only while this passes, and the `containers` job runs it before
# `trivy image`. It starts the Keycloak customer image as built (no Java setting changed), signs
# the bootstrap admin in once (password hashing, token signing), then reads the live JVM and fails if
#   - libsoftokn3, libfreebl3 or libj2pkcs11 (the SunPKCS11 native library) is mapped;
#   - a PKCS#11 provider is configured: a `security.provider.N=SunPKCS11 <config>` line in the
#     JDK's java.security, in the system crypto-policy file it reads, or in a file named by
#     -Djava.security.properties, or any such override on the JVM;
#   - FIPS mode is on (the kernel's flag, or a fips property on the JVM).
# It prints what it read, including libnss3, libnspr4 and libnssutil3, which Red Hat's OpenJDK maps
# through libsystemconf for its FIPS-mode query at start-up (threat model §3.276; allowed by #328).
# A throwaway container with a generated password; nothing is pushed or kept.
#   usage: keycloak-nss-proof.sh <image>
set -uo pipefail
image="${1:?usage: keycloak-nss-proof.sh <image>}"
port=18080
LIBS='libnss3|libsoftokn3|libfreebl3|libnspr4|libnssutil3|libsmime3|libssl3|libj2pkcs11|libsystemconf'
GATE='libsoftokn3|libfreebl3|libj2pkcs11'
fail() {
  echo "proof: FAILED: $1; the CVE-2026-149235 waiver's conditions (#328) do not hold"
  exit 1
}

pass="$(head -c 18 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c 20)"
id="$(docker run -d --cap-drop ALL --security-opt no-new-privileges -p "127.0.0.1:$port:8080" \
  -e KC_BOOTSTRAP_ADMIN_USERNAME=proof -e "KC_BOOTSTRAP_ADMIN_PASSWORD=$pass" "$image" start-dev)" ||
  fail "the image did not start"
trap 'docker rm -f "$id" >/dev/null 2>&1 || true' EXIT
# Text is captured first and given to grep as a here-string: with pipefail, `… | grep -q` fails
# when grep stops at its match while the writer still writes (keycloak-nss-proof.test.mjs).
started() { grep -q 'Listening on' <<<"$(docker logs "$id" 2>&1)"; }
up=""
for _ in $(seq 1 240); do
  started && up=1 && break
  sleep 1
done
[ -n "$up" ] || { docker logs --tail 40 "$id"; fail "Keycloak did not start"; }
token=""
for _ in $(seq 1 30); do
  token="$(curl -fsS -d grant_type=password -d client_id=admin-cli -d username=proof \
    --data-urlencode "password=$pass" \
    "http://127.0.0.1:$port/realms/master/protocol/openid-connect/token" 2>/dev/null |
    grep -o '"access_token":"[^"]*' | cut -c17-)"
  [ -n "$token" ] && break
  sleep 2
done
[ -n "$token" ] || fail "the admin sign-in failed"
echo "proof: signed in (access token of ${#token} characters)"
pid="$(docker exec "$id" jcmd -l | grep QuarkusEntryPoint | cut -d' ' -f1)"
[ -n "$pid" ] || fail "no Keycloak JVM found"

# 1. The libraries the live JVM has mapped. The image has no awk: the paths are cut out here.
echo "\$ docker exec <kc> grep -E '$LIBS' /proc/$pid/maps   (paths, de-duplicated)"
maps="$(docker exec "$id" cat "/proc/$pid/maps" | grep -E "$LIBS" | sed -E 's/.* //' | sort -u)"
if [ -n "$maps" ]; then echo "$maps"; else echo "(none of these libraries is mapped)"; fi
if grep -qE "$GATE" <<<"$maps"; then fail "$(echo "$maps" | grep -E "$GATE" | tr '\n' ' ')mapped"; fi

# 2. The security configuration the JVM reads: java.security, the crypto-policy file and overrides.
props="$(docker exec "$id" jcmd "$pid" VM.system_properties)"
jhome="$(echo "$props" | grep '^java.home=' | cut -d= -f2-)"
[ -n "$jhome" ] || fail "java.home not read"
files=("$jhome/conf/security/java.security")
if docker exec "$id" grep -q '^security.useSystemPropertiesFile=true' "$jhome/conf/security/java.security"; then
  files+=("/etc/crypto-policies/back-ends/java.config")
fi
extra="$(echo "$props" | grep '^java.security.properties=' | cut -d= -f2- | sed 's/^=//')"
[ -n "$extra" ] && files+=("$extra")
for f in "${files[@]}"; do
  echo "\$ docker exec <kc> grep -E '^(security\\.provider|fips\\.provider|security\\.useSystemPropertiesFile)' $f"
  conf="$(docker exec "$id" grep -E '^(security\.provider|fips\.provider|security\.useSystemPropertiesFile)' "$f" 2>/dev/null)"
  if [ -n "$conf" ]; then echo "$conf"; else echo "(no provider line)"; fi
  # A PKCS#11 provider with a configuration argument is a configured one (SunPKCS11 alone is inert).
  if echo "$conf" | grep -E '^security\.provider\.[0-9]+=' | grep -iE 'pkcs11[^ ]* +[^ ]'; then
    fail "a PKCS#11 provider is configured in $f"
  fi
done

# 3. FIPS mode, and any security override on the JVM.
echo "\$ docker exec <kc> jcmd $pid VM.system_properties | grep -iE 'java\\.security|fips|pkcs11|nss'"
over="$(echo "$props" | grep -iE 'java\.security|fips|pkcs11|nss')"
if [ -n "$over" ]; then echo "$over"; else echo "(none)"; fi
grep -qiE 'pkcs11|nss' <<<"$over" && fail "a PKCS#11 or NSS property is set on the JVM"
grep -qiE '^[^=]*fips[^=]*=true' <<<"$over" && fail "FIPS mode is on (JVM property)"
echo "\$ docker exec <kc> cat /proc/sys/crypto/fips_enabled"
fips="$(docker exec "$id" cat /proc/sys/crypto/fips_enabled 2>/dev/null || echo absent)"
echo "$fips"
[ "$fips" = "1" ] && fail "FIPS mode is on (kernel)"
echo "proof: OK: no libsoftokn3, libfreebl3 or PKCS#11 library mapped, no PKCS#11 provider configured, FIPS mode off"
