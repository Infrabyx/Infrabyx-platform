# @infrabyx/registers

Regulatory registers (ADR-0016; regulatory templates item (a), part 2). Specified by IPB-14 §14.2 (spec request PR-052), IPB-01-09 (module = schema), IPB-02-12 and IPB-02-19 (RLS, data classes), IPB-10 (lists and cursors). Published from 1.0.0 (the owner's word given in advance, R1-D-329; R1-D-335).

- `RegisterStore`: `define(definition)`, `create`, `correct` (a new version), `get`, `versions`, `history` (versions and ledger entries), `list` (filters on column values, keyset cursor) and `refreshApproval`.
- Maker-checker per change: register `store.approvalPolicy({ checkerRoles })` on `REGISTER_ROW_ACTION`.
- Migration `registers/0001_init.sql` (in `PLATFORM_MIGRATION_PACKAGES` from 1.0.0, so `infrabyx-migrate` applies it with `0002_sealed.sql`): `registers.row_version`, RLS enabled and forced. A trigger refuses deleting a version before its retention date and refuses any change of a version's content; truncation is refused. There is no purge.
- `data` holds values up to CONFIDENTIAL. With `fieldCrypto`, a REGULATED column is sealed per version into `registers.row_sealed` (migration `0002_sealed.sql`; PL1-C-04), opened by `reveal` under the product's `revealRule` and ledgered; a `lookup` column keeps a blind index (PL1-C-05) for exact-match lists. Without `fieldCrypto` a REGULATED column is refused.
- Source-fed sheets (PR-FBX-66): `store.source({ code, sheet, idColumn, rows(tx, asOf) })` reads the product's own records in the caller's transaction; a manual row holds only the manual columns and the record's id (`registers/0004` `source_id`, one current row per record by `registers/0005`); `listAsOf` and `exportRows` merge them as of a date, orphans kept apart.

Guide §7fn and §7fr.
