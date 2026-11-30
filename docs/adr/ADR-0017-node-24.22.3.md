# ADR-0017 — Move the Node.js runtime from 24.22.1 to 24.22.3 (security release)

- **Status:** Accepted — owner answer #239, 30 Nov 2026 (R1-D-365 (1)). Until the owner files IPB-D-01's new text (`docs/platform-requests.md` PR-055), this ADR and R1-D-365 govern the runtime pin.
- **Date:** 2026-11-30
- **Deciders:** owner (`@infrabyx/platform-owners`)
- **IPB sections:** IPB-D-01 and IPB-01-01 (Node.js 24.22.1 pinned; a change only through a dated ADR), IPB-02 patch SLA (high: 7 days), PL2-D-32 (7-day rule)
- **Trigger:** Renovate PR #493 (`node` 24.22.1 → 24.22.3 in `.nvmrc`; images to `24.22.2-bookworm-slim`, with 24.22.3 pending), labelled `runtime`, `security`. Not merged (owner, 30 Nov 2026; R1-D-359 (6)).

## Context

- **24.22.2** (28 Oct 2026): V8 backports and one stream fix; no CVE.
- **24.22.3** (11 Nov 2026, a security release; 19 days old on 30 Nov, past the 7-day rule): nine High, six Medium and three Low CVEs. The High ones: http2 (CVE-2026-123863, 123865, 123866, 123874: headers, abandoned streams, buffers and streams kept or released at the wrong time), `tls,http` nested parser execution from empty writes (CVE-2026-123864), TLS session resumption and SNI (CVE-2026-123872, three fixes) and a remotely reachable TLS server crash (CVE-2026-126051). Medium ones include `https` Agent TLS policy keys (CVE-2026-123877), the CA of SNI contexts (CVE-2026-123867), proxy credentials in error messages (CVE-2026-123871) and http2 memory accounting. Bundled updates: undici 7.30.2, llhttp 9.4.4, brotli 1.2.1, sqlite 3.54.1.
- **Exposure:** every api, worker and web serves HTTP/1.1 and calls vendors over `https` (`fetch`/undici, the `https` Agent), so the `tls,http` parser, https Agent, TLS-client and undici fixes reach the platform's code paths. No platform code starts an http2 or TLS server (`node:http2`, `https.createServer`: none outside tests on 30 Nov), but `@infrabyx/crypto`'s partner mTLS helper (`client-cert.ts`, PR-UDF-064) reads a Node `TLSSocket` when a product terminates partner mTLS in Node itself; such a product is exposed to the mTLS resumption and TLS-server fixes (CVE-2026-123872, CVE-2026-126051). zstd is not among the fixes: `refuseZstdBodies` and `refuseZstdFetch` stay (`packages/connectors/src/content-coding`).
- **Images:** `node:24.22.3-bookworm-slim` was pushed on 24 Nov 2026 11:40 UTC (index `sha256:873f586f…`); it passes the 7-day rule on 1 Dec 2026 11:40 UTC.
- **Why an ADR:** IPB-D-01 names 24.22.1 exactly; `.nvmrc`, `engines`, the Dockerfiles, CI's pin-check, `ipb:check` (`NODE_PIN`), the settings tree default and the BOM all carry it. The IPB text itself names 24.22.1, so the IPB needs the owner's revision too (a `docs/platform-requests.md` entry, written once this is accepted).

## Decision

Move to **Node.js 24.22.3** in one platform PR, then a release, then each product:

1. **Platform PR:** `.nvmrc`, root `engines.node`, `ipb:check`'s `NODE_PIN`, `packages/config/settings-tree.yaml`'s runtime default, and the Node base images (`infra/docker/{node,next}/Dockerfile`, the tally agent, Compose MinIO) to `24.22.3-bookworm-slim` by digest; `BASE_IMAGES.md` records it. The Renovate rule already allows 24.22.x.
2. **Every package's `engines.node`** (25 packages, today exactly `"24.22.1"`): products install with `engine-strict=true`, so a package that names only 24.22.1 is refused on 24.22.3 and the reverse. The release in step 1 sets `engines.node` to `"24.22.1 || 24.22.3"` for one transition release (a widening, so a minor), and a later release drops 24.22.1 once every product has moved. **Dropping 24.22.1 is a minor, not 2.0.0** (owner, 30 Nov 2026), and it happens only after all five products show 24.22.3 on `main` (STATUS records each).
3. **Products** move their own `.nvmrc`, `engines`, images and CI pin-check after that release, in the order they take releases (guide §7gm).
4. **Order and timing (owner, 30 Nov 2026):** the platform PR is the first version-bearing work after release run 455's attestations and checksums are recorded, ahead of the registers batch. Its base images move by digest only after `node:24.22.3-bookworm-slim` passes the 7-day rule (1 Dec 2026 11:40 UTC). The verification list below runs in full before it merges. Plan: `docs/phases/R1-node-24.22.3-plan.md`.
5. **CI's required check** is `verify (24.22.1)`; the matrix keeps that leg and adds 24.22.3 for the transition, and the owner makes `verify (24.22.3)` required before 24.22.1 is dropped (a repository setting).

## Verification to run before merging the platform PR

The IPB-01 §01.4.1.3 runtime matrix on 24.22.3: build, lint, typecheck, unit, integration on PostgreSQL 18, `consumer-smoke` with plain Node 24.22.3, the `compose`, `reference`, `containers` and `a11y` jobs, the full port-contract matrix, and a Trivy scan of the new base images.

## Consequences

- Closes the 24.22.3 CVEs within one release; the IPB-02 7-day SLA for High findings is already exceeded (the release is 19 days old), which is why the owner is asked now.
- One transition release carries two allowed runtimes in `engines`; products must not pin a package release older than it once they move.
- `docs/ipb/` is not edited: the owner revises IPB-D-01's text (request in `docs/platform-requests.md`).
- Rejecting it keeps 24.22.1 and its known High findings; Renovate keeps #493 open.
