# @infrabyx/returns-kernel

Pure writers and checkers for regulatory return files, shared by LawDocsComply, Finbyx and Udofin
(PR-LDC-64, widened; ADR-0018; plan `docs/phases/R1-returns-kernel-plan.md`). Specified by
IPB-14 §14.2 once spec request PR-058 is approved, under the stack of IPB-01, the cryptography
rule of IPB-12-05 and the supply-chain rules of IPB-09.

- **Pure:** no I/O, no clock (every date is an input), no randomness, no settings, no logging.
  The same inputs give the same bytes on every runtime.
- **Formats are data:** each format version is a pack in `@infrabyx/returns-packs`.
  `loadFormatPacks(canonicalDigest)` checks each shipped pack's schema and its SHA-256 against
  the manifest; `checkFormatPack` checks a product's own pack the same way;
  `selectFormatPack(packs, kind, referenceDate, cic?)` returns the one pack in force, or refuses
  `pack_not_in_force` when none or more than one is.
- **No cryptography of its own (IPB-12-05):** pass `canonicalDigest` from `@infrabyx/crypto`
  (SHA-256 of the RFC 8785 canonical JSON). The kernel checks the function against a known answer
  before trusting it.
- **Coded refusals:** `ReturnsKernelError` with `reason` (`pack_invalid`, `pack_not_in_force`,
  `input_invalid`, `not_allowed`), `field` where one applies, and `status: 422`; map it to your
  validation problem.
- **Findings never carry a value** (R1-D-401 (5)): a finding names its code, line, segment and
  field, so a report of findings holds no borrower data.
- **Rounding:** amounts are rounded half-up to the whole rupee (R1-D-401 (2),
  `[VERIFY: the guides' rule]`).

**Commercial files (PR 2):** `commercialFile` (one CIC), `commercialFanOut` (the four, differing
only in the HD member ID, the name and the extension) and `commercialIncremental` (W1 to W3 against
the previous cycle's file, para 10(2)(iii), with each account's reason and the missing accounts;
`incrementalReasonsCsv` writes the reasons file). `checkCommercialFile` checks any file. Records are
segment rows (`{ accountKey, segment, fields }`); a cell is text, a `Decimal`, `{ date }` or `null`.

**Commercial code lists (PR-FBX-101, R1-D-522):** the commercial packs carry the guide's catalogues
(`pack.codes`, 21 lists: section 8 and GS field 3's Guarantor Type), each with its section and the fields
that take it. `isCommercialCode(list, value)` says whether a value is a code of a list (its values, a code
it also accepts, such as state 09, or a range, such as asset classification 1000 to 1999).
`checkCommercialCodes(lines, { pack })` reports each non-blank coded field outside its list as
`code_unknown` (line, segment and field; never the value); it is separate from `checkCommercialFile`,
which keeps the oracle's checks exactly, so a product runs both. Class of Activity (BS 16 to 18, RBI's BSR
codes) is not a list yet. A kernel older than 1.3.0 refuses a pack with code lists (the schema is strict).

**Commercial named fields (PR 3):** `commercialRecordFromFields({ pack, accountKey, segment, fields })`
builds a segment row from values keyed by the pack's own field names (`commercialFieldNames(pack,
segment)` lists them), formatted as the oracle's `norm`: dates in any usual form to DDMMYYYY, whole
rupees half up, codes, cleaned text and length limits. An unknown name, a name the segment holds
twice, the segment identifier, a filler or a JavaScript `number` is refused (`input_invalid`).

**Consumer files (PR 3):** `consumerFile` (one CIC) and `consumerFanOut` (each CIC named) write the
TUDF file from `ConsumerRecord`s (`consumerRecordFromRow` maps a row by its headings), cleaning each
record as the oracle does. A record with an error is left out and listed in `rejected`; an identical
record is written once and listed in `duplicates`; each cleaning step is a `corrections` entry
(record, field, action, never the value); findings name the record by its position from 1.
`checkConsumerFile(bytes, { pack })` reads a file back and validates every record against the date
reported in its header. Every result carries **`liveUse: "unproven"`**: the writer is
byte-identical to the oracle, but no CIC has yet accepted a test upload of a Finbyx file
(R1-D-401 (7)); until then a product may use the CIC's own conversion utility. As in the oracle,
`occupation` is accepted and not written. The product text is mapped to an account type by the
first entry it contains, with "CREDIT CARD" tested first, so "Credit Card" (or "Gold Credit Card")
is 10, never 01 (auto loan), unlike the oracle as filed (owner, #256 (b), R1-D-408; 1.0.1).

**WD/LD files (PR-FBX-14c-WDLD, R1-D-469):** `wdldFile` (one CIC) and `wdldFanOut` (each CIC named)
write RBI's Annex I (large defaulters, para 11) and Annex II (wilful defaulters, para 12) monthly
files from the pack `rbi-wdld-358`: a header row of RBI's field names, then one row per director and
per guarantor; the amount in paise in, ₹ lakh out, rounded half up; a suit-filed and a non-suit-filed
file each. Findings name record, line and field, never the value. The layout (CSV, UTF-8, CRLF) is
the platform's reading of fields RBI gives without a file format: **`unproven`** until a CIC accepts a
test file.

**Contract cases:** `@infrabyx/testing` exports `returnsKernelContractCases(adapter)` and
`defineReturnsKernelSuite`, the golden outputs as named cases a product runs in its own CI against
whatever it files with; `src/__tests__/contract.test.ts` is the reference adapter over this package.

Slice 1's exit is met (R1-D-406): the package publishes 1.0.0 with `@infrabyx/returns-packs`.

**Oracle:** `test/fixtures/` holds the owner's tools' output on fictitious inputs, generated by
`scripts/cic-fixtures.py` from a copy of the tools with the one-line half-up change; its README
gives both files' SHA-256 and every output the change alters. The tools themselves are not in
this repository.

## The returns desk (`src/desk`, PR-OH-53 with PR-LDC-64, R1-D-788)

The calculation of returns, moved here from ComplyCl so that no product writes it again: which return applies, due dates and statuses
(`returnApplicability`, `returnLines`, `creditCycleDates`, `returnEventState`), the late report (`lateReportRows`), the import of source data
into segments (`importSourceData` and its answers), the DNBS-02 working (`dnbs02Working`), a NIL DNBS-13, DNBS-08 or DNBS-09 from the
last filed file (`nilRollForward`) and the pre-check of the consumer form (`consumerPrecheck`). How to use them: product guide §7qm.

- **Every part is `unproven`** (`RETURNS_DESK_PROOF`). Each one equals the owner's tool on invented companies
  (`test/desk-fixtures/README.md`), except the NIL DNBS-08 and DNBS-09, for which there is no golden file.
- **The rules are desk packs** of `@infrabyx/returns-packs`, read with `loadDeskPacks` and chosen with `selectDeskPack`.
- **Not here:** signing in to a portal, filing, and RBI's encrypted iFile step.
