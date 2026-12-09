# ADR-0018 — `returns-kernel` and `returns-packs`: a shared kernel for regulatory return files

- **Status:** Accepted — returns-kernel plan approved by the owner (9 Dec 2026; R1-D-401); spec request PR-058
- **Date:** 2026-12-09
- **Deciders:** owner (`@infrabyx/platform-owners`)
- **IPB sections:** IPB-14 §14.2 (repository layout), IPB-01 (stack; pure packages), IPB-12-05 (cryptography only through `@infrabyx/crypto`), IPB-09 (supply chain, release attestation), IPB-02 §02.6 (data classes: findings without values)

## Context

LawDocsComply (PR-LDC-64, widened), Finbyx and Udofin each need the credit information company (CIC) files: the commercial UCRF file with its fan-out to the four CICs and its weekly incremental files, and the consumer TUDF file. Later slices add the CIC status engine, the RBI return registry and the DNBS-13 NIL roll-forward. The owner's tools reproduce the filed files byte for byte and are the oracle. Built three times, the formats, their effective dates and the rounding would drift, and a format change would need three releases of product code. The plan `docs/phases/R1-returns-kernel-plan.md` (§8: the owner's answers, R1-D-401) splits the work into code and data so that a format change is a data release.

## Decision

1. **`@infrabyx/returns-kernel`** (`packages/returns-kernel`) is the code. It is pure TypeScript, as `regcalc` (ADR-0015): no I/O, no clock, no randomness, no settings read and no logging. Every date (the reference date, the time a file is created) is an input, so the same inputs give the same bytes on every runtime. Its runtime dependencies are `decimal.js` 10.6.0, `zod` and `@infrabyx/returns-packs` only. A JavaScript `number` is refused for an amount; amounts are rounded half-up to the whole rupee (R1-D-401 (2), `[VERIFY: the guides' rule]`). It returns coded refusals (`ReturnsKernelError` with a `reason`) and findings as data (`{ code, severity, line, segment, field }`), never the value (R1-D-401 (5)).
2. **`@infrabyx/returns-packs`** (`packages/returns-packs`) is the data: one versioned JSON format pack per format version (Commercial 3.10 and 3.11, Consumer 3.74 and 3.75), each with its citation, sources, effective dates at each CIC and segment definitions, and a manifest of each pack's SHA-256 (the RFC 8785 canonical digest). A format version is a pack, never a code branch. A tenant can pin a pack set by pinning the packs version.
3. **Integrity is the SHA-256 manifest, without signing** (R1-D-401 (6)). The kernel checks each pack's schema and digest before use and refuses a mismatch (`pack_invalid`); the release attestation covers distribution. The kernel computes no hash itself: the caller passes `@infrabyx/crypto`'s `canonicalDigest` (IPB-12-05), which the kernel checks against a known answer before trusting it.
4. **Golden fixtures, not the oracle's code.** The owner's tools are not committed to this public repository. The fixtures are their output on fictitious inputs, generated from a copy of the oracle with the one-line half-up rounding change, and the fixtures README gives both files' SHA-256 and every output the change alters.
5. **Release.** Both packages stay `"private": true` at 0.0.0 until slice 1's exit is met, so no release run publishes them early. They then publish at 1.0.0 under the owner's approval of the plan (R1-D-401 (1)). The consumer writer is marked unproven for live use until each CIC accepts a test upload (R1-D-401 (7)).

## Verification

- PR 1: every shipped pack parses against its schema and matches its manifest digest; a changed pack is refused; selection by reference date and CIC refuses a gap or an overlap; the fixtures match their `SHA256SUMS`.
- PR 2 and PR 3: the commercial and consumer writers, checker, fan-out and incremental files are byte-identical to the golden fixtures.

## Consequences

The platform gains two packages (26 and 27) when both 1.0.0s are published. Products keep the source data, their screens, the filing and the CIC credentials. IPB-14 §14.2 needs two lines, for `returns-kernel/` and `returns-packs/` (PR-058).
