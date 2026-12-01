# Base images (IPB-01-01, §01.4.1.1)

Every `apps/*/Dockerfile` stage uses the pinned Node image **by tag and digest**. Renovate updates tag and digest together (`pinDigests: true`); `scripts/ipb-check.mjs` fails any `FROM node` line that does not match.

| Image  | Tag                     | Manifest-list digest (use in `FROM`)                                      | Pinned on  | Notes                                                                                                                                                                                                                                                                                  |
| ------ | ----------------------- | ------------------------------------------------------------------------- | ---------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `node` | `24.22.3-bookworm-slim` | `sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530` | 2026-12-01 | Multi-arch index (linux/amd64 `sha256:e0e989b967dacc279681ed81774b2ce9eeebbb0efb8e0c427573235bebf1eda1`, linux/arm64 `sha256:221646a62126710eec41d5acdb3e220ce1f16fa0a5ae223ebe339853a78b4824`), pushed 24 Nov 2026 11:40 UTC, pinned after 1 Dec 11:40 UTC (PL2-D-32; ADR-0017, R1-D-370). Source: Docker Hub registry and tag API at pin time. |

```dockerfile
FROM node:24.22.3-bookworm-slim@sha256:873f586f3794f52281bd039bf02c048a0be08fde619338f9941bad1eb6b34530 AS base
```

**Fixed packages on top of the base (R1-D-319):** until a base digest carries them, every runtime stage installs Debian 12's fixed `libzstd1`, pam, apt and `zlib1g` packages, pinned exactly, with `debian-fixes.sh` (guide §7fj, §7gh; R1-D-354). Move to the first base digest that carries them (7 days old, PL2-D-32) and remove the script then.

Rules (IPB-01-31): multi-stage, non-root UID 10001, read-only root filesystem, `HEALTHCHECK`; `hadolint`, `trivy config` and `trivy image` gate in the `containers` CI job (PL6, `README.md`).

## The Keycloak customer image (R1-D-19)

`infra/keycloak/customer-otp/Dockerfile` builds Keycloak with the customer one-time-code extension. Both stages are pinned by tag and digest, published at least 7 days before they were pinned (PL2-D-32).

The image also carries the bundled breached-password list `ipb-common-passwords.txt` at `/opt/keycloak/data/password-blacklists/` with its licence notice (PR-LDC-04, R1-D-83): the 10,000 most common passwords of 12 or more characters, lower-cased, derived from SecLists' `xato-net-10-million-passwords-1000000.txt` (MIT). Source, checksums and the derivation are in `infra/keycloak/customer-otp/password-blacklists/README.md`; `infra/docker/keycloak-password-blacklist.test.mjs` (`pnpm images:test`) checks them. No base image changes, and nothing is downloaded at build or run time.

| Image               | Tag                   | Digest                                                                    | Pinned on  | Notes                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------- | --------------------- | ------------------------------------------------------------------------- | ---------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `keycloak/keycloak` | `26.8.2-0`            | `sha256:3879c623248408de29a5303178b5816c77e8dfef3890c361f8c0bbeaa979ba3b` | 2026-11-12 | The runtime, and the jars the extension compiles against; the same digest as the IDENTITY test image. Keycloak 26.8.2 as first pushed on 5 Nov 2026 (since re-tagged `26.8.2-0`; the moving `26.8.2` tag now names a later rebuild), pinned once 7 days old; Trivy finds exactly the 26.8.1-2 set, so the base findings stay waived as listed in `trivyignore.yaml` (#124, R1-D-109, R1-D-134) |
| `eclipse-temurin`   | `21.0.13_9-jdk-noble` | `sha256:bc12ebd88ffa6dda0092940e179365b05aef8d813b867f9df5a1f168c9a44feb` | 2026-11-30 | Compile stage only (`javac --release 21`); nothing of it reaches the runtime image. Pushed 20 Nov 2026 (Renovate #491; R1-D-357)                                                                                                                                                                                                                                                               |
