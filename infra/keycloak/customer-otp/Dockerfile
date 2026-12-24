# syntax=docker/dockerfile:1.7
# Keycloak with the Infrabyx customer one-time-code step (`ipb-customer-otp`; OWNER-QUESTIONS #84,
# R1-D-19). The extension is compiled against the jars of the very Keycloak image it ships in, so
# nothing is downloaded at build time and the SPI version cannot drift. Build from this folder:
#   docker build -t infrabyx/keycloak-customer:26.8.2-5 infra/keycloak/customer-otp
# The image runs as Keycloak's own non-root user. Products set their database and hostname options
# at `start` as for the stock image (`--db=postgres` is built in).

FROM keycloak/keycloak:26.8.2-5@sha256:8671e6d0c04be1cbad611282a4f01180c548af08a2b028686b00245e90c24406 AS keycloak

FROM eclipse-temurin:21.0.13_9-jdk-noble@sha256:bc12ebd88ffa6dda0092940e179365b05aef8d813b867f9df5a1f168c9a44feb AS compile
WORKDIR /build
COPY --from=keycloak /opt/keycloak/lib/lib/main/ /keycloak-lib/
COPY src/ src/
RUN mkdir classes \
    && find src -name '*.java' > sources.txt \
    && javac --release 21 -Xlint:all -Werror -cp "/keycloak-lib/*" -d classes @sources.txt \
    && cp -r src/META-INF classes/ \
    && jar --create --file ipb-customer-otp.jar --date 2026-10-29T00:00:00Z -C classes .
# The `infrabyx` theme for Keycloak's own pages (PR-EQ-031): theme/ is the platform's, brand/ is the
# product's (colours, logo, favicon, fonts, and texts in its approved languages).
COPY theme/ theme/
COPY brand/ brand/
RUN test -s brand/brand.css && test -s brand/logo.svg && test -s brand/favicon.svg \
    && sed -E 's/--kc-error-text[[:space:]]*:[[:space:]]*var\(--color-(text|danger)\)[[:space:]]*([;}]|$)//g' \
         brand/brand.css > other-error-text.css \
    && if grep -Eq -- '--kc-error-text[[:space:]]*:' other-error-text.css; then \
         echo "brand.css: --kc-error-text is var(--color-text) or var(--color-danger)" >&2; exit 1; fi \
    && for t in login account; do \
         mkdir -p "themes/infrabyx/$t/resources/ipb/brand" "themes/infrabyx/$t/messages" \
         && cp "theme/$t/theme.properties" "themes/infrabyx/$t/" \
         && cp theme/shared/infrabyx.css theme/shared/*.js "themes/infrabyx/$t/resources/ipb/" \
         && cp -r brand/. "themes/infrabyx/$t/resources/ipb/brand/" \
         && rm -rf "themes/infrabyx/$t/resources/ipb/brand/messages" \
         && if [ -d "brand/messages/$t" ]; then cp "brand/messages/$t"/*.properties "themes/infrabyx/$t/messages/"; fi \
         || exit 1; \
       done \
    && chmod -R a=rX themes

FROM keycloak
COPY --from=compile --chown=1000:0 /build/ipb-customer-otp.jar /opt/keycloak/providers/ipb-customer-otp.jar
COPY --from=compile --chown=1000:0 /build/themes/infrabyx /opt/keycloak/themes/infrabyx
# The bundled breached-password list for the `passwordBlacklist` policy (PR-LDC-04, R1-D-83): a
# realm applied with `passwordBlacklist: KEYCLOAK_PASSWORD_BLACKLIST` refuses its passwords. Read
# from the image only; Keycloak calls no third party. Source and licence: password-blacklists/.
# The files are made read-only by `chmod`, not `COPY --chmod`: from Docker 29 BuildKit gives the
# folder COPY creates the same mode, and a 0444 folder cannot be entered, so Keycloak could not
# read the list (R1-D-164).
COPY --chown=1000:0 password-blacklists/ipb-common-passwords.txt /opt/keycloak/data/password-blacklists/ipb-common-passwords.txt
COPY --chown=1000:0 password-blacklists/LICENSE.SecLists /opt/keycloak/data/password-blacklists/LICENSE.SecLists
# CVE-2026-114938 ("Java4Shell"; owner answer #143, OWNER-WAIVER-CRIT-01, R1-D-192): the HotSpot
# Base64 intrinsic is off on every start and every host, whatever the CPU. The ENV covers a
# deployment that calls kc.sh itself; the entrypoint (ipb-kc.sh) appends the flag last whatever the
# deployment sets, and refuses a JVM variable that names it. The build fails unless this image's JVM
# resolves the flag to false from the command line. Remove with the waiver, once a fixed Keycloak
# image is pinned.
COPY --chown=1000:0 ipb-kc.sh /opt/keycloak/bin/ipb-kc.sh
ENV JAVA_OPTS_APPEND="-XX:-UseBASE64Intrinsics"
RUN chmod 0444 /opt/keycloak/data/password-blacklists/ipb-common-passwords.txt \
      /opt/keycloak/data/password-blacklists/LICENSE.SecLists \
    && chmod 0555 /opt/keycloak/bin/ipb-kc.sh \
    && /opt/keycloak/bin/ipb-kc.sh --ipb-verify-jvm \
    && /opt/keycloak/bin/kc.sh build --db=postgres --health-enabled=true
USER 1000
ENTRYPOINT ["/opt/keycloak/bin/ipb-kc.sh"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
  CMD ["/bin/bash", "-c", "exec 3<>/dev/tcp/127.0.0.1/9000 && printf 'GET /health/ready HTTP/1.0\\r\\n\\r\\n' >&3 && grep -q '\"UP\"' <&3"]
