# @infrabyx/returns-packs

The format packs for `@infrabyx/returns-kernel` (ADR-0018; plan
`docs/phases/R1-returns-kernel-plan.md`): versioned, effective-dated JSON, one pack per format
version, each with its citation, sources and effective dates at each credit information company.
Specified by IPB-14 §14.2 once spec request PR-058 is approved, under the supply-chain rules of
IPB-09.

| Pack                   | Format               | In force (each CIC)                               |
| ---------------------- | -------------------- | ------------------------------------------------- |
| `ucrf-commercial-3.10` | UCRF Commercial 3.10 | until 28 Feb 2027                                 |
| `ucrf-commercial-3.11` | UCRF Commercial 3.11 | from 1 Mar 2027 `[VERIFY]` (R1-D-401 (4))         |
| `ucrf-consumer-3.75`   | UCRF Consumer 3.75   | from 1 Mar 2027; Consumer 3.74 follows as a patch |

- **Integrity:** `PACK_MANIFEST` lists each pack's SHA-256, the RFC 8785 canonical digest of its
  JSON, so reformatting a file does not change it. The kernel refuses a pack whose digest differs
  (R1-D-401 (6): a manifest, no signing; the release attestation covers distribution).
- **A format change is a packs release** that needs no kernel change; a tenant pins a pack set by
  pinning this package's version. A CIC's circular moving a date is a packs patch.
- **`shippedFormatPacks()`** returns a copy, so a caller cannot change the shipped data.
- **Generated:** `scripts/format-packs.py` writes the packs and the manifest from the guides'
  field tables; a pack is never edited by hand.

The package stays `"private": true` until slice 1's exit, then publishes 1.0.0 with the kernel.
