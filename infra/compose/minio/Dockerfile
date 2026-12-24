# syntax=docker/dockerfile:1.7
# MinIO for local Compose (IPB-01-33; PL6 plan §4). MinIO publishes no pinnable image any more, so
# this builds its last community release from source, as CI does (scripts/ci/minio-server.sh,
# PL2-D-61, OWNER-QUESTIONS #4): the tag is cloned and its commit checked against the pin. Never a
# third-party mirror. Local development only; nothing here is deployed.
FROM golang:1.24.13-bookworm@sha256:1a6d4452c65dea36aac2e2d606b01b4a029ec90cc1ae53890540ce6173ea77ac AS build
ARG TAG=RELEASE.2025-09-07T16-13-09Z
ARG COMMIT=07c3a429bfed433e49018cb0f78a52145d4bedeb
WORKDIR /src
# Behind a TLS-inspecting proxy git and Go trust its CA beside the image's own (the `ca` build secret,
# which scripts/dev-up.mjs passes when CA_FILE is set; PR-LD-01). Without it nothing changes.
RUN --mount=type=secret,id=ca,required=false \
    if [ -s /run/secrets/ca ]; then \
        { cat /etc/ssl/certs/ca-certificates.crt; echo; cat /run/secrets/ca; } > /tmp/ca.crt \
        && export GIT_SSL_CAINFO=/tmp/ca.crt; \
    fi \
    && git -c advice.detachedHead=false clone --depth 1 --branch "$TAG" https://github.com/minio/minio.git . \
    && test "$(git rev-parse HEAD)" = "$COMMIT"
# The module proxy can break a download off half way, and `go` does not try it again (ci run 2225).
# `go list -deps` fetches exactly what the build needs and keeps what it has, so only the missing
# modules are asked for again; go.sum still checks each one. The build itself runs once.
RUN if [ -s /tmp/ca.crt ]; then export SSL_CERT_FILE=/tmp/ca.crt; fi; \
    for i in 1 2 3 4 5; do \
        CGO_ENABLED=0 go list -deps . > /dev/null && break; \
        test "$i" != 5 || exit 1; \
        echo "Go modules: attempt $i failed; trying again"; sleep $((i * 5)); \
    done \
    && CGO_ENABLED=0 GOFLAGS=-trimpath go build -o /out/minio .

# The pinned Node base doubles as the runtime (bookworm-slim, no new base image) and gives the
# health check a client.
FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530
COPY --from=build /out/minio /usr/local/bin/minio
# `skip` only on a network that refuses deb.debian.org (PR-LD-01): this image serves local
# development alone. No other Dockerfile has this argument.
ARG DEBIAN_FIXES=apply
# The data directory belongs to the runtime user, so a fresh named volume inherits that owner.
# Debian 12's fixed packages, pinned exactly (infra/docker/debian-fixes.sh, R1-D-319; the `docker`
# build context is infra/docker, set in compose.yaml).
RUN --mount=type=bind,from=docker,source=debian-fixes.sh,target=/tmp/debian-fixes.sh \
    --mount=type=secret,id=ca,required=false \
    if [ "$DEBIAN_FIXES" = skip ]; then echo "minio (local only): Debian's fixed packages are NOT installed"; \
    else sh /tmp/debian-fixes.sh; fi \
    && mkdir /data && chown 10001:10001 /data
USER 10001
EXPOSE 9000
HEALTHCHECK --interval=10s --timeout=3s --start-period=10s --retries=6 \
    CMD ["node", "-e", "fetch('http://127.0.0.1:9000/minio/health/live').then((r) => process.exit(r.ok ? 0 : 1), () => process.exit(1))"]
# Certificates directory under /tmp (the root filesystem is read-only in Compose).
ENTRYPOINT ["minio", "server", "/data", "--address", ":9000", "--certs-dir", "/tmp/minio-certs"]
