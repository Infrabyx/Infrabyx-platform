# Plan: taking in a tenant's own files, checked and sealed before use (PR-FBX-104)

**Status: plan only, no code (24 December 2026).** Everything except the deletion of staged data can be built as written. The deletion waits for
the owner's answer to #355.

## Why

A tenant that moves to a product brings its old records as files. `seed` refuses production, and `export` only writes. FinbyxCl built its own
staging for loans (`mig`); the others would each build one.

## What the platform does, and what stays with the product

| Platform (`@infrabyx/connectors`, `intake`)                                                            | Product                                            |
| ------------------------------------------------------------------------------------------------------ | -------------------------------------------------- |
| Templates: columns with a type, required or not, a class, and which column is the record's own id      | The templates                                      |
| Upload: quarantine, virus scan, header and row check, then file and rows sealed under the tenant's key | The page                                           |
| A batch and its states: draft, staged, checked, closed                                                 | Loading the rows into its tables, and its approval |
| Dry run: the columns' checks, doubles, links between files, then the product's own rules               | Its rules, and what it already holds               |
| Findings by file, row number and column, never the value                                               | Their words, if it wants others                    |
| An access log: who opened which row, when and why                                                      | Who may do so                                      |

## Rules

1. **Nothing in clear is stored.** The quarantined copy goes as soon as the file is sealed or refused: whole records in clear must not stay.
   This is the one removal that belongs to the upload itself, as in FinbyxCl today.
2. **Rows are sealed one by one** (`FieldEnvelope`, AES-256-GCM, the tenant's key; approved already), each bound to its tenant, batch, file and row
   number, so a row cannot be moved.
3. **Finding a record** goes through a blind index of its own id, with a key per tenant and batch; equal ids in two batches do not match.
4. **Opening a row** needs a purpose in words. The entry in the access log is written in the same transaction; if it cannot be written, the
   row is not opened.
5. **A dry run changes nothing** outside the intake tables. It reads the sealed rows, in parts, with limits on size, rows and time.
6. **Aadhaar numbers:** a file that holds one is refused whole, and the refusal names the row, not the number.
7. **Every environment:** real files in production only. Elsewhere a batch must be marked as a rehearsal, with invented data.
8. **CSV only**, UTF-8, at most 18 MB and 200,000 rows for a file. Cells are text; nothing is ever run as a formula.

## What needs the owner (#355): how long staged data stays

Staged rows are personal data that nobody needs once a batch is closed (DPDP Act, 2023, s. 8(7)). For FinbyxCl the owner approved: no
earlier than 180 days after the cut-over, one person asks, a second approves. **Recommended for every product:** the same two people; the wait is
the product's own, 30 days or more after the batch is closed; a legal hold stops it; the findings, counts, hashes and the access log stay.
Until then nothing is removed, and the package tells an administrator each month which closed batches still hold rows.

## Steps

1. Templates and the CSV check, as plain functions. 2. Tables with row-level security, sealing and the access log (one migration). 3. Upload and
   dry run. 4. The deletion, after #355. FinbyxCl keeps its own until it chooses to move.
