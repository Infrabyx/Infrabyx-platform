# R1 — The shared returns kernel: `@infrabyx/returns-kernel` and `@infrabyx/returns-packs` (batch 33; PR-LDC-64 widened)

**Status: approved by the owner on 9 Dec 2026 (R1-D-401), with the answers to §6 in §8, which prevail over §6's defaults. Written 8 Dec 2026 (session 50).**

One request from two products: ComplyCl's LDC-64, widened by its OQ118-01 on 1 Dec 2026 (the kernel lives here, named as its decision D-05 names it), and FinbyxCl's Phase 14c (credit bureau submissions from the loan book), which uses the same kernel. The owner's order of 8 Dec 2026 moves this batch ahead of batches 44, 49 and `FakeCustomerIdentity`, because Finbyx's Phase 14c (on its Lane A, before its pilot phase) builds on it and ComplyCl's R1 and R4 wait for it.

Sources read (read-only, nothing pushed): the owner's Returns Desk pack `docs/specs/returns-desk/` (identical in FinbyxCl `2fbe626` and ComplyCl `311fedc`; all 53 files match its `SHA256SUMS`); FinbyxCl `docs/phases/build-order.md`, "Phase 14c: Returns Desk input" (field mapping, data requirements, UCRF versions); ComplyCl `docs/phases/returns-desk-plan.md` (§2 and its work packages R1, R4 and R8), its OQ-118 and OQ-119 answers, and its specification P11 §4A (FR-P11-01 to 05, 81). Precedent: `@infrabyx/regcalc` (`docs/phases/R1-regcalc-plan.md`, ADR-0015).

## 1. The packages

| Item               | Proposal                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Names              | `@infrabyx/returns-kernel` (`packages/returns-kernel`): the code. `@infrabyx/returns-packs` (`packages/returns-packs`): the data, D-05's `infrabyx-returns-packs` under the scope the registry requires. Two packages, so that a format change is a packs release that needs no kernel change, and a tenant can pin a pack set (P11 FR-P11-01). IPB-14 §14.2 has neither: ADR-0018 and a platform request add them, as ADR-0015 did for `regcalc` (owner question 1) |
| What the kernel is | Pure TypeScript, as `regcalc`: no I/O, no clock, no randomness, no settings read, no logging. Every date (the reference date, the date and time a file is created) is an input. Same inputs, same bytes, on every runtime                                                                                                                                                                                                                                            |
| Dependencies       | `decimal.js` 10.6.0 and `zod` (both already in `regcalc`). Nothing else; no `@infrabyx/*` at runtime except `@infrabyx/returns-packs`                                                                                                                                                                                                                                                                                                                                |
| Numbers            | Every amount is a `Decimal` or a decimal string; a JavaScript `number` is refused, so a float never enters. The kernel formats amounts for the file (whole rupees, owner question 2)                                                                                                                                                                                                                                                                                 |
| Packs              | Versioned JSON data with a `zod` schema, loaded and checked by the kernel. Each pack carries its citation, source, effective dates and SHA-256 (the `regcalc` hash rule, R1-D-297); a pack that fails its schema or its hash is refused (`pack_invalid`). A format version is a pack, never a code branch                                                                                                                                                            |
| Errors             | Coded refusals (`ReturnsKernelError` with a `reason`), and findings as data (`{ code, severity, line, segment, field }`), never thrown for a data defect                                                                                                                                                                                                                                                                                                             |
| Version            | Both packages first publish at 1.0.0, as `regcalc` and `fakes` did. Publishing 1.0.0 is on the stop list, so the owner's approval of this plan is asked to cover it (owner question 1)                                                                                                                                                                                                                                                                               |

## 2. Slices: CIC first

Each slice is one or two PRs, released on its own before the next starts (one release at a time).

| Slice                                 | Contents                                                                                                                                                                                                                                                                                                                                         | Oracle                                                                                       | Release                                                        |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| **1. CIC files** (the critical path)  | The commercial file writer and checker (HD, BS, AS, RS, CR, GS, SS, CD, TS); the consumer file writer and checker (the UCRF segments PN, ID, PT, EC, PA, TL); the fan-out to the four CICs; the weekly incremental files W1 to W3 with their reasons; the format packs Commercial 3.10 and 3.11 and Consumer 3.74 and 3.75, effective-dated (§4) | `tools/cic_commercial.py`, `tools/cic_tools.py`, `tools/test_cic.py`, `tools/ucrf_spec.json` | `returns-kernel` 1.0.0, `returns-packs` 1.0.0, `testing` minor |
| 2. Status engine                      | Working days on holiday lists; the CIC reference dates and cycles (9th, 16th, 23rd, month end; para 10(2)) and their due dates; statuses (Filed, Filed on time, Filed late, OVERDUE, Due, Due within 7 days, Upcoming, Not applicable, Complete the Profile, "Not applicable before 1 July 2026")                                                | `tools/tracker_status.py` over the four worked-example trackers (3,138 line statuses)        | minors                                                         |
| 3. RBI return registry and rule packs | The registry model (definitions, versions, applicability, due rules, variances: FR-P11-03, 05), the applicability evaluator, the RBI NBFC pack from `rules/ret`, `daksh`, `pravaah` and `cic rules.json` and their maps. Pure data and evaluation, not a store: `@infrabyx/registers` (ADR-0016) keeps tenants' register rows and is not touched | the same trackers and rules files                                                            | minors                                                         |
| 4. DNBS-13 NIL roll-forward           | The NIL return XML rolled forward to a quarter end                                                                                                                                                                                                                                                                                               | `tools/dnbs13_nil_rollforward.py` (byte-identical to a filed XML)                            | minor                                                          |

Not in these slices: the MFI file (Finbyx's runbook names MFI 3.3.1; the owner's order does not); the consumer pre-check as a separate report (slice 1's consumer checker gives the same findings); source-data import from spreadsheets (`raw_to_segments.py`, `cic_balances_sheet.py`: ComplyCl's R5, product code); DNBS-02 working papers; XML or XBRL writers for other returns; signed packs (owner question 6).

## 3. Slice 1 in detail

### 3.1 The boundary (owner, 8 Dec 2026)

- **The product supplies** the dataset for one reference date: the records it reports, the member IDs of the four CICs, the date and time the file is created, the cycle, and (for an incremental file) the previous cycle's file.
- **The kernel** renders the files, checks them and computes the incremental population. It returns bytes, file names and findings.
- **The product keeps** the nodal officer's approval, the tenant-held SFTP keys, the transmission, storage, the rejection repair at source and disputes. The kernel never transmits, stores or logs anything.

### 3.2 Interfaces (sketch)

```ts
// Packs (@infrabyx/returns-packs)
loadFormatPacks(): FormatPack[];                       // every shipped pack, schema- and hash-checked
selectFormatPack(packs, kind: "commercial" | "consumer", referenceDate: string, cic?: Cic): FormatPack;

// Commercial
type CommercialRecords = { accountKey: string; segments: SegmentRow[] }[]; // SegmentRow = { segment: "BS" | "AS" | …; fields: FieldValue[] }
commercialFile(input: { pack; member: { id: string }; createdOn: string; referenceDate: string; cycle: Cycle; records: CommercialRecords }):
  { fileName: string; bytes: Uint8Array; borrowers: number; facilities: number; findings: Finding[] };
commercialFanOut(input & { members: Record<Cic, string> }): Record<Cic, ReturnType<typeof commercialFile>>; // only HD member ID, name and extension differ
checkCommercialFile(bytes, { pack; memberId? }): Finding[];
commercialIncremental(input & { previous: Uint8Array }):
  { file; reasons: { accountKey; reason: "a_opened" | "b_ended" | "c_changed" | "d_overdue"; detail? }[]; missing: string[] };

// Consumer (TUDF)
consumerFile(input: { pack; member: { id; shortName }; createdAt: string; referenceDate; cycle; records: ConsumerRecord[] }):
  { fileName; bytes; written: number; duplicates: number; findings: Finding[] };      // rejected records are left out and listed
consumerFanOut(…); checkConsumerFile(bytes, { pack; referenceDate }): Finding[];
```

Two levels, so both products use the same writer:

- **Segment rows** (the commercial workbook's rows, one array of fields per segment): the level the oracle's `render` works at, and the level ComplyCl's R4 imports a workbook into. The golden test runs here.
- **Named fields** (`{ "CR.sanctionedAmount": Decimal, "CR.accountStatusDate": "2026-11-30", … }`), mapped onto a pack's fields by name, with the pack's formatting (DDMMYYYY dates, whole rupees, cleaning, length limits). The level Finbyx's adapter fills from the loan book (`build-order.md` §2's mapping).

### 3.3 What the kernel reproduces, from the oracle

- **Commercial** (`cic_commercial.py`): records sorted by account number as Excel sorts A to Z (numbers first by value, then text without case), then by segment flag (BS 1 … CD 7) and row order; `HD` with six fields and a closing `|`; each record a line ending in `|`; `TS|borrowers|facilities|`; lines joined by CRLF with none after the last; the cleaning map (no-break space, zero-width characters, dashes, quotes; line breaks and `|` inside a value become spaces); a borrower without a facility kept in the file and reported as an error (`borrower_segment_missing`, severity error), so a product blocks the file's approval until the data is fixed at source (§8, point 8).
- **Checks** (`check_lines`): HD first and TS last; TS counts; field count per segment; DDMMYYYY dates and the creation date not before the reporting date; PAN and PIN patterns; non-ASCII characters (a warning); a blank name or account number; each borrower with an AS and a CR.
- **Fan-out**: four files that differ only in the HD member ID, the file name (`Commercial-<cycle>-<DDMMYYYY>-<member>`) and the extension (`.tap` for CIBIL, `.txt` for CRIF High Mark, Equifax and Experian).
- **Incremental** (`incremental_reasons`, para 10(2)(iii)): (a) opened since the last reference date; (b) relationship ended; (c) changed (the asset classification and account status dates excluded, as they roll with the reporting date); (d) overdue, including where only the days past due changed. An account open in the previous file and missing now is an error, never a silent drop. The month-end file is always the full file (para 10(2)(ii)); an incremental call with cycle `ME` is refused.
- **Consumer** (`cic_tools.py`): the TUDF header of 146 characters, tag-length-value segments, the trailer; cleaning (names without titles, dates, amounts, state codes, PIN against state, telephones); the validation rules (`REJECT`, `WARN`); duplicate records dropped; the ownership order (borrower, then co-borrower, then guarantor); days past due capped at 900; the file name (member ID, date, time).

### 3.4 Golden fixtures and tests

- **The oracle runs once, outside CI**, in a scratch folder (`python3 -I`, Python 3.13 with `openpyxl` as `tools/requirements.txt` lists), on fictitious data only: `test_cic.py`'s records and the pack's master workbook, plus a set of fictitious accounts built to cover each incremental reason, each check and each cleaning rule. Only the fixtures are committed, under `packages/returns-kernel/test/fixtures/`, with a README giving each command, its arguments, each output's SHA-256 and the pack files' SHA-256 they came from. A fixture is never edited by hand; a changed pack file fails its hash check before it can change a fixture.
- **Byte-identical**: each commercial and consumer file, each fan-out set and each incremental file the oracle writes for those inputs. Findings compared by code and position (owner question 5).
- **Unit**: the Excel sort, the cleaning map, every check, every incremental reason, rounding, pack selection by reference date and CIC, a `number` refused.
- **Contract cases for products** (FR-P11-04): `testing` gains `returnsKernelContractCases`, the golden fixtures as named cases, which Finbyx and ComplyCl run in their own CI; a kernel or pack upgrade that changes a golden output fails there until the fixture change is approved. Finbyx's own CIC golden files join these cases when its Phase 14c writes them (none exists on FinbyxCl `main` today).

## 4. The format packs (effective-dated data)

| Pack            | Used for reference dates                                          | Fields from                                                                                                              | Evidence                                                                                       |
| --------------- | ----------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- |
| Commercial 3.10 | before the 3.11 date                                              | the commercial workbook master and `cic_commercial.py` (GS 37 fields)                                                    | 399 filed files audited; filed files rebuilt field for field                                   |
| Commercial 3.11 | from "March 2027" (the day is each CIC's circular to its members) | `ucrf_spec.json` (GS 38 fields: field 38 "Udyam Registration Number"; GS 35 and 36 renamed; CR 34 "Ownership Indicator") | the CICs' guide of 16 Nov 2026, held by the owner; no file filed yet                           |
| Consumer 3.74   | before 1 March 2027                                               | derived from 3.75 by reversing its Document History (owner, 10 Dec 2026; R1-D-409)                                       | `returns-packs` 1.0.1                                                                          |
| Consumer 3.75   | from 1 March 2027                                                 | `ucrf_spec.json` (header of 146 characters; six segments; code lists)                                                    | the rejection list matches the guide's rules; no CIC-accepted file compared (owner question 7) |

Each pack records, per CIC, the date it accepts the version (Finbyx's 14c rule), so a CIC that moves later is served the older pack for its file. The guides themselves are not filed in this repository (they are confidential to the CICs and their members); the packs carry field lists, lengths and code lists only, with the guide's title, date and SHA-256 as the citation.

## 5. What stays in the products

- **Finbyx**: the dataset adapter from the loan book (`build-order.md` §2's mapping and its data requirements), the purpose-bound decryption of names and identifiers, the nodal officer's approval, the SFTP keys and transmission, rejections, DQI and disputes.
- **ComplyCl**: the segment workbook import and the mapping review queue (R5), the register, evidence, maker and checker, and the screens. Its plan's shim behind the `RETURNS_KERNEL` port (§2 of its plan, not yet built) gives way to the package: with slice 1 released first, R4 and R8 call the package and no shim is written for them.
- **Both**: storage, the audit ledger, settings and who may see a file. The kernel never sees a tenant identifier.

## 6. Owner decisions needed

1. **Publish** `@infrabyx/returns-kernel` and `@infrabyx/returns-packs` at **1.0.0**, with ADR-0018 and a platform request to add both to IPB-14 §14.2, once slice 1's exit is met? (The name `@infrabyx/returns-packs` stands for D-05's `infrabyx-returns-packs`, because the registry takes only `@infrabyx` names.)
2. **Rounding of amounts to whole rupees**: the oracle uses Python's `round()`, which rounds a half to the even rupee (₹100.50 to ₹100, ₹101.50 to ₹102). The kernel reproduces it by default, so the files are byte-identical to the oracle's. Or half-up, with the fixtures regenerated from a corrected oracle? `[VERIFY: the guides' rule]`
3. **Field lists the pack lacks**: (a) **Consumer 3.74**: the pack's `ucrf_spec.json` holds only 3.75. Please supply 3.74's segment and field table (or confirm that 3.75 changes nothing in the fields Finbyx and ComplyCl report), from the guide you hold. (b) **Commercial GS**: the workbook and `cic_commercial.py` write 37 GS fields (the files filed and accepted), and `ucrf_spec.json` (3.11) lists 38, the last "Udyam Registration Number"; Finbyx's reading of the 3.11 guide's revision list (its `build-order.md`, §4) names no new GS field. Is field 38 in 3.10 as well, and if so may it be left off? Default: 37 in the 3.10 pack (as filed), 38 in the 3.11 pack, until you say otherwise.
4. **The 3.11 date**: the commercial guide's cover says "W.E.F March 2027" with no day. Default: 1 March 2027 for each CIC, marked `[VERIFY]`, corrected by a packs patch once each CIC's circular is read.
5. **Findings without the values**: the oracle's messages print the value (for example a PAN). The kernel's findings give the code, line, segment and field, but never the value, because a dataset holds personal data and products log findings; a product shows the value from its own data. Golden tests compare codes and positions, not message text.
6. **Pack integrity**: a SHA-256 manifest checked at load, as `regcalc`'s packs, and no signature. P11 FR-P11-01 calls the packs "signed"; signing them would be a new cryptography use (the locked list), so it waits for your separate yes.
7. **The consumer file**: the Returns Desk pack says the consumer upload file is made by CIBIL's conversion utility, and `cic_tools.py`'s TUDF writer has not been compared with a file a CIC accepted. Finbyx needs consumer files from its loan book. Proposal: the kernel writes the consumer file to the oracle (byte-identical) and is marked unproven for live use until each CIC's test upload of a Finbyx file is accepted (Finbyx's acceptance step); until then a product may still use the CIC's utility.

## 7. Order, release, exit and the 31 December target

1. **This plan approved**, with the answers to §6.
2. **PR 1**: ADR-0018, the platform request, both package skeletons, the pack schema and loader, the four format packs, the oracle fixtures and their README.
3. **PR 2**: the commercial writer, checker, fan-out and incremental files, byte-identical to the oracle.
4. **PR 3**: the consumer writer and checker; `returnsKernelContractCases` in `testing`; guide section; threat model entry (a pure package; personal data in memory only; findings without values; the packs' integrity).
5. **Gate**: one `ci:run`, then the version PR: `returns-kernel` 1.0.0, `returns-packs` 1.0.0 and the `testing` minor, published, attested and verified; STATUS names what products install.

Exit for slice 1: every golden fixture byte-identical; the unit tests; `ipb:check`, lint, typecheck; the licence check; the contract cases green in this repository's CI; the owner's answers recorded.

**31 December 2026 is feasible on two conditions**: this plan is approved, with question 3 (a) answered, by **15 December**, and a session is opened about every second working day until then (three build sessions and one release session). If the 3.74 field table cannot be had by then, slice 1 releases on 31 December with Commercial 3.10 and 3.11 and Consumer 3.75, and Consumer 3.74 follows as a packs patch within a session of the answer; Finbyx's first live consumer file falls before 1 March 2027 only if its pilot starts reporting before then. **Earlier** (about 22 December) if the plan and question 3 are answered by 10 December and sessions run daily: the three build PRs are independent of everything else in the queue.

## 8. The owner's answers (9 Dec 2026; R1-D-401)

The plan is approved. Where an answer differs from §1 to §7, the answer prevails.

1. **Publication:** yes. `@infrabyx/returns-kernel` and `@infrabyx/returns-packs` publish at **1.0.0** once slice 1's exit is met, with ADR-0018 and the platform request adding both to IPB-14 §14.2. This approval covers the 1.0.0 publication.
2. **Rounding: half-up to the whole rupee** (₹100.50 to ₹101), the usual Indian accounting convention and Finbyx's books', marked `[VERIFY: the guides' rule]`. The owner's pack files are not edited. The fixtures are regenerated from a **copy** of the oracle with the one-line rounding change, and the fixtures README gives both SHA-256s (the pack's file and the copy). PR 1 lists every golden output whose bytes change because of it.
3. **Field lists:** (a) the owner supplies the Consumer 3.74 field table by 12 Dec 2026. Until then slice 1 is built with 3.75 as planned, and 3.74 follows as a packs patch as soon as it arrives. **Answered 10 Dec 2026 (R1-D-409):** no separate table; 3.74 is the 3.75 pack with the catalogue changes the 3.75 guide's Document History lists reversed (it lists no field change), `[VERIFY: an original 3.74 guide]`, released as `returns-packs` 1.0.1. (b) 37 GS fields in the 3.10 pack (as filed and accepted), 38 in the 3.11 pack.
4. **Commercial 3.11's date:** 1 March 2027 at each CIC, marked `[VERIFY]`, corrected by a packs patch as each CIC's circular is read.
5. **Findings:** the code, line, segment and field, never the value.
6. **Pack integrity:** a SHA-256 manifest only, no signing. The packages' own release attestation covers distribution. Signing stays a separate, later decision.
7. **The consumer writer:** byte-identical to the oracle, and marked unproven for live use until each CIC accepts a test upload of a Finbyx file. Until then a product may use the CIC's utility.

8. **A borrower without a facility (owner question #255, 9 Dec 2026; R1-D-405):** as the fixtures and `cic_commercial.py`, the format filed and accepted. The borrower stays in the file and the writer reports it as an error, never a silent omission; the finding's severity is error, so a product blocks the file's approval until the data is fixed at source. §3.3's earlier wording ("left out and reported") is corrected to match.
9. **"Credit Card" in the consumer product map (owner question #256, 9 Dec 2026; R1-D-408):** option (b). "CREDIT CARD" is tested first, in the kernel and in the fixtures' copy of the oracle, because a credit card written as an auto loan is a wrong bureau record: correctness comes before byte-identity with the oracle as filed. The fixtures are regenerated (five outputs, one row, listed in `test/fixtures/README.md`) and the kernel is released as 1.0.1, attested and verified.

**Pace:** the earlier target, slice 1 released and attested by about **22 December 2026**, with a platform session every day. PR 1, PR 2 and PR 3 in order (§7), then the gate and the version PR; one release at a time, every package attested and verified.
