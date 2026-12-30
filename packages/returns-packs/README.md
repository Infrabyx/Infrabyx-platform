# @infrabyx/returns-packs

The format packs for `@infrabyx/returns-kernel` (ADR-0018; plan
`docs/phases/R1-returns-kernel-plan.md`): versioned, effective-dated JSON, one pack per format
version, each with its citation, sources and effective dates at each credit information company.
Specified by IPB-14 §14.2 once spec request PR-058 is approved, under the supply-chain rules of
IPB-09.

| Pack                   | Format                   | In force (each CIC)                       |
| ---------------------- | ------------------------ | ----------------------------------------- |
| `ucrf-commercial-3.10` | UCRF Commercial 3.10     | until 28 Feb 2027                         |
| `ucrf-commercial-3.11` | UCRF Commercial 3.11     | from 1 Mar 2027 `[VERIFY]` (R1-D-401 (4)) |
| `ucrf-consumer-3.74`   | UCRF Consumer 3.74       | until 28 Feb 2027 `[VERIFY]` (R1-D-409)   |
| `ucrf-consumer-3.75`   | UCRF Consumer 3.75       | from 1 Mar 2027                           |
| `rbi-wdld-358`         | RBI WD/LD Annex I and II | from 28 Nov 2025 `[VERIFY]` (R1-D-469)    |

- **Integrity:** `PACK_MANIFEST` lists each pack's SHA-256, the RFC 8785 canonical digest of its
  JSON, so reformatting a file does not change it. The kernel refuses a pack whose digest differs
  (R1-D-401 (6): a manifest, no signing; the release attestation covers distribution).
- **A format change is a packs release** that needs no kernel change; a tenant pins a pack set by
  pinning this package's version. A CIC's circular moving a date is a packs patch.
- **`shippedFormatPacks()`** returns a copy, so a caller cannot change the shipped data.
- **Generated:** `scripts/format-packs.py` writes the UCRF packs and their manifest entries from the
  guides' field tables; a UCRF pack is never edited by hand.
- **WD/LD (`rbi-wdld-358`)** is transcribed by hand from the Annex I and II tables of RBI's direction
  RBI/DOR/2025-26/358, cited by the annex PDFs' SHA-256 (R1-D-469). RBI gives fields, not a file:
  the layout is the platform's reading, `unproven` until a CIC accepts a test file. The owner's
  readings of 15 Dec 2026 (R1-D-472) are in the pack's notes and codes: Annex I's ₹1 crore is checked
  on a threshold amount the **product supplies** (outstanding plus unapplied interest, or the suit
  amount, para 11(2)), compared unrounded before field 9 is rounded; field 11's codes by file; the
  `Govt. of <name> undertaking` legend; every PAN exactly 10 characters.
  - **Applicability:** Annex I applies to every RBI-regulated entity, Annex II only to NBFC-ML and
    above (para 2(1), the proviso to para 2(2), para 12(3)). The pack is layer-agnostic: **the product
    gates Annex II by its layer.**
  - **Delivery:** Annex II's note asks for SFTP to the CICs. The pack and the kernel only write files;
    no transport is added (the product delivers them).

- **Commercial code lists (pack version 1.1.0; PR-FBX-101, R1-D-522):** both commercial packs carry
  `codes`, the guide's 20 catalogues of section 8 and GS field 3's Guarantor Type, each list with its section,
  the fields that take it, its values and the guide's notes. They are read by `scripts/format-packs.py` from
  the Commercial 3.11 guide as the CICs publish it to their members (Experian's Bureau Membership page serves
  `Commercial-UCRF-3.11_16_Nov_26.pdf`, SHA-256 `b17d7778…e648`, the file the 3.11 pack already cites), checked
  against that digest first. Only codes and labels are carried. **3.10's lists** are 3.11's with the changes
  the 3.11 revision list names reversed: Legal Constitution 85 (Self Help Group) and Relationship 55 restored,
  Relationship 54 renamed back, Credit Type 9036 restored, Account Status 25 to 28 and Guarantor Types 5 to 8
  out. `[VERIFY: the 3.10 guide]`. **Class of Activity** (BS 16 to 18) is RBI's BSR-1 activity code list, not
  the guide's; it is not carried until the handbook is held.

- **Consumer 3.74** is not read from its own guide (not held): it is the 3.75 pack with the changes the
  3.75 guide's Document History lists for version 3.75 reversed, all of them catalogue values (account
  type 83, ownership indicators 6 and 7, credit facility statuses 18 and 19 out; ownership indicator 2
  and account types 40 to 43 back, with the history's labels). `[VERIFY: an original 3.74 guide]`
  (R1-D-409).

Slice 1's exit is met (R1-D-406): the package publishes 1.0.0 with the kernel.

## Desk packs (PR-OH-53 with PR-LDC-64, R1-D-788)

| Pack                   | Holds                                                                                                  | From       |
| ---------------------- | ------------------------------------------------------------------------------------------------------ | ---------- |
| `nbfc-returns-rules-1` | RBI's returns, DAKSH, PRAVAAH with the intimations, and credit reporting: who files what, and when due | 1 Apr 2026 |
| `dnbs02-working-1`     | every line and column of DNBS-02 (1,899 cells), and the tables of Part 7A and Annexes 1 to 13          | 1 Apr 2026 |

They have a manifest of their own (`DESK_PACK_MANIFEST`, `shippedDeskPacks()`), so an older kernel is not disturbed. Both come from the
owner's Returns Desk rules, name their sources and are `unproven`. After a change run `scripts/desk-manifest.mjs`.
