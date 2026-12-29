// STORAGE_TARGET adapters (Finbyx PR-FBX-904, R1-D-442, ADR-0020): `target-sftp` (reference), a
// tenant's SFTP directory through the FILE_TRANSFER SFTP client, and `target-s3` (alternative), a
// tenant's S3 bucket in an Indian region; both off (`int.storage_target.<adapter>.enabled`) and
// unproven until a tenant's target is used. The fake `FakeStorageTarget` (@infrabyx/fakes) is the
// CI-green alternative.
export * from "./sftp.js";
export * from "./s3.js";
export { newStorageTargetExternalId, type S3TargetRole } from "./role.js";
