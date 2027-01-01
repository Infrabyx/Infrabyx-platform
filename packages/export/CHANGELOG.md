# @infrabyx/export

## 1.36.0

### Minor Changes

- d1bd336: LDC-1001, LDC-1002, LDC-1004 (LawDocsComply). A dataset in a restricted folder may have `attach`: its files and the list of those left out are inside the sealed folder only, never in a numbered part. `standsFor` names the table that a view stands for, so that `relationships.csv` has its lines. `changedAt` names the column that says when a row was last changed: an incremental then carries the changed rows and `changes/<dataset>-ids.csv`, the ids of all rows there are, and the archive has a further script, `verify-changes.mjs`. A map without these fields makes the same archives as before. `ExportFilesCheck` has `sealedMaxBytes`. No migration. R1-D-838; guide §7rx.

### Patch Changes

- Updated dependencies [27af0f4]
- Updated dependencies [d1bd336]
- Updated dependencies [1891651]
- Updated dependencies [65b0e32]
- Updated dependencies [27af0f4]
- Updated dependencies [a158c8f]
- Updated dependencies [c35652a]
- Updated dependencies [a158c8f]
- Updated dependencies [368f6a6]
- Updated dependencies [7d499ec]
- Updated dependencies [1891651]
- Updated dependencies [27af0f4]
- Updated dependencies [27af0f4]
- Updated dependencies [c637577]
- Updated dependencies [acedfdc]
- Updated dependencies [368f6a6]
- Updated dependencies [667fd17]
  - @infrabyx/contracts@1.126.0
  - @infrabyx/tenancy@1.68.0
  - @infrabyx/crypto@1.33.0

## 1.35.4

### Patch Changes

- Updated dependencies [ec2d968]
- Updated dependencies [e2fa310]
- Updated dependencies [9d0fc4d]
- Updated dependencies [30d4421]
- Updated dependencies [bb31c37]
- Updated dependencies [bdb4928]
- Updated dependencies [755a3a6]
- Updated dependencies [c9d80cc]
- Updated dependencies [1087435]
  - @infrabyx/contracts@1.125.0
  - @infrabyx/tenancy@1.67.0
  - @infrabyx/crypto@1.32.1

## 1.35.3

### Patch Changes

- Updated dependencies [c2a132f]
- Updated dependencies [67e0c35]
- Updated dependencies [5f40da2]
- Updated dependencies [f8f79a2]
- Updated dependencies [1ab1591]
  - @infrabyx/contracts@1.124.0
  - @infrabyx/tenancy@1.66.0
  - @infrabyx/crypto@1.32.0

## 1.35.2

### Patch Changes

- Updated dependencies [a7119b7]
  - @infrabyx/contracts@1.123.0
  - @infrabyx/tenancy@1.65.0
  - @infrabyx/crypto@1.31.2

## 1.35.1

### Patch Changes

- Updated dependencies [f440c6b]
  - @infrabyx/contracts@1.122.0
  - @infrabyx/crypto@1.31.1
  - @infrabyx/tenancy@1.64.1

## 1.35.0

### Minor Changes

- db381ac: An archive of any size in numbered ZIP files under one signed manifest, off without `attachmentParts`; `checkFiles` says before the start whether everything fits (PR-LD-70). `toPdf` takes `refuseNumber`, a check of your own for the number of the file (PR-LD-71). Migration `export/0011`. R1-D-773; guide §7pz.

### Patch Changes

- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
- Updated dependencies [db381ac]
  - @infrabyx/contracts@1.121.0
  - @infrabyx/crypto@1.31.0
  - @infrabyx/tenancy@1.64.0

## 1.34.2

### Patch Changes

- Updated dependencies [f361519]
- Updated dependencies [f361519]
  - @infrabyx/contracts@1.120.0
  - @infrabyx/crypto@1.30.2
  - @infrabyx/tenancy@1.63.2

## 1.34.1

### Patch Changes

- Updated dependencies [4c007b3]
- Updated dependencies [b92377b]
  - @infrabyx/contracts@1.119.0
  - @infrabyx/tenancy@1.63.1
  - @infrabyx/crypto@1.30.1

## 1.34.0

### Minor Changes

- dadf398: `ExportService` takes a `keyGate`: an export waits for a tenant's own key and does not fail. `restrictedKeyId` and `fieldOpener` may answer later, and get what a tenant's own key needs (PR-FBX-918, R1-D-754; guide §7pl).
- f52f546: `PreparedFiles`: the versions of a file that a person uploads to somebody else's portal, and who recorded which upload. Migration `export/0010` (PR-FBX-929, R1-D-750; guide §7ph).

### Patch Changes

- Updated dependencies [dadf398]
- Updated dependencies [f52f546]
- Updated dependencies [f52f546]
- Updated dependencies [dadf398]
- Updated dependencies [dadf398]
- Updated dependencies [dadf398]
- Updated dependencies [f52f546]
- Updated dependencies [dadf398]
- Updated dependencies [0f013ab]
  - @infrabyx/contracts@1.118.0
  - @infrabyx/tenancy@1.63.0
  - @infrabyx/crypto@1.30.0

## 1.33.1

### Patch Changes

- Updated dependencies [464c90e]
- Updated dependencies [d9345d5]
- Updated dependencies [464c90e]
- Updated dependencies [d9345d5]
- Updated dependencies [d9345d5]
- Updated dependencies [464c90e]
  - @infrabyx/contracts@1.117.0
  - @infrabyx/tenancy@1.62.0
  - @infrabyx/crypto@1.29.0

## 1.33.0

### Minor Changes

- e9049b0: An archive leaves out the rows that its map names, and says how many and why in `rows-left-out.csv` (PR-LD-61, R1-D-735; guide §7ov).

### Patch Changes

- Updated dependencies [e9049b0]
- Updated dependencies [3eb1631]
- Updated dependencies [e9049b0]
- Updated dependencies [e9049b0]
- Updated dependencies [e20f497]
- Updated dependencies [e9049b0]
  - @infrabyx/contracts@1.116.0
  - @infrabyx/tenancy@1.61.0
  - @infrabyx/crypto@1.28.0

## 1.32.1

### Patch Changes

- 786f7d8: The number and the title of a PDF never read as an Aadhaar number, so `findAadhaarLike` no longer refuses the platform's own file (PR-LD-62, R1-D-733; guide §7ot).
- Updated dependencies [a00a144]
- Updated dependencies [62cef3b]
- Updated dependencies [a00a144]
- Updated dependencies [a00a144]
- Updated dependencies [f0e17b9]
- Updated dependencies [62cef3b]
  - @infrabyx/contracts@1.115.0
  - @infrabyx/crypto@1.27.0
  - @infrabyx/tenancy@1.60.1

## 1.32.0

### Minor Changes

- 5bab80e: `listOwn` gives the SHA-256 of each finished archive (`archive.sha256`), so that a person can compare it with the file on their own device (PR-LD-57; R1-D-707).
- 34fefd7: A job of the platform for a whole tenant sees the rows of every branch (PR-FBX-117, R1-D-721). `exportWorkerContext`, `TenantSweep.tenantContext` and `timerContext` had no branch, so the database hid every row of a table that is scoped by branch: an archive ended without those rows, a sweep found nothing, and a timer's handler took its record for gone, all without an error. An export that a mapped table is hidden from by branch now fails with `IPB-EXP-003` and the reason `export_rows_hidden`. **Before you install it:** a sweep that found nothing until now will find its backlog; look at what it does first. An archive made before is not complete and must be made again.
- b5977d6: An archive can be delivered so that only the lender opens it (PR-UDF-166 (3), question #384; R1-D-700; guide §7vv). `registerTarget` takes `sealCertificate`; a second ORG_OWNER approves its fingerprint; `activateTarget` writes a sealed test file; and `confirmSealedTarget` takes the code from it and makes the target ACTIVE. Archives then arrive as `<archive>.<16 characters of the fingerprint>.zip.cms`, which OpenSSL 3 opens; after a lost key they can be sent again for a new certificate. **A lost private key makes the delivered archives unreadable for everybody.** New in `crypto`: `readSealCertificate`, `sealForCertificate`. New fields: `StorageTargetRecord.seal`, `ExportDelivery.sealedSha256`. Migration `export/0009` (expand-only). Nothing changes for a target without a certificate.

### Patch Changes

- Updated dependencies [5bab80e]
- Updated dependencies [5bab80e]
- Updated dependencies [bf37f1e]
- Updated dependencies [282f5f2]
- Updated dependencies [6cae50e]
- Updated dependencies [34fefd7]
- Updated dependencies [b5977d6]
  - @infrabyx/contracts@1.114.0
  - @infrabyx/tenancy@1.60.0
  - @infrabyx/crypto@1.26.0

## 1.31.0

### Minor Changes

- 7a1ec5a: `look: { face: "plex" }` sets a PDF in the drawing of IBM Plex Sans, in regular, bold and italic, with the rupee sign (PR-LDC-90, question #383; R1-D-698). The four files and IBM's licence text are in the package; inside a PDF the font is called "Infrabyx Paper Sans", because the licence keeps the name "Plex" for the unchanged font. In HTML the page brings the font with it. A DOCX only names IBM Plex Sans. Nothing changes for a paper that does not ask for it. New type: `PaperFace`.

### Patch Changes

- Updated dependencies [5e8b2ee]
- Updated dependencies [5e8b2ee]
- Updated dependencies [f46818f]
  - @infrabyx/contracts@1.113.0
  - @infrabyx/crypto@1.25.1
  - @infrabyx/tenancy@1.59.2

## 1.30.0

### Minor Changes

- c9c43f9: A folder profile may name the folder of the audit trail (`auditTrail`), write each table as an Excel file too (`excel`) and add a cover page as PDF (`cover`). Without them an archive is the same to the byte (PR-UDF-165, R1-D-692).
- c9c43f9: The rest of a paper's look: `headerFill` for tables, the logo on every page (`logo.on`), the blocks `cover` and `status`, `orientation` for wide tables, and running headers and footers in `toDocx` (PR-LDC-90, R1-D-691).

### Patch Changes

- Updated dependencies [243f4eb]
- Updated dependencies [c9c43f9]
- Updated dependencies [062db17]
- Updated dependencies [c9c43f9]
  - @infrabyx/contracts@1.112.0
  - @infrabyx/crypto@1.25.0
  - @infrabyx/tenancy@1.59.1

## 1.29.0

### Minor Changes

- e302f37: QR codes in a PDF and in the page it is made from: the block `{ type: "qr", text, caption }` (PR-UDF-162, R1-D-685).

### Patch Changes

- Updated dependencies [6483813]
- Updated dependencies [e302f37]
  - @infrabyx/tenancy@1.59.0
  - @infrabyx/contracts@1.111.0
  - @infrabyx/crypto@1.24.3

## 1.28.1

### Patch Changes

- 1f91abd: A migration says what an erased workspace leaves in the tables of this package. Off until the owner's yes (PR-LD-20, R1-D-674).
- Updated dependencies [33512bd]
- Updated dependencies [33512bd]
- Updated dependencies [cb115e1]
- Updated dependencies [cb115e1]
- Updated dependencies [2db5ac6]
- Updated dependencies [2db5ac6]
- Updated dependencies [f52be71]
- Updated dependencies [f52be71]
- Updated dependencies [1f91abd]
- Updated dependencies [1f91abd]
  - @infrabyx/contracts@1.110.0
  - @infrabyx/tenancy@1.58.0
  - @infrabyx/crypto@1.24.2

## 1.28.0

### Minor Changes

- 807403f: `ExportService.listOwn`: a person's own requests with their archive. `goldenArchive` takes `openSealed` (PR-LD-49).
- b4b7170: The look of a paper: face, text size, line spacing, one colour and a logo in `toPdf`, `toDocx` and `blocksToHtml`, a style sheet and typefaces for the page (PR-UDF-156, PR-LD-43). `renderPdf` with `keep: false` (PR-OH-45).

### Patch Changes

- Updated dependencies [2315067]
- Updated dependencies [807403f]
- Updated dependencies [228ab8b]
- Updated dependencies [b4b7170]
  - @infrabyx/tenancy@1.57.0
  - @infrabyx/contracts@1.109.0
  - @infrabyx/crypto@1.24.1

## 1.27.10

### Patch Changes

- Updated dependencies [5d59a4a]
- Updated dependencies [d9d7594]
- Updated dependencies [5d59a4a]
- Updated dependencies [5d59a4a]
- Updated dependencies [5a95d3c]
- Updated dependencies [5a95d3c]
- Updated dependencies [e51ce78]
- Updated dependencies [e51ce78]
  - @infrabyx/contracts@1.108.0
  - @infrabyx/tenancy@1.56.0
  - @infrabyx/crypto@1.24.0

## 1.27.9

### Patch Changes

- Updated dependencies [2bb7ef2]
- Updated dependencies [ce769e5]
- Updated dependencies [b7c5246]
- Updated dependencies [b7c5246]
- Updated dependencies [09a31b7]
  - @infrabyx/contracts@1.107.0
  - @infrabyx/crypto@1.23.0
  - @infrabyx/tenancy@1.55.0

## 1.27.8

### Patch Changes

- Updated dependencies [0cef664]
- Updated dependencies [d30125e]
- Updated dependencies [7d4254e]
- Updated dependencies [7d4254e]
- Updated dependencies [0cef664]
- Updated dependencies [0cef664]
  - @infrabyx/contracts@1.106.0
  - @infrabyx/tenancy@1.54.0
  - @infrabyx/crypto@1.22.19

## 1.27.7

### Patch Changes

- Updated dependencies [687f5d7]
- Updated dependencies [6547968]
  - @infrabyx/contracts@1.105.0
  - @infrabyx/tenancy@1.53.1
  - @infrabyx/crypto@1.22.18

## 1.27.6

### Patch Changes

- Updated dependencies [ed1c740]
- Updated dependencies [ed1c740]
- Updated dependencies [b67b921]
  - @infrabyx/contracts@1.104.0
  - @infrabyx/tenancy@1.53.0
  - @infrabyx/crypto@1.22.17

## 1.27.5

### Patch Changes

- Updated dependencies [8814f69]
  - @infrabyx/tenancy@1.52.0

## 1.27.4

### Patch Changes

- @infrabyx/tenancy@1.51.1

## 1.27.3

### Patch Changes

- Updated dependencies [1ffc49c]
  - @infrabyx/tenancy@1.51.0

## 1.27.2

### Patch Changes

- Updated dependencies [ca48272]
  - @infrabyx/contracts@1.103.0
  - @infrabyx/crypto@1.22.16
  - @infrabyx/tenancy@1.50.3

## 1.27.1

### Patch Changes

- Updated dependencies [c7b9e2b]
  - @infrabyx/contracts@1.102.1
  - @infrabyx/tenancy@1.50.2
  - @infrabyx/crypto@1.22.15

## 1.27.0

### Minor Changes

- a3b7c0c: `sealBundle` (PR-FBX-105): files a workspace keeps in STORAGE in one ZIP, with a manifest of their SHA-256 signed through KMS, stored write-once until a date the product names. The archive's offline verifier checks it. Guide §7me; R1-D-612.

### Patch Changes

- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
- Updated dependencies [a3b7c0c]
  - @infrabyx/contracts@1.102.0
  - @infrabyx/crypto@1.22.14
  - @infrabyx/tenancy@1.50.1

## 1.26.0

### Minor Changes

- f83bfb0: `PdfMarker` (PDF port, adapter `pdf-mark`; PR-UDF-139): `watermark` puts a line of text at the foot of every page and keeps a PDF/A a PDF/A; `toPdfA` converts through Gotenberg (`GotenbergDocgen.convertPdf`). `@infrabyx/export` gives the fonts (`pdfMarkPlan`). No new dependency. Guide §7md; R1-D-611.

### Patch Changes

- Updated dependencies [f83bfb0]
  - @infrabyx/contracts@1.101.0
  - @infrabyx/tenancy@1.50.0
  - @infrabyx/crypto@1.22.13

## 1.25.0

### Minor Changes

- 479bc70: `PurposeConsents` takes `noticeMakerRoles`, more roles that may draft a consent notice (Operations Hub PR-OH-30). The Hub's personas include two CRM administrators, a director, a register administrator and a data protection officer (PR-OH-34). The archive's README says to open the CSV files as text; the reference map is `REF-EXPORT-1.12` (PR-OH-37).

  export_map: REF-EXPORT-1.12

  **For customers:** the README of an archive now says to open its CSV files as text, because a value that starts with `=`, `+`, `-` or `@` may be read as a formula by a spreadsheet. The files themselves have not changed.

## 1.24.0

### Minor Changes

- e759552: Exports can open values a product keeps encrypted, carry the files its records keep, and run under a map of the product's own with its own askers and approvers (Operations Hub PR-OH-35, LawDocs PR-LD-25 and PR-LD-27).

  Run migration `export` 0007 before the new version starts. A map that uses none of this gives the same archive as before. An export that opens a sealed value needs a second person with a fresh second factor.

### Patch Changes

- Updated dependencies [e759552]
  - @infrabyx/contracts@1.100.0
  - @infrabyx/crypto@1.22.12
  - @infrabyx/tenancy@1.49.1

## 1.23.2

### Patch Changes

- Updated dependencies [2155455]
- Updated dependencies [2155455]
  - @infrabyx/contracts@1.99.0
  - @infrabyx/tenancy@1.49.0
  - @infrabyx/crypto@1.22.11

## 1.23.1

### Patch Changes

- Updated dependencies [2472e9e]
  - @infrabyx/contracts@1.98.0
  - @infrabyx/crypto@1.22.10
  - @infrabyx/tenancy@1.48.1

## 1.23.0

### Minor Changes

- d6fc8e3: `ui`: a zero in a stacked column draws and links nothing, the end labels of a line chart no longer overlap, and `ValidatedForm` takes `encType` (PR-FBX-109, PR-OH-36). `tenancy`: field encryption takes the seeds' tenants on the `local` KMS adapter (PR-OH-28). `export`: `readXlsx` reports formulas and merged ranges (PR-OH-31). Guide §7lt.

### Patch Changes

- Updated dependencies [d6fc8e3]
  - @infrabyx/tenancy@1.48.0

## 1.22.0

### Minor Changes

- 3238634: `ExportServiceOptions.personalWorkspace`: the only member of a workspace made for one person may make a full export without a second `ORG_OWNER`, by passing their own MFA step-up (at most 300 seconds old) to `request`. Off until a product gives the function; the platform checks the membership itself (PR-LD-21, R1-D-599; guide §7ls). The person is told by e-mail: `personalWorkspace.tell`, `notifySoleMemberExport` and the class `export.sole_member`.

### Patch Changes

- Updated dependencies [3238634]
  - @infrabyx/contracts@1.97.0
  - @infrabyx/crypto@1.22.9
  - @infrabyx/tenancy@1.47.1

## 1.21.14

### Patch Changes

- Updated dependencies [f90e14a]
  - @infrabyx/tenancy@1.47.0

## 1.21.13

### Patch Changes

- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
- Updated dependencies [cc44c63]
  - @infrabyx/contracts@1.96.0
  - @infrabyx/tenancy@1.46.0
  - @infrabyx/crypto@1.22.8

## 1.21.12

### Patch Changes

- Updated dependencies [abf3942]
  - @infrabyx/contracts@1.95.0
  - @infrabyx/crypto@1.22.7
  - @infrabyx/tenancy@1.45.2

## 1.21.11

### Patch Changes

- @infrabyx/tenancy@1.45.1

## 1.21.10

### Patch Changes

- Updated dependencies [5cc34c4]
- Updated dependencies [80b1db0]
  - @infrabyx/contracts@1.94.0
  - @infrabyx/tenancy@1.45.0
  - @infrabyx/crypto@1.22.6

## 1.21.9

### Patch Changes

- Updated dependencies [fb39de4]
  - @infrabyx/contracts@1.93.0
  - @infrabyx/crypto@1.22.5
  - @infrabyx/tenancy@1.44.1

## 1.21.8

### Patch Changes

- Updated dependencies [1b24281]
  - @infrabyx/tenancy@1.44.0
  - @infrabyx/contracts@1.92.0
  - @infrabyx/crypto@1.22.4

## 1.21.7

### Patch Changes

- Updated dependencies [9b562f4]
  - @infrabyx/contracts@1.91.1
  - @infrabyx/crypto@1.22.3
  - @infrabyx/tenancy@1.43.2

## 1.21.6

### Patch Changes

- Updated dependencies [e40a59c]
  - @infrabyx/contracts@1.91.0
  - @infrabyx/crypto@1.22.2
  - @infrabyx/tenancy@1.43.1

## 1.21.5

### Patch Changes

- Updated dependencies [5b2c685]
  - @infrabyx/tenancy@1.43.0
  - @infrabyx/contracts@1.90.0
  - @infrabyx/crypto@1.22.1

## 1.21.4

### Patch Changes

- Updated dependencies [860c06b]
- Updated dependencies [ff3ad79]
- Updated dependencies [5908443]
- Updated dependencies [c6de14b]
- Updated dependencies [f04db8d]
- Updated dependencies [a8b1a9b]
- Updated dependencies [081e3ab]
- Updated dependencies [3b36958]
- Updated dependencies [e602cba]
- Updated dependencies [3b36958]
- Updated dependencies [ff3ad79]
- Updated dependencies [909c96f]
- Updated dependencies [cf611ea]
- Updated dependencies [551b4f4]
  - @infrabyx/tenancy@1.42.0
  - @infrabyx/contracts@1.89.0
  - @infrabyx/crypto@1.22.0

## 1.21.3

### Patch Changes

- Updated dependencies [f2c33b4]
- Updated dependencies [bf4e9d4]
  - @infrabyx/contracts@1.88.0
  - @infrabyx/crypto@1.21.6
  - @infrabyx/tenancy@1.41.4

## 1.21.2

### Patch Changes

- Updated dependencies [3904728]
  - @infrabyx/tenancy@1.41.3

## 1.21.1

### Patch Changes

- Updated dependencies [f6cb4a5]
  - @infrabyx/tenancy@1.41.2

## 1.21.0

### Minor Changes

- 40ca52d: The clean-up jobs skip records your product holds (OperationsHub PR-OH-24 of 23 Dec, second part; R1-D-547; guide §7kf).

  - New optional `legalHoldCheck` on `ConsentPurge`, `CmsPurge`, `FeedbackSweep`, `TrustSweep`, `RunRetention` and `ExportService`. The job asks it just before each delete, in the same transaction, and keeps what it names. If it fails, nothing of that batch is deleted and the job fails.
  - `@infrabyx/contracts/legal-hold`: the `LegalHoldCheck` type and the list of record kinds.
  - `legalHoldCheckContractCases` in `testing`: run them against your own function.
  - Without the function every job deletes what it did before. No migration or setting. (`CmsPurge` no longer fails when another sweep has just taken everything that was due.)

### Patch Changes

- Updated dependencies [40ca52d]
  - @infrabyx/contracts@1.87.0
  - @infrabyx/crypto@1.21.5
  - @infrabyx/tenancy@1.41.1

## 1.20.0

### Minor Changes

- 189d97c: **Defect:** every archive stated "No record in this archive is under legal hold", whatever holds the product had (OperationsHub PR-OH-24 of 23 Dec; R1-D-546; guide §7ke).

  - An archive says so only when the product confirmed it. New option `legalHolds` on `ExportService`: it is asked once per archive which of its datasets hold a record under legal hold.
  - Without it, the README says that nothing was confirmed, and `legal_hold` in `export-manifest.csv` is blank instead of `N`.
  - When it throws, no archive is made and the step is retried.

  export_map: REF-EXPORT-1.11

### Patch Changes

- Updated dependencies [a4db9c6]
- Updated dependencies [8dc439d]
- Updated dependencies [189d97c]
  - @infrabyx/contracts@1.86.0
  - @infrabyx/tenancy@1.41.0
  - @infrabyx/crypto@1.21.4

## 1.19.8

### Patch Changes

- Updated dependencies [e5e8f9d]
  - @infrabyx/tenancy@1.40.0

## 1.19.7

### Patch Changes

- Updated dependencies [a4ef7cd]
  - @infrabyx/contracts@1.85.1
  - @infrabyx/crypto@1.21.3
  - @infrabyx/tenancy@1.39.10

## 1.19.6

### Patch Changes

- Updated dependencies [16f53c0]
  - @infrabyx/contracts@1.85.0
  - @infrabyx/crypto@1.21.2
  - @infrabyx/tenancy@1.39.9

## 1.19.5

### Patch Changes

- @infrabyx/tenancy@1.39.8

## 1.19.4

### Patch Changes

- Updated dependencies [808c93e]
  - @infrabyx/contracts@1.84.0
  - @infrabyx/tenancy@1.39.7
  - @infrabyx/crypto@1.21.1

## 1.19.3

### Patch Changes

- @infrabyx/tenancy@1.39.6

## 1.19.2

### Patch Changes

- Updated dependencies [036ab54]
- Updated dependencies [ce756f4]
  - @infrabyx/contracts@1.83.0
  - @infrabyx/crypto@1.21.0
  - @infrabyx/tenancy@1.39.5

## 1.19.1

### Patch Changes

- Updated dependencies [7184931]
  - @infrabyx/contracts@1.82.0
  - @infrabyx/tenancy@1.39.4
  - @infrabyx/crypto@1.20.9

## 1.19.0

### Minor Changes

- 85f75dc: The reference archive map is now `REF-EXPORT-1.10` (R1-D-495): a Work Inbox item's `maker_id`, `amount_minor` and
  `amount_currency` (`workflow/0012`, PR-FBX-994) join the `inbox_item` dataset, with their data classes (the amount
  CONFIDENTIAL). `REF_EXPORT_MAP_1_9` stays emitted for the 90-day dual run; the golden archives are regenerated.

  export_map: REF-EXPORT-1.10

  Customer note: a full-tenant archive now says who each Work Inbox item came from (as a person's id, as for the
  assignee) and the amount it carried, where it had one.

### Patch Changes

- Updated dependencies [85f75dc]
  - @infrabyx/contracts@1.81.0
  - @infrabyx/crypto@1.20.8
  - @infrabyx/tenancy@1.39.3

## 1.18.9

### Patch Changes

- Updated dependencies [a0cdf6d]
  - @infrabyx/contracts@1.80.0
  - @infrabyx/crypto@1.20.7
  - @infrabyx/tenancy@1.39.2

## 1.18.8

### Patch Changes

- Updated dependencies [570c90b]
  - @infrabyx/contracts@1.79.0
  - @infrabyx/crypto@1.20.6
  - @infrabyx/tenancy@1.39.1

## 1.18.7

### Patch Changes

- Updated dependencies [4da8649]
  - @infrabyx/contracts@1.78.0
  - @infrabyx/tenancy@1.39.0
  - @infrabyx/crypto@1.20.5

## 1.18.6

### Patch Changes

- Updated dependencies [6faf8d1]
  - @infrabyx/contracts@1.77.0
  - @infrabyx/crypto@1.20.4
  - @infrabyx/tenancy@1.38.2

## 1.18.5

### Patch Changes

- Updated dependencies [6f47464]
  - @infrabyx/contracts@1.76.0
  - @infrabyx/crypto@1.20.3
  - @infrabyx/tenancy@1.38.1

## 1.18.4

### Patch Changes

- Updated dependencies [67bca17]
  - @infrabyx/tenancy@1.38.0

## 1.18.3

### Patch Changes

- Updated dependencies [c877bb9]
  - @infrabyx/contracts@1.75.0
  - @infrabyx/crypto@1.20.2
  - @infrabyx/tenancy@1.37.6

## 1.18.2

### Patch Changes

- Updated dependencies [d054de1]
  - @infrabyx/contracts@1.74.0
  - @infrabyx/crypto@1.20.1
  - @infrabyx/tenancy@1.37.5

## 1.18.1

### Patch Changes

- Updated dependencies [489d9ae]
  - @infrabyx/crypto@1.20.0
  - @infrabyx/tenancy@1.37.4

## 1.18.0

### Minor Changes

- b625941: `readDocxTables`: the top-level tables of a `.docx`, read under the same bounded ZIP and XML limits as `readXlsx` (file, entries, part and total size, ratio, tables, rows, columns, cell text); macros, ActiveX, DOCTYPE and entities refused (PR-FBX-68, PR-UDF-096; R1-D-449).

### Patch Changes

- Updated dependencies [2826a50]
  - @infrabyx/contracts@1.73.0
  - @infrabyx/crypto@1.19.1
  - @infrabyx/tenancy@1.37.3

## 1.17.0

### Minor Changes

- 3c406af: PR-FBX-72 (C-33): a register column may say it `identifies` a person or a party, and `registerExportExternal` writes a keyed pseudonym (HMAC-SHA-256 through `KmsPort.mac` under the tenant's MAC key, 128 bits) in its place for a file that leaves the tenant; a REGULATED column without `identifies` is refused (IPB-EXP-004, `export_unmasked`). The crypto registry records the new use.
- fde31a3: Folder profiles, restricted folders, delivery to a tenant's storage and archive retention (PR-FBX-903; R1-D-441, R1-D-443). `export`: `defineFolderProfile` and `PLATFORM_REFERENCE_V1`; restricted folders (`hr`, `legal`, `collections`) asked through `submit` by a holder of `FN:EXPORT_RESTRICTED_<CLASS>`, approved by another holder or an ORG_OWNER, sealed with AES-256-GCM under a fresh data key wrapped by the tenant's KMS key; `requestKeyRelease`, `decideKeyRelease` and `releaseKey` (once, to the requester); `registerTarget`, `decideTarget`, `activateTarget`, `disableTarget`, `listTargets`; `destination: { targetId }`, `deliverArchive`, `decideDelivery`, `completeDelivery`, `getDelivery`; options `profile`, `kms`, `restrictedKeyId`, `storageTargets`, `archiveRetentionDays`; map `REF-EXPORT-1.9`, whose verifier opens a restricted folder with `--key` and `--out`; migration `0006_targets_restricted.sql`. `contracts`: KMS purpose `export`; `RESTRICTED_FOLDER_CLASSES` and `restricted_folders` in the archive manifest; `IPB-EXP-013` to `IPB-EXP-015`. `config`: `dat.export.archive_retention_days` (TENANT, 7 to 3,650, default 30).

  export_map: REF-EXPORT-1.9

  Customer note: an archive may now hold restricted folders (HR, legal, collections), each sealed so that only the person
  who asked for it can open it, with a key released once after another person approves. The offline verifier opens one
  with `--key` and `--out`. Archives can also be delivered to your own storage once it is registered and approved.

### Patch Changes

- Updated dependencies [a6db6d4]
- Updated dependencies [3c406af]
- Updated dependencies [fde31a3]
- Updated dependencies [8764b18]
  - @infrabyx/contracts@1.72.0
  - @infrabyx/crypto@1.19.0
  - @infrabyx/tenancy@1.37.2

## 1.16.0

### Minor Changes

- 2a4205b: Batch 4a (PR-FBX-65; R1-D-439): derived register columns. `regcalc`: cell expressions (`parseCellExpr`,
  `evalCellExpr`, `cellExprRefs`, `CellDate`, `CellError`, `CELL_FUNCTIONS`), the filed templates' own subset of Excel
  with blanks, dates and Excel's errors. `contracts`: `RegisterColumn.derived` and the `derived_given`, `derived_error` and
  `derived_invalid` row problems. `registers`: `deriveRow`, `checkDerived`, `registerDeriver`, `dateIn`, and
  `RegisterStoreOptions.derive` (calendar, constants, time zone); `create` and `correct` compute every derived column and
  refuse a given one. `export`: `registerExport`'s `derive` option, so an export recomputes each row.

### Patch Changes

- Updated dependencies [2a4205b]
- Updated dependencies [2a4205b]
  - @infrabyx/contracts@1.71.0
  - @infrabyx/crypto@1.18.1
  - @infrabyx/tenancy@1.37.1

## 1.15.1

### Patch Changes

- Updated dependencies [ebb5977]
  - @infrabyx/contracts@1.70.0
  - @infrabyx/crypto@1.18.0
  - @infrabyx/tenancy@1.37.0

## 1.15.0

### Minor Changes

- 81e2ebb: PR-FBX-913 (R1-D-435): export jobs as of an instant, daily and weekly incremental archives with
  `changes/` and `reversals/` and a chain check (`verify.mjs --chain`, `infrabyx-export verify --chain`),
  resumable job states with per-part retries, a second ORG_OWNER with an MFA step-up for every
  full-tenant export, and single-use download links. Archive standard 1.1; error codes `IPB-EXP-007`
  to `IPB-EXP-012`; migrations `export` 0004 and 0005.

  export_map: REF-EXPORT-1.8

  Customer note: archives now state the instant they are as of (`as_of`) beside the time they were
  taken (`snapshot_at`), and may be daily or weekly incrementals that list what changed since the
  previous archive. Every archive still opens with the same folders and verifies offline; a full
  export of your whole organisation now needs a second owner's approval.

### Patch Changes

- Updated dependencies [81e2ebb]
  - @infrabyx/contracts@1.69.0
  - @infrabyx/crypto@1.17.3
  - @infrabyx/tenancy@1.36.3

## 1.14.4

### Patch Changes

- Updated dependencies [840df1b]
- Updated dependencies [1dfa3be]
  - @infrabyx/contracts@1.68.0
  - @infrabyx/crypto@1.17.2
  - @infrabyx/tenancy@1.36.2

## 1.14.3

### Patch Changes

- Updated dependencies [81fe197]
  - @infrabyx/contracts@1.67.0
  - @infrabyx/crypto@1.17.1
  - @infrabyx/tenancy@1.36.1

## 1.14.2

### Patch Changes

- Updated dependencies [591cfb0]
- Updated dependencies [6777f9d]
- Updated dependencies [6777f9d]
- Updated dependencies [71610a8]
- Updated dependencies [71610a8]
  - @infrabyx/tenancy@1.36.0
  - @infrabyx/contracts@1.66.0
  - @infrabyx/crypto@1.17.0

## 1.14.1

### Patch Changes

- Updated dependencies [9796037]
- Updated dependencies [b7c2ea6]
  - @infrabyx/contracts@1.65.0
  - @infrabyx/tenancy@1.35.0
  - @infrabyx/crypto@1.16.4

## 1.14.0

### Minor Changes

- a21426e: Running headers and footers in the PDF export (ComplyCl PR-LDC-72; R1-D-391; guide §7gv). `toPdf` and `renderPdf` take `header` and `footer` (`left`, `center`, `right`, with `{page}` and `{pages}`); a `pageBreak` may change them for the pages it starts. Tagged output marks them as pagination artifacts; `blocksToHtml` writes them as CSS page-margin boxes of named pages for DOCGEN. Without them the output is unchanged.

## 1.13.4

### Patch Changes

- Updated dependencies [842d745]
  - @infrabyx/tenancy@1.34.3

## 1.13.3

### Patch Changes

- Updated dependencies [436b854]
  - @infrabyx/contracts@1.64.0
  - @infrabyx/crypto@1.16.3
  - @infrabyx/tenancy@1.34.2

## 1.13.2

### Patch Changes

- Updated dependencies [96abda0]
  - @infrabyx/contracts@1.63.0
  - @infrabyx/crypto@1.16.2
  - @infrabyx/tenancy@1.34.1

## 1.13.1

### Patch Changes

- Updated dependencies [3a935df]
- Updated dependencies [3a935df]
  - @infrabyx/contracts@1.62.0
  - @infrabyx/tenancy@1.34.0
  - @infrabyx/crypto@1.16.1

## 1.13.0

### Minor Changes

- 6787371: ADR-0017's transition release (Node.js 24.22.3; owner answer #239): `engines.node` widens to `"24.22.1 || 24.22.3"`, so a product installs on either version with `engine-strict` while it moves to 24.22.3 (guide §7gm). Nothing else changes for this package unless its own entry says so.

### Patch Changes

- Updated dependencies [6787371]
- Updated dependencies [6787371]
- Updated dependencies [6787371]
  - @infrabyx/contracts@1.61.0
  - @infrabyx/crypto@1.16.0
  - @infrabyx/tenancy@1.33.0

## 1.12.6

### Patch Changes

- Updated dependencies [a95c492]
  - @infrabyx/tenancy@1.32.0

## 1.12.5

### Patch Changes

- Updated dependencies [443b02c]
  - @infrabyx/contracts@1.60.0
  - @infrabyx/crypto@1.15.12
  - @infrabyx/tenancy@1.31.4

## 1.12.4

### Patch Changes

- Updated dependencies [42557f7]
  - @infrabyx/tenancy@1.31.3

## 1.12.3

### Patch Changes

- Updated dependencies [15de6fb]
  - @infrabyx/contracts@1.59.0
  - @infrabyx/crypto@1.15.11
  - @infrabyx/tenancy@1.31.2

## 1.12.2

### Patch Changes

- Updated dependencies [7f5a2c3]
  - @infrabyx/contracts@1.58.0
  - @infrabyx/crypto@1.15.10
  - @infrabyx/tenancy@1.31.1

## 1.12.1

### Patch Changes

- Updated dependencies [8c31007]
- Updated dependencies [8393ebf]
  - @infrabyx/contracts@1.57.0
  - @infrabyx/tenancy@1.31.0
  - @infrabyx/crypto@1.15.9

## 1.12.0

### Minor Changes

- fa389d6: `registerExport(definition, rows, format)` writes a register as xlsx, csv, pdf or ods from its `RegisterDefinition`, with every row checked first and the filed labels as headers (CSV formula-neutralised; an AutoFilter on xlsx only). `registerPdfDocument` gives the PDF model for `renderPdf` when rows hold Indic text, which the in-process PDF refuses (templates item (a), part 1; R1-D-322; guide §7fm).

### Patch Changes

- Updated dependencies [fa389d6]
  - @infrabyx/contracts@1.56.0
  - @infrabyx/crypto@1.15.8
  - @infrabyx/tenancy@1.30.4

## 1.11.0

### Minor Changes

- 52aed82: `toOds(sheets, options)` and `toOdt(document, options)` (regulatory templates plan §7, item (b); R1-D-313): OpenDocument 1.3 spreadsheets from the `toXlsx` sheet model and text documents from the `toDocx` block model, with no dependency. Values are checked as `toXlsx` checks them, strings are formula-neutralised, and tabs, line breaks and runs of spaces survive. The header is bold and frozen, column widths are kept, and `mimetype` is the first entry, stored. A `toXlsx` feature an ODS cannot carry (validations, protection, frozen columns, AutoFilter, fills, row layout, page set-up, conditional formats, formula cells, named ranges) is refused `ods_unsupported`, never dropped. `writeZip` gains an opt-in `firstStored`; existing archives keep their bytes.

## 1.10.12

### Patch Changes

- Updated dependencies [bdd282a]
  - @infrabyx/contracts@1.55.0
  - @infrabyx/crypto@1.15.7
  - @infrabyx/tenancy@1.30.3

## 1.10.11

### Patch Changes

- Updated dependencies [4e319d1]
  - @infrabyx/contracts@1.54.0
  - @infrabyx/tenancy@1.30.2
  - @infrabyx/crypto@1.15.6

## 1.10.10

### Patch Changes

- Updated dependencies [f4f525b]
  - @infrabyx/contracts@1.53.0
  - @infrabyx/crypto@1.15.5
  - @infrabyx/tenancy@1.30.1

## 1.10.9

### Patch Changes

- Updated dependencies [591ff53]
  - @infrabyx/tenancy@1.30.0

## 1.10.8

### Patch Changes

- Updated dependencies [95acbf9]
  - @infrabyx/contracts@1.52.0
  - @infrabyx/crypto@1.15.4
  - @infrabyx/tenancy@1.29.1

## 1.10.7

### Patch Changes

- Updated dependencies [c07aefe]
  - @infrabyx/tenancy@1.29.0

## 1.10.6

### Patch Changes

- Updated dependencies [fc9e98c]
  - @infrabyx/tenancy@1.28.0
  - @infrabyx/contracts@1.51.0
  - @infrabyx/crypto@1.15.3

## 1.10.5

### Patch Changes

- Updated dependencies [061f0d4]
  - @infrabyx/tenancy@1.27.0

## 1.10.4

### Patch Changes

- Updated dependencies [613e0e0]
- Updated dependencies [90ffc18]
- Updated dependencies [9abffba]
  - @infrabyx/tenancy@1.26.0
  - @infrabyx/contracts@1.50.0
  - @infrabyx/crypto@1.15.2

## 1.10.3

### Patch Changes

- Updated dependencies [a37e9fe]
- Updated dependencies [4fbcf73]
  - @infrabyx/tenancy@1.25.0
  - @infrabyx/contracts@1.49.0
  - @infrabyx/crypto@1.15.1

## 1.10.2

### Patch Changes

- Updated dependencies [e98dfeb]
- Updated dependencies [24c16c4]
- Updated dependencies [5fc6afe]
- Updated dependencies [daa13b9]
  - @infrabyx/crypto@1.15.0
  - @infrabyx/contracts@1.48.0
  - @infrabyx/tenancy@1.24.1

## 1.10.1

### Patch Changes

- Updated dependencies [5ee71f6]
- Updated dependencies [cb859aa]
  - @infrabyx/contracts@1.47.0
  - @infrabyx/tenancy@1.24.0
  - @infrabyx/crypto@1.14.1

## 1.10.0

### Minor Changes

- f88fc05: `export-map-gate` (R1-D-263, owner note of 21 Nov 2026): a TypeScript source file of the export package now triggers the gate only when an archive can depend on it, that is, when it is one of `ARCHIVE_ROOTS` (`archive.ts`, `service.ts`, `snapshot.ts`, `maps.ts`, `golden.ts`) or reached from them by relative imports (`archiveModules`). A read-only reader that no archive module imports, such as `pdf-id.ts`, no longer needs the `export:unchanged` label. Maps, the verifier, migrations, a mapped table changed in any migration, and any non-TypeScript file under `src/` trigger as before; a dynamic `import(` in a reached module, or a file that cannot be read, falls back to the old rule (every source file triggers).
- 3b5b055: `pdfIdentification(bytes, { maxBytes? })` and `pdfUaClaimed(bytes)` (Udofin PR-UDF-077, R1-D-259): the PDF/A (`pdfaid:part`, `conformance`) and PDF/UA (`pdfuaid:part`) identification a PDF **claims** in its catalog's XMP metadata; not a validation (veraPDF says whether a file conforms). A bounded reader, not a parser: the file is capped (64 MiB by default; over it `too_large`), the catalog is the last top-level one or one inside an object stream (FlateDecode, at most 64 streams, each inflated to at most 4 MiB), its `/Metadata` stream is read uncompressed or FlateDecode only, and the XMP is matched by namespace (any prefix, element or attribute form). Metadata of pages, images or fonts never counts; anything missing, malformed or over a limit is no claim (`{}`). `toPdf`'s PDF/A-2b output reads as `{ pdfa: { part: 2, conformance: "B" } }`, with `pdfua: { part: 1 }` under `pdfua: true`.

### Patch Changes

- Updated dependencies [5aba118]
- Updated dependencies [2a0ea72]
- Updated dependencies [21a2bc4]
- Updated dependencies [ef3adc2]
- Updated dependencies [01f9313]
- Updated dependencies [200a8a4]
  - @infrabyx/contracts@1.46.0
  - @infrabyx/crypto@1.14.0
  - @infrabyx/tenancy@1.23.1

## 1.9.1

### Patch Changes

- Updated dependencies [75cbd9a]
- Updated dependencies [beca045]
- Updated dependencies [5b1257d]
- Updated dependencies [199c930]
- Updated dependencies [27057c2]
- Updated dependencies [a107b8d]
- Updated dependencies [a702fdc]
- Updated dependencies [f3293a2]
  - @infrabyx/contracts@1.45.0
  - @infrabyx/crypto@1.13.0
  - @infrabyx/tenancy@1.23.0

## 1.9.0

### Minor Changes

- 966d394: PDF/A-2b from `toPdf` (PR-FBX-52, R1-D-248), opt-in: `toPdf(doc, { created, pdfa: "2b", lang })` writes an XMP metadata stream (pdfaid part 2, conformance B; `xmp:CreateDate`, `ModifyDate` and `MetadataDate` from `created`, never the clock; `xmpMM:DocumentID` and `InstanceID` from the same content digest as /ID), /ModDate equal to /CreationDate, an sRGB output intent with the bundled CC0 profile (`icc/`), printable link annotations with a description, and a tagged structure for IPB-06-26 (/Lang, /MarkInfo, a structure tree of H1 to H6, P, L/LI/Lbl/LBody, Table/THead/TBody/TR/TH (column scope)/TD and Link with marked content; rules and repeated table headers are artifacts). `pdfua: true` also claims PDF/UA-1, for a titled document whose headings start at H1 and skip no level (`block_invalid` otherwise). The same blocks, options and `created` give the same bytes, in any process; veraPDF 1.30.3 passes PDF/A-2b and PDF/UA-1 in the integration suite. Without `pdfa` the output is byte-identical to 1.8.5 (`lang` is read only with `pdfa`). New refusal `pdfa_invalid` (an unknown `pdfa`, a bad `lang`, `pdfua` without `pdfa`). `renderPdf` passes `pdfa` and `lang` to the in-process path; `PDF_LANG_TAG` is exported.

### Patch Changes

- Updated dependencies [d4636a3]
- Updated dependencies [ae319d5]
- Updated dependencies [98a1d62]
- Updated dependencies [461fe2c]
  - @infrabyx/contracts@1.44.0
  - @infrabyx/crypto@1.12.0
  - @infrabyx/tenancy@1.22.2

## 1.8.6

### Patch Changes

- Updated dependencies [648c511]
- Updated dependencies [9be2fc7]
- Updated dependencies [f0edee3]
- Updated dependencies [2d2729b]
  - @infrabyx/crypto@1.11.0
  - @infrabyx/contracts@1.43.0
  - @infrabyx/tenancy@1.22.1

## 1.8.5

### Patch Changes

- Updated dependencies [206b3c1]
- Updated dependencies [2cb5b3f]
- Updated dependencies [a38f921]
- Updated dependencies [f62dcaa]
- Updated dependencies [dbb08e6]
  - @infrabyx/tenancy@1.22.0
  - @infrabyx/contracts@1.42.0
  - @infrabyx/crypto@1.10.0

## 1.8.4

### Patch Changes

- Updated dependencies [98c9416]
  - @infrabyx/contracts@1.41.0
  - @infrabyx/crypto@1.9.2
  - @infrabyx/tenancy@1.21.4

## 1.8.3

### Patch Changes

- Updated dependencies [053e16a]
- Updated dependencies [ce8ca22]
- Updated dependencies [b135555]
- Updated dependencies [48810fd]
- Updated dependencies [1ffb012]
  - @infrabyx/contracts@1.40.0
  - @infrabyx/crypto@1.9.1
  - @infrabyx/tenancy@1.21.3

## 1.8.2

### Patch Changes

- Updated dependencies [5fd012a]
- Updated dependencies [3b57c29]
- Updated dependencies [4d509e6]
  - @infrabyx/contracts@1.39.0
  - @infrabyx/crypto@1.9.0
  - @infrabyx/tenancy@1.21.2

## 1.8.1

### Patch Changes

- Updated dependencies [3c4b588]
  - @infrabyx/contracts@1.38.0
  - @infrabyx/crypto@1.8.0
  - @infrabyx/tenancy@1.21.1

## 1.8.0

### Minor Changes

- 8356473: The `toXlsx` layout options (LawDocsComply PR-LDC-52; R1-D-207), with no dependency. `XlsxSheet.freezeColumns` (the first n columns frozen beside the header row), `autoFilter` (over the header and data rows, with Excel's hidden `_xlnm._FilterDatabase`), `rowLayout` (per data row: `outlineLevel` 0 to 7 and a `fill`) and `outlineSummary` (`below` or `above`), `headerFill`, `XlsxColumn.fill` (a row fill wins), `page` (`paper` A4, A3, letter or legal; `orientation`; `fitToWidth`; `repeatHeader`, written as `_xlnm.Print_Titles`; `printArea`, a range or `true`, as `_xlnm.Print_Area`) and `conditionalFormats` (typed rules only: `column` by key or header, `when` a comparison, `between` / `notBetween`, `containsText`, `blank` / `notBlank`, with values typed as the column and `{ today: n }` on date columns; `style` a fill, font colour or bold; `wholeRow`, `stopIfTrue`; the writer builds each expression). Formula cells: `xlsxFormula(formula, { result? })` returns a frozen `XlsxFormula` that a cell of any column may hold; only a value it made counts (`isXlsxFormula`, by identity), so a string or a look-alike object from data is never a formula. A formula is 1 to 8 192 characters with no leading `=`, and outside its string literals holds no `[`, `]` or `|` and calls none of `XLSX_BLOCKED_FUNCTIONS` (`WEBSERVICE`, `IMAGE`, `HYPERLINK`, `RTD`, `CALL`, `REGISTER`, `REGISTER.ID`, `EXEC`, `STOCKHISTORY`, `INFO`, `CELL`); its `result`, of the column's type, is the cached value, and a workbook with a formula asks Excel to recalculate on load. New refusal reasons `layout_invalid`, `conditional_format_invalid` and `formula_invalid`. String cells keep `neutraliseFormula`, and a workbook that uses none of this is byte-for-byte as before.

### Patch Changes

- Updated dependencies [82dc7ef]
- Updated dependencies [1cdbf0f]
- Updated dependencies [2f9d3f8]
- Updated dependencies [b0e0b72]
- Updated dependencies [1cdbf0f]
- Updated dependencies [9e626ef]
- Updated dependencies [aac1c2c]
- Updated dependencies [62dc1eb]
- Updated dependencies [d58d5f0]
- Updated dependencies [dbaecff]
- Updated dependencies [80a843a]
- Updated dependencies [1cdbf0f]
- Updated dependencies [ff2a74b]
- Updated dependencies [d35f7e9]
  - @infrabyx/contracts@1.37.0
  - @infrabyx/tenancy@1.21.0
  - @infrabyx/crypto@1.7.0

## 1.7.7

### Patch Changes

- Updated dependencies [4af2688]
- Updated dependencies [955cc67]
  - @infrabyx/contracts@1.36.0
  - @infrabyx/crypto@1.6.2
  - @infrabyx/tenancy@1.20.7

## 1.7.6

### Patch Changes

- Updated dependencies [a6929eb]
  - @infrabyx/contracts@1.35.0
  - @infrabyx/crypto@1.6.1
  - @infrabyx/tenancy@1.20.6

## 1.7.5

### Patch Changes

- Updated dependencies [3e69471]
- Updated dependencies [3e69471]
  - @infrabyx/contracts@1.34.0
  - @infrabyx/crypto@1.6.0
  - @infrabyx/tenancy@1.20.5

## 1.7.4

### Patch Changes

- Updated dependencies [34f5e49]
  - @infrabyx/contracts@1.33.0
  - @infrabyx/tenancy@1.20.4
  - @infrabyx/crypto@1.5.18

## 1.7.3

### Patch Changes

- Updated dependencies [6bb68c1]
  - @infrabyx/contracts@1.32.0
  - @infrabyx/tenancy@1.20.3
  - @infrabyx/crypto@1.5.17

## 1.7.2

### Patch Changes

- Updated dependencies [32097cb]
  - @infrabyx/contracts@1.31.0
  - @infrabyx/crypto@1.5.16
  - @infrabyx/tenancy@1.20.2

## 1.7.1

### Patch Changes

- Updated dependencies [c79fef5]
  - @infrabyx/contracts@1.30.0
  - @infrabyx/crypto@1.5.15
  - @infrabyx/tenancy@1.20.1

## 1.7.0

### Minor Changes

- 1089dc7: `toPdf` draws the Arrows block (U+2190 to U+21FF) from a bundled Noto Sans Math subset, glyph by glyph where Noto Sans has none (PR-LDC-36). The font is embedded only when used; a document without arrows is unchanged byte for byte.
- 1089dc7: `REF-EXPORT-1.7` (R1-D-163): approval requests carry their ordered `levels` and approval decisions their `level` (`tenancy/0023`, #125). `REF-EXPORT-1.6` stays exported beside it for the 90-day dual run (`REF_EXPORT_MAP_1_6`); the golden archive is `golden/REF-EXPORT-1.7`.

  Customer note: approval requests gain `levels` and approval decisions gain `level`; every other file is unchanged.

  export_map: REF-EXPORT-1.7

- 1089dc7: `toXlsx` workbook forms (PR-LDC-31 writer, M81): column `width`, typed data validations (`list` of values or of a named range, `whole`, `decimal`, `date`, `textLength`, with prompt and error messages), workbook `namedRanges`, and sheet `protection` as lock flags with `editable` columns, never a password. A workbook that uses none of these is unchanged byte for byte.
- 1089dc7: `readXlsx` and `xlsxRecords`: a bounded, dependency-free XLSX reader for untrusted uploads (PR-LDC-31 reader). It checks the ZIP container's sizes, counts and ratios before inflating, caps every inflate at its declared size, refuses a DOCTYPE, entities and macro projects, and limits sheets, rows, columns and cell length. It returns values only (cached formula results, dates as ISO strings).

### Patch Changes

- 1089dc7: The export map gate reads every column of a multi-column `ALTER TABLE` (`add column a …, add column b …`, `add` without `column`, `if exists`, quoted names), so map fields on later columns are no longer reported as missing (PR-LDC-61).
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
- Updated dependencies [1089dc7]
  - @infrabyx/contracts@1.29.0
  - @infrabyx/tenancy@1.20.0
  - @infrabyx/crypto@1.5.14

## 1.6.0

### Minor Changes

- 15be78b: `toPdf` draws the Arrows block (U+2190 to U+21FF) from a bundled Noto Sans Math subset, glyph by glyph where Noto Sans has none (PR-LDC-36). The font is embedded only when used; a document without arrows is unchanged byte for byte.
- 15be78b: `REF-EXPORT-1.6` (R1-D-161): the audit trail carries each entry's `business_ids` (`audit/0010`), which the ledger chain hashes when set, and the offline verifier hashes them too; approval requests carry their `cancel_reason` (`tenancy/0022`). `REF-EXPORT-1.5` stays exported beside it for the 90-day dual run (`REF_EXPORT_MAP_1_5`); the golden archive is `golden/REF-EXPORT-1.6`.

  Customer note: audit-trail lines gain `business_ids` and approval requests gain `cancel_reason`; every other file is unchanged, and archives with business ids now verify offline.

  export_map: REF-EXPORT-1.6

- 15be78b: `toXlsx` workbook forms (PR-LDC-31 writer, M81): column `width`, typed data validations (`list` of values or of a named range, `whole`, `decimal`, `date`, `textLength`, with prompt and error messages), workbook `namedRanges`, and sheet `protection` as lock flags with `editable` columns, never a password. A workbook that uses none of these is unchanged byte for byte.

### Patch Changes

- 15be78b: The export map gate reads every column of a multi-column `ALTER TABLE` (`add column a …, add column b …`, `add` without `column`, `if exists`, quoted names), so map fields on later columns are no longer reported as missing (PR-LDC-61).
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
- Updated dependencies [15be78b]
  - @infrabyx/contracts@1.28.0
  - @infrabyx/tenancy@1.19.0
  - @infrabyx/crypto@1.5.13

## 1.5.5

### Patch Changes

- Updated dependencies [043a348]
- Updated dependencies [043a348]
- Updated dependencies [043a348]
  - @infrabyx/contracts@1.27.0
  - @infrabyx/crypto@1.5.12
  - @infrabyx/tenancy@1.18.2

## 1.5.4

### Patch Changes

- 0aa0f1d: Register `export.outbox` for the outbox relay (`export` migration `register_outbox`; LawDocsComply PR-LDC-35, R1-D-112). The outbox was never registered, so `OutboxRelay` neither found nor delivered its events; run `infrabyx-migrate` and the next relay pass delivers the backlog.
- Updated dependencies [0aa0f1d]
- Updated dependencies [0aa0f1d]
  - @infrabyx/tenancy@1.18.1
  - @infrabyx/contracts@1.26.0
  - @infrabyx/crypto@1.5.11

## 1.5.3

### Patch Changes

- Updated dependencies [496180e]
  - @infrabyx/contracts@1.25.0
  - @infrabyx/tenancy@1.18.0
  - @infrabyx/crypto@1.5.10

## 1.5.2

### Patch Changes

- Updated dependencies [e86dedf]
  - @infrabyx/tenancy@1.17.0
  - @infrabyx/contracts@1.24.0
  - @infrabyx/crypto@1.5.9

## 1.5.1

### Patch Changes

- @infrabyx/tenancy@1.16.1

## 1.5.0

### Minor Changes

- 67be297: PDF: the rupee sign, and Indic text through DOCGEN (OWNER-QUESTIONS #117, R1-D-96). `toPdf` now embeds Noto Sans (Regular, Bold, Italic, Bold Italic; SIL OFL 1.1, subset once and shipped in `fonts/`, provenance in `fonts/FONTS.md`) as CIDFontType2 fonts with a ToUnicode map, in place of the standard Helvetica: Latin (Basic, Latin-1, Extended-A), the usual punctuation, the euro and the rupee sign (U+20B9). Text in an Indic script is refused with `shaping_required` (other characters the fonts lack: `char_unsupported`); never replaced. `renderPdf(doc, { docgen, lang, outputPrefix })` routes a document with Indic text to the DOCGEN port's `renderHtml` (Gotenberg's Chromium shapes it) and renders the rest in process; `blocksToHtml(doc, { lang })` writes the same blocks as a self-contained HTML page that fetches nothing; `pdfNeedsShaping(doc)` tells which path applies.

### Patch Changes

- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
- Updated dependencies [67be297]
  - @infrabyx/contracts@1.23.0
  - @infrabyx/tenancy@1.16.0
  - @infrabyx/crypto@1.5.8

## 1.4.0

### Minor Changes

- 3c9bb25: PDF export (PR-LDC-28; dependency review `docs/phases/R1-pdf-dependency-review.md`, R1-D-95): `toPdf(doc, { creator, created, maxBytes })` renders the `toDocx` block model (headings, paragraphs with bold, italic, underline and https links, bullet and numbered lists with one nested level, tables with a header row repeated on each page, page breaks) as a PDF 1.7 file, A4, with no new dependency. Text is set in the standard Helvetica fonts with WinAnsiEncoding (no font embedded); a character outside WinAnsi, such as the rupee sign or Indic script, is refused with `char_unsupported`, never replaced. No JavaScript, forms, attachments or actions other than https link annotations; the same input and `created` time give the same bytes.
- 3c9bb25: `REF-EXPORT-1.5` (R1-D-95, OWNER-QUESTIONS #110): the tenant export carries the setting change history, `01 Data/setting_change.csv` and `.jsonl` (from `config.setting_change`: who changed which setting at which scope, when, from what to what, and the approval request). `REF-EXPORT-1.4` stays exported beside it for the 90-day dual run (`REF_EXPORT_MAP_1_4`); the golden archive is `golden/REF-EXPORT-1.5`.

  Customer note: archives gain `01 Data/setting_change.csv` and `.jsonl`, the history of setting changes; every existing file is unchanged.

  export_map: REF-EXPORT-1.5

### Patch Changes

- Updated dependencies [3c9bb25]
- Updated dependencies [3c9bb25]
  - @infrabyx/tenancy@1.15.0
  - @infrabyx/contracts@1.22.0
  - @infrabyx/crypto@1.5.7

## 1.3.1

### Patch Changes

- Updated dependencies [bc2c301]
  - @infrabyx/tenancy@1.14.1

## 1.3.0

### Minor Changes

- 1dda4b2: XLSX and DOCX writers over the package's own ZIP writer, with no new dependency (R1-plan M59; PR-LDC-28). `toXlsx(sheets, { created?, title?, creator?, maxBytes? })` writes a SpreadsheetML workbook: typed columns (`string`, `number`, `integer`, `boolean`, `date`, `datetime`), inline strings with formula injection neutralised (`neutraliseFormula`: a leading `=`, `+`, `-`, `@`, tab or CR gets an apostrophe), never a formula cell, finite numbers only, dates as Excel serials (UTC), a bold frozen header, Excel's sheet-name rules, and refusals past 1 048 576 rows, 16 384 columns, 32 767 characters a cell or the byte cap (64 MiB uncompressed by default). `toDocx({ title?, blocks }, { created?, creator?, maxBytes? })` renders headings 1 to 6, paragraphs of bold, italic, underlined and https-hyperlink runs, bullet and numbered lists with one nested level, plain-text tables and page breaks; no macros, fields or images. Both escape all text, drop characters invalid in XML 1.0, refuse with `OfficeExportError` (`reason`), and give the same bytes for the same input and `created` time. `toCsv` takes an optional `{ neutraliseFormulas: true }` for spreadsheet-bound CSV (off by default, so archive datasets are unchanged). PDF follows in wave 7.

### Patch Changes

- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
- Updated dependencies [1dda4b2]
  - @infrabyx/tenancy@1.14.0
  - @infrabyx/contracts@1.21.0
  - @infrabyx/crypto@1.5.6

## 1.2.7

### Patch Changes

- Updated dependencies [b8c1f2c]
- Updated dependencies [b8c1f2c]
  - @infrabyx/contracts@1.20.0
  - @infrabyx/tenancy@1.13.0
  - @infrabyx/crypto@1.5.5

## 1.2.6

### Patch Changes

- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
- Updated dependencies [c8b8f88]
  - @infrabyx/tenancy@1.12.0
  - @infrabyx/contracts@1.19.0
  - @infrabyx/crypto@1.5.4

## 1.2.5

### Patch Changes

- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
- Updated dependencies [9c368c7]
  - @infrabyx/tenancy@1.11.0
  - @infrabyx/contracts@1.18.0
  - @infrabyx/crypto@1.5.3

## 1.2.4

### Patch Changes

- Updated dependencies [714ad01]
  - @infrabyx/contracts@1.17.0
  - @infrabyx/crypto@1.5.2
  - @infrabyx/tenancy@1.10.1

## 1.2.3

### Patch Changes

- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
- Updated dependencies [b3edda2]
  - @infrabyx/tenancy@1.10.0
  - @infrabyx/contracts@1.16.0
  - @infrabyx/crypto@1.5.1

## 1.2.2

### Patch Changes

- @infrabyx/tenancy@1.9.2

## 1.2.1

### Patch Changes

- Updated dependencies [2a95100]
  - @infrabyx/crypto@1.5.0
  - @infrabyx/tenancy@1.9.1

## 1.2.0

### Minor Changes

- bdcdbe4: Reference export map `REF-EXPORT-1.4` (R1-D-58, Finbyx PR-FBX-32). The audit trail (`audit_event`) gains the ledger's `lane` and `lane_seq` (`audit/0006`), which the chain hashes when set. The archive's `verify.mjs` verifies the trail lane by lane: it reads every monthly file first, then follows each lane in `seq` order, so an exported laned chain verifies offline. A minor bump, because fields are only added. `REF-EXPORT-1.3` stays registered as `REF_EXPORT_MAP_1_3` for the dual run. In golden archives, `seq`, `lane` and `lane_seq` are normalised (now run-time values), and the golden archive is regenerated as `golden/REF-EXPORT-1.4`.

  export_map: REF-EXPORT-1.4

## 1.1.6

### Patch Changes

- Updated dependencies [7910610]
- Updated dependencies [1b99d7a]
- Updated dependencies [c83e9e0]
- Updated dependencies [af2ae98]
- Updated dependencies [c4117e4]
- Updated dependencies [854e309]
- Updated dependencies [0da0398]
- Updated dependencies [05c3122]
  - @infrabyx/tenancy@1.9.0
  - @infrabyx/contracts@1.15.0
  - @infrabyx/crypto@1.4.0

## 1.1.5

### Patch Changes

- Updated dependencies [97e8524]
- Updated dependencies [e41c3bd]
- Updated dependencies [92706c4]
- Updated dependencies [92706c4]
- Updated dependencies [4a87754]
- Updated dependencies [d66ffad]
  - @infrabyx/contracts@1.14.0
  - @infrabyx/tenancy@1.8.0
  - @infrabyx/crypto@1.3.1

## 1.1.4

### Patch Changes

- Updated dependencies [32b53ee]
- Updated dependencies [cff2a02]
  - @infrabyx/crypto@1.3.0
  - @infrabyx/contracts@1.13.0
  - @infrabyx/tenancy@1.7.2

## 1.1.3

### Patch Changes

- Updated dependencies [63c5ad2]
  - @infrabyx/contracts@1.12.0
  - @infrabyx/tenancy@1.7.1
  - @infrabyx/crypto@1.2.7

## 1.1.2

### Patch Changes

- Updated dependencies [2e3a2d3]
- Updated dependencies [2e3a2d3]
- Updated dependencies [3f20011]
- Updated dependencies [3f20011]
  - @infrabyx/contracts@1.11.0
  - @infrabyx/tenancy@1.7.0
  - @infrabyx/crypto@1.2.6

## 1.1.1

### Patch Changes

- Updated dependencies [138ae44]
- Updated dependencies [138ae44]
  - @infrabyx/contracts@1.10.0
  - @infrabyx/tenancy@1.6.0
  - @infrabyx/crypto@1.2.5

## 1.1.0

### Minor Changes

- 2b307e0: Reference export map `REF-EXPORT-1.3` (R1-D-26): the audit trail (`audit_event`) gains the ledger's `branch_id` (`audit/0004`), which the ledger chain hashes when it is set, and the archive's `verify.mjs` hashes it the same way, so an exported chain with branch entries verifies. A minor bump: a field is only added. `REF-EXPORT-1.2` stays registered as `REF_EXPORT_MAP_1_2` for the dual run. The golden archive is regenerated as `golden/REF-EXPORT-1.3`.

  export_map: REF-EXPORT-1.3

### Patch Changes

- Updated dependencies [2b307e0]
- Updated dependencies [2b307e0]
  - @infrabyx/contracts@1.9.0
  - @infrabyx/tenancy@1.5.0
  - @infrabyx/crypto@1.2.4

## 1.0.13

### Patch Changes

- Updated dependencies [cd25633]
- Updated dependencies [cd25633]
  - @infrabyx/contracts@1.8.0
  - @infrabyx/tenancy@1.4.0
  - @infrabyx/crypto@1.2.3

## 1.0.12

### Patch Changes

- @infrabyx/tenancy@1.3.5

## 1.0.11

### Patch Changes

- Updated dependencies [f5622c9]
  - @infrabyx/contracts@1.7.0
  - @infrabyx/tenancy@1.3.4
  - @infrabyx/crypto@1.2.2

## 1.0.10

### Patch Changes

- Updated dependencies [ceabe3b]
  - @infrabyx/contracts@1.6.0
  - @infrabyx/crypto@1.2.1
  - @infrabyx/tenancy@1.3.3

## 1.0.9

### Patch Changes

- Updated dependencies [849b8f9]
- Updated dependencies [849b8f9]
  - @infrabyx/contracts@1.5.0
  - @infrabyx/crypto@1.2.0
  - @infrabyx/tenancy@1.3.2

## 1.0.8

### Patch Changes

- Updated dependencies [7e38652]
- Updated dependencies [7e38652]
  - @infrabyx/contracts@1.4.0
  - @infrabyx/crypto@1.1.0
  - @infrabyx/tenancy@1.3.1

## 1.0.7

### Patch Changes

- Updated dependencies [b6058d3]
- Updated dependencies [b6058d3]
  - @infrabyx/contracts@1.3.0
  - @infrabyx/tenancy@1.3.0
  - @infrabyx/crypto@1.0.3

## 1.0.6

### Patch Changes

- @infrabyx/tenancy@1.2.1

## 1.0.5

### Patch Changes

- Updated dependencies [75e9ea4]
- Updated dependencies [75e9ea4]
  - @infrabyx/contracts@1.2.0
  - @infrabyx/tenancy@1.2.0
  - @infrabyx/crypto@1.0.2

## 1.0.4

### Patch Changes

- Updated dependencies [c0ce8ff]
- Updated dependencies [2724cd6]
  - @infrabyx/tenancy@1.1.3

## 1.0.3

### Patch Changes

- 8a2587e: The `infrabyx-*` CLI entry points run when started through a `node_modules` symlink (`pnpm exec`, npm `.bin`, `node node_modules/@infrabyx/export/…`); before, they exited 0 without running (PR-UDF-005).
- Updated dependencies [8a2587e]
  - @infrabyx/tenancy@1.1.2

## 1.0.2

### Patch Changes

- Updated dependencies [53a973c]
  - @infrabyx/tenancy@1.1.1

## 1.0.1

### Patch Changes

- Updated dependencies [588b509]
- Updated dependencies [588b509]
  - @infrabyx/contracts@1.1.0
  - @infrabyx/tenancy@1.1.0
  - @infrabyx/crypto@1.0.1

## 1.0.0

### Major Changes

- 9ec9a2c: 1.0.0, the platform baseline release (IPB-14 §14.5 item 1; owner answer #67(4), PL6-D-16). Every `@infrabyx/*` package moves to 1.0.0 together; the public API is unchanged from the 0.x set of the PL6 gate (`docs/phases/PL6-gate.md` §6), so a product upgrades by moving every dependency to 1.0.0 at once. From 1.0.0 on, semantic versioning holds: a breaking change to an export, a migration or a setting is a major release with an ADR (IPB-09-34/35).

### Patch Changes

- Updated dependencies [9ec9a2c]
  - @infrabyx/contracts@1.0.0
  - @infrabyx/crypto@1.0.0
  - @infrabyx/tenancy@1.0.0

## 0.2.2

### Patch Changes

- Updated dependencies [9d8cd8c]
  - @infrabyx/tenancy@0.6.0

## 0.2.1

### Patch Changes

- Updated dependencies [de53086]
- Updated dependencies [f1a36a1]
- Updated dependencies [1fecf45]
- Updated dependencies [b0dc390]
- Updated dependencies [b0dc390]
- Updated dependencies [686d24b]
- Updated dependencies [686d24b]
- Updated dependencies [e8e83cb]
- Updated dependencies [275d4ba]
- Updated dependencies [36338c3]
- Updated dependencies [934355c]
- Updated dependencies [e8e83cb]
- Updated dependencies [275d4ba]
  - @infrabyx/contracts@0.5.0
  - @infrabyx/tenancy@0.5.0
  - @infrabyx/crypto@0.4.1

## 0.2.0

### Minor Changes

- 2b07109: Owner answers to OWNER-QUESTIONS #24 (PL3-D-25).

  **Breaking change, accepted by the owner (27 Oct 2026, PL4-D-05):** the `roles` option of 0.1.0 is
  removed, because only `ORG_OWNER` exports directly. No product consumes `@infrabyx/export` yet;
  any caller that passed `roles` must drop it and route `ORG_ADMIN` exports through `submit`.

  - `ORG_ADMIN` calls `submit`, an R2 approval (`export.job.request`) that only an `ORG_OWNER` may
    check; pass the workflow `approvals` engine. The requester downloads their approved archive.
  - Archives are downloadable for 30 days; run `sweep()` from one worker every few minutes. It
    enqueues approved jobs and deletes expired archives, with each deletion ledgered. After that a
    download is refused with `IPB-EXP-006`.
  - Migration `export/0002_owner_answers.sql` (run `infrabyx-migrate`; it creates the
    `svc_export_sweep` reader role).
  - The archive README shows the export time in IST; data stays in UTC.

  export_map: REF-EXPORT-1.1

- 272160f: Reference export map `REF-EXPORT-1.2` (PL4-D-12): adds the AI run log `ai_runs` (from `ai.run`: model, route, class, usage, cost, guard flags and duration; no content) and the Vidhi action log `vidhi_actions` (from `vidhi.task_step`: task, tool, outcome, approval and actor), as `01 Data/ai_runs.{csv,jsonl}` and `01 Data/vidhi_actions.{csv,jsonl}` (IPB-03-55, 03-83). A minor bump: entities are only added. `REF-EXPORT-1.1` stays registered as `REF_EXPORT_MAP_1_1` for the dual run. The golden archive is regenerated as `golden/REF-EXPORT-1.2`.

  export_map: REF-EXPORT-1.2

### Patch Changes

- Updated dependencies [2b07109]
- Updated dependencies [f6e9a88]
- Updated dependencies [200b25a]
- Updated dependencies [9af583a]
- Updated dependencies [288ae44]
- Updated dependencies [b205b1d]
- Updated dependencies [183c532]
- Updated dependencies [f6e9a88]
- Updated dependencies [183c532]
- Updated dependencies [200b25a]
- Updated dependencies [b205b1d]
  - @infrabyx/contracts@0.4.0
  - @infrabyx/crypto@0.4.0
  - @infrabyx/tenancy@0.4.0

## 0.1.0

### Minor Changes

- e268b60: First release (publishable, PL1-D-20): export maps and `REF-EXPORT-1.0`, the deterministic archive
  writer to the Ecosystem §12.1 standard with the C-22 signed manifest and an offline verifier,
  `ExportService` (jobs, reconciled snapshot, STORAGE, ledgered downloads), `goldenArchive`, and the
  `infrabyx-export` CLI (`map-gate`, `diff`, `verify`). Migration `export/0001_init.sql`.

  export_map: REF-EXPORT-1.0
  Customer note: the first export map; downloads hold tenants, legal entities, memberships, settings,
  approvals, notifications, inbox items and the audit trail.

### Patch Changes

- 70d52b2: `export-map-gate` triggers only on the export package's source, maps, verifier and migrations, not
  on tests, the golden fixture, the README, the changelog or `package.json`, so the version PR no
  longer needs a map bump (found at the PL3 gate).
- Updated dependencies [50093e9]
- Updated dependencies [e268b60]
- Updated dependencies [1ed0659]
- Updated dependencies [2725b6c]
- Updated dependencies [1ed0659]
- Updated dependencies [53697f5]
- Updated dependencies [dd7a98b]
- Updated dependencies [e268b60]
- Updated dependencies [1ed0659]
- Updated dependencies [50093e9]
- Updated dependencies [3951517]
- Updated dependencies [3951517]
- Updated dependencies [dd7a98b]
- Updated dependencies [e268b60]
- Updated dependencies [1ed0659]
- Updated dependencies [53697f5]
- Updated dependencies [dd7a98b]
  - @infrabyx/contracts@0.3.0
  - @infrabyx/crypto@0.3.0
  - @infrabyx/tenancy@0.3.0
