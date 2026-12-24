Demo Co - REF Archive - Full Tenant - as of 2000-01-01

PURPOSE AND SCOPE
  This archive holds the Full Tenant export of tenant tnt_demo from REF, release normalised, under export map REF-EXPORT-1.12 and archive standard 1.1 (folder profile reference_restricted_v1).
  Archive id: arc_00000000000000000000000000. Predecessor: none.

AS OF
  This archive is as of 2000-01-01T00:00:00.000Z (UTC), which is 2000-01-01T05:30:00.000+05:30 in India Standard Time (IST, UTC+05:30). Every dataset shows the records as they were at that moment.
  Every time inside the data files, manifests and audit trail is in UTC, written in ISO 8601 with its offset (`Z` means UTC). To read a time in IST, add 5 hours 30 minutes.

KIND AND CHAIN
  Kind: FULL. This archive holds every record in scope as of the instant above and starts a chain (position 0); daily or weekly incrementals that follow it hold only what changed after it.
  The snapshot was read at 2000-01-01T00:00:00.000Z (UTC).

REQUESTER AND APPROVERS
  Requester: normalised. Approvers: none (the tenant owner's own export needs no approval). Ids only; no names.

FOLDER GUIDE
  00 Start Here: this README, the manifests and signature, the data dictionary, relationships, code tables, JSON Schemas and the offline verifier.
  01 Data: one CSV (and one JSONL) per dataset: ai_runs, approval_decision, approval_request, inbox_item, legal_entity, notification, setting, setting_change, tenant, vidhi_actions.
  07 People: restricted (hr); one encrypted file holding the datasets membership, opened only with its released key.
  02 Audit Trail: the audit trail, one JSONL file per month, hash-chained.

OPENING CSV FILES
  The CSV files are UTF-8 with a byte-order mark, comma-separated (RFC 4180), with a header row. To keep leading zeros and long numbers, import them as text: in Excel use Data > From Text/CSV and set the columns to Text; in LibreOffice Calc choose the Text column type in the import dialog.
  Always open the CSV files as text, not by a double click. They hold each value exactly as it was entered, so a value that starts with =, +, - or @ is not changed, and a spreadsheet could run it as a formula.
  Code columns have a `_label` column beside them; the full code lists are in `00 Start Here/code-tables/`.

VERIFYING CHECKSUMS AND THE SIGNATURE
  Every file's SHA-256 and size are listed in `00 Start Here/export-manifest.csv` and `manifest.json`. Check one file with `sha256sum <file>` (Linux), `shasum -a 256 <file>` (macOS), `Get-FileHash -Algorithm SHA256 <file>` (PowerShell) or `CertUtil -hashfile <file> SHA256` (Windows).
  `manifest.json.jws` is a detached JWS (RFC 7515 Appendix F, ES256) over `manifest.json`, made with the Infrabyx platform export-signing key.
  Signing key id: local:sign:export. Public key (JWK) in `00 Start Here/verify/export-signing-key.jwk.json`; its SHA-256 fingerprint is 15d7106acc1ed02445f1b2867cc209134a841c62152228da26522c464d620c75.
  To check everything at once (hashes, signature, control totals, CSV headers and the audit chain) run `node "00 Start Here/verify/verify.mjs"` from the archive folder with Node.js 20 or later. It needs no network.

JOINING TABLES
  `00 Start Here/relationships.csv` lists which column of one dataset refers to which column of another; `data-dictionary.csv` describes every column with its type and data class.

GLOSSARY
  Tenant: the organisation that owns this data. Ledger: the append-only, hash-chained audit trail. Data class: PUBLIC, INTERNAL, CONFIDENTIAL, REGULATED or SECRET (IPB-02).

RESTRICTED FOLDERS
  This archive contains one restricted folder: 07 People (hr). Each is a separate ZIP encrypted under AES-256-GCM with its own data key; this archive holds only the encrypted file, which the checks above cover without the key.
  The key is released once, to the person who asked for the export, after another person approves the release. Check a released key and open the folder with `node "00 Start Here/verify/verify.mjs" --key <key> --out <folder>`: it checks the key against the manifest, decrypts the folder, checks every file inside and writes them to the folder you name. Keep the key and the opened files as securely as the source records.

RETENTION AND LEGAL HOLD
  REF has not confirmed whether any record in this archive is under legal hold. Ask your organisation's administrator before you delete this archive or any part of it.
  Keep the archive as your own retention policy requires; the producing system keeps its own copies under its retention schedule.

CONTACTS
  Ask your organisation's administrator, or raise a support request in the product.
