# R1 plan — Node.js 24.22.3 (ADR-0017)

Owner answer #239, 30 Nov 2026 (R1-D-365 (1)). ADR: `docs/adr/ADR-0017-node-24.22.3.md`. Renovate #493 is carried here and closes itself once `main` holds the pins (R1-D-359 (7)).

## When

- After release run 455's failed job is re-run and its attestations, BOM signature and registry checksums are recorded in STATUS (owner, 30 Nov). It is the first version-bearing work after that, ahead of the registers batch: the IPB-02 High SLA (7 days) has already passed.
- The base images move by digest only after `node:24.22.3-bookworm-slim` passes the 7-day rule (PL2-D-32): **1 Dec 2026 11:40 UTC (17:10 IST)**. The PR may be opened earlier with every other change; the image commit lands after that time.

## One PR, then one release

1. **Pins:** `.nvmrc` (`24.22.3`); root `package.json` `engines.node` (`24.22.3`); `scripts/ipb-check.mjs` `NODE_PIN`; `packages/config/settings-tree.yaml`'s runtime default and the regenerated `registry.generated.ts`; `README.md`; `CLAUDE.md`'s locked stack ("Node.js 24.22.3 (ADR-0017)").
2. **Images by digest:** `infra/docker/{node,next,tally-agent}/Dockerfile` (both stages) and `infra/compose/minio/Dockerfile` to `node:24.22.3-bookworm-slim@sha256:…` (the index digest read from Docker Hub after 17:10 IST and checked against #493); `infra/docker/BASE_IMAGES.md`; the comments in `debian-fixes.sh` and `trivyignore.yaml`. Re-check whether 24.22.3's image already carries the Debian fixes `debian-fixes.sh` pins (an exact pin of a package the base already has at that version is a no-op; a lower one must not downgrade).
3. **Tests that name the version:** `scripts/dockerfile-pins.test.mjs`, `scripts/bom.test.mjs`, `scripts/scaffold-product.test.mjs`, `packages/export/src/pdf.test.ts`; the comment in `packages/connectors/src/content-coding/index.ts` (zstd is not among 24.22.3's fixes; `refuseZstdBodies` and `refuseZstdFetch` stay).
4. **Every published package's `engines.node`** (all 25) and the private apps' (`apps/*`): `"24.22.1 || 24.22.3"`. One Changeset per package, each a **minor** (a widening). This is the **transition release**.
5. **CI:** the `verify` matrix runs **both** `24.22.1` and `24.22.3` while the transition lasts. The required check in the ruleset is `verify (24.22.1)` (`infra/policy/github/rulesets.json`); renaming it is a repository setting, so the matrix keeps that leg and adds `verify (24.22.3)`. The file in `infra/policy/github/` gains the 24.22.3 context; applying it to the repository is the owner's (CLAUDE.md stop item 5). `consumer-smoke` installs with plain Node 24.22.3 (and keeps 24.22.1 while both are allowed).

## Verification before merging (ADR-0017, "Verification to run before accepting")

All on the PR's CI, each recorded in the PR body and in STATUS:

- [ ] build, lint, typecheck, unit on 24.22.3 (and 24.22.1)
- [ ] integration on PostgreSQL 18
- [ ] `consumer-smoke` with plain Node 24.22.3
- [ ] `compose`, `reference`, `containers`, `a11y`
- [ ] the full port-contract matrix (run by hand on the branch, as before a release)
- [ ] Trivy on the new base images: no CRITICAL; any new HIGH waived only under the standing rules and listed here
- [ ] `ipb:check`, the pin check, the registry, licence and migration lints
- [ ] the squash title within commitlint's 100 characters (R1-D-365 (5))

## Deviations from this plan (recorded in ADR-0017's PR)

- **Root `engines.node` is `"24.22.1 || 24.22.3"`, not `"24.22.3"`** (item 1): pnpm refuses to install a workspace whose root range excludes the running Node, so the required `verify (24.22.1)` leg could not install with the plan's value (R1-D-370 (2)). **Accepted by the owner on 1 Dec 2026** (R1-D-373 (2)). The root returns to `"24.22.3"` with the minor that drops 24.22.1.
- **`infra/policy/github/rulesets.json` unchanged** (item 5) until the owner makes `verify (24.22.3)` required; the nightly reconcile fails on any drift (R1-D-370 (4)). **Confirmed by the owner on 1 Dec 2026** (R1-D-373 (3)).
- **Images** (item 2): the index digest re-read at 17:35 IST on 1 Dec is the expected `sha256:873f586f…`. Renovate #493 proposed 24.22.2 (`sha256:01d566e8…`), not 24.22.3, so it is closed as carried rather than compared digest for digest.

## Later: dropping 24.22.1

A **minor**, not 2.0.0 (owner decision, 30 Nov 2026; R1-D-365 (1)). Only after all five products show 24.22.3 on `main` (STATUS keeps the list: UdofinCl, FinbyxCl, ComplyCl, EquatorCl, OperationsHub). It sets `engines.node` back to `"24.22.3"`, drops the 24.22.1 matrix leg, and needs the owner to make `verify (24.22.3)` the required check first.

## Products

Guide §7gm: the order, the files, and the release to take first.

## Not changed

`docs/ipb/` (IPB-D-01 still reads 24.22.1): the owner files the text change (`docs/platform-requests.md` PR-055). Until then ADR-0017 and R1-D-365 govern.
