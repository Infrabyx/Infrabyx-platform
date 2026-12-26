# Plan: taking in a tenant's own files, checked and sealed before use (PR-FBX-104)

**Status (26 December 2026): all four steps are built** (R1-D-616, R1-D-675; guide §7mh and §7nk). Steps 2 to 4 are
switched off (owner, 24 December 2026, 12:30 IST; #355, R1-D-618 (4) and (5)). Turning them on needs the owner's separate yes, for each product.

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

1. **Nothing in clear stays.** Where possible the clear file is never written to a disk. Where it is, the copy goes only after the sealed copy was
   read back and its SHA-256 matches; if that fails, the import stops and says so. A refused file's copy goes at once.
2. **Rows are sealed one by one** (`FieldEnvelope`, AES-256-GCM, the tenant's key; approved already), each bound to its tenant, batch, file and row
   number, so a row cannot be moved.
3. **Finding a record** goes through a blind index of its own id, with a key per tenant and batch; equal ids in two batches do not match.
4. **Opening a row** needs a purpose in words. The entry in the access log is written in the same transaction; if it cannot be written, the
   row is not opened.
5. **A dry run changes nothing** outside the intake tables. It reads the sealed rows, in parts, with limits on size, rows and time.
6. **Aadhaar numbers:** a file that holds one is refused whole, and the refusal names the row, not the number.
7. **Every environment:** real files in production only. Elsewhere a batch must be marked as a rehearsal, with invented data.
8. **CSV only**, UTF-8, at most 18 MB and 200,000 rows for a file. Cells are text; nothing is ever run as a formula.

## How long staged data stays (owner, #355)

Staged rows are personal data that nobody needs once a batch is closed (DPDP Act, 2023, s. 8(7)). They stay sealed for at least 30 days after the
batch is closed; a product may keep them longer (Finbyx: 180 days). Then one person asks and a second approves, unless a legal hold stands. The
findings, counts, hashes and the access log stay.

## Steps

1. Templates and the CSV check, as plain functions. 2. Tables with row-level security, sealing and the access log (one migration). 3. Upload and
   dry run. 4. The deletion, built and released together with step 2's tables. FinbyxCl keeps its own until it chooses to move.
