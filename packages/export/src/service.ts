// Export jobs and downloads (PL3 plan §7.3, PL3-D-22). `request` records a job (ids only) and
// enqueues it after commit; a worker calls `run`, which snapshots the tenant, writes the signed
// archive (C-22) to STORAGE and records it; `download` returns a presigned URL and ledgers the
// archive SHA-256, which is the same on every download of the same archive (IPB-09-37).
// Tenant export is always available to ORG_OWNER (IPB-02-18, 02-82); it is rate-limited, never
// blocked. Restricted folders are refused (IPB-EXP-001) until a product needs them (PL3-D-06), and
// a new destination (IPB-07-27(c)) is refused until a destination connector exists (IPB-EXP-002).
// Owner answers #24 (PL3-D-25): ORG_OWNER exports directly; ORG_ADMIN submits a request that an
// ORG_OWNER approves through maker-checker; no other role exports. An archive can be downloaded
// for 30 days; `sweep` then deletes it from STORAGE and ledgers the deletion (IPB-EXP-006 after).
// DP2 (Finbyx PR-FBX-913; R1-D-435; owner approval of 12 Dec 2026, #266):
// - a job names an as-of instant and a kind (FULL, DAILY or WEEKLY); an incremental follows the
//   latest archive of its scope and holds what changed after it (archive standard 1.1);
// - a job runs in steps (`snapshot`, `render`, `package`, `sign`, `deliver`), each part recorded in
//   `export.job_part` with its staged output, so a re-run skips a finished part; a part's third
//   failure ends the job `failed` with the dataset and step named (IPB-EXP-009); `cancel` works
//   until the snapshot starts; an approved job not started by `start_by` ends `expired`; the
//   requester's first download makes it `confirmed`;
// - a FULL_TENANT export is always a request that a second ORG_OWNER, never its maker, approves
//   with an MFA step-up of at most 300 seconds (locked list, approval policy; decision 4); the one
//   exception is the only member of a personal workspace (PR-LD-21, R1-D-599), with that step-up;
// - single-use download links, valid 7 days and never past the archive, stored as a hash only.
// PR-FBX-903 (R1-fbx-903-904-plan; owner answer #269, R1-D-441; R1-D-443):
// - a folder profile places the datasets (`profile`, default `platform_reference_v1`);
// - a restricted folder is included only when asked for, by a requester holding its class's role,
//   approved (R3) by another holder or an ORG_OWNER, never the maker; it is sealed under a fresh
//   data key wrapped by the tenant's KMS key (purpose `export`), and its key is released once, to
//   the requester, after another person approves the release (R3);
// - a tenant registers storage targets (R3, checked by another ORG_OWNER), each ACTIVE only once
//   its residency in India and a canary write are verified; an archive is delivered to a
//   TENANT_ARCHIVE target by its job or an ORG_OWNER, and to a REGULATORY_SUBMISSION target only by
//   a signed-in person's request that another person approves (R3), never by a schedule, a retry or
//   an agent;
// R1-D-605 (PR-LD-25, PR-LD-27, PR-OH-35), each only where an export map says so:
// - a map `opens` sealed columns through `openSealed`: such an export is approved as a full one is;
// - a map `attach`es the files its records keep in STORAGE; one left out is listed with its reason;
// - `ownMaps`: a product's own map with its own askers and approvers, for one subject's records.
// - archives stay downloadable for the tenant's `dat.export.archive_retention_days` (7 to 3,650,
//   default 30), read when the archive is made.
import { IpbError } from "@infrabyx/contracts/errors";
import { UnheldRecords, type LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import {
  DATA_CLASSES,
  highestClass,
  SPEC_FIELD_CLASSES,
  tierForSpecClass,
  type DataClass,
} from "@infrabyx/contracts/data-class";
import {
  ARCHIVE_KINDS,
  RESTRICTED_FOLDER_CLASSES,
  parseMapVersion,
  type ArchiveKind,
  type ExportMap,
  type RestrictedFolderClass,
} from "@infrabyx/contracts/export";
import {
  ExportCompletedData,
  ExportRequestedData,
  StorageTargetConnectedData,
} from "@infrabyx/contracts/events";
import type {
  AuditSink,
  KernelContext,
  MutationKernel,
  OutboxWriter,
  Tx,
} from "@infrabyx/contracts/kernel";
import type {
  KmsPort,
  StoragePort,
  StorageTargetObject,
  StorageTargetPort,
  StorageTargetPurpose,
} from "@infrabyx/contracts/ports";
import {
  STORAGE_TARGET_PURPOSES,
  storageKey,
  storageTargetReason,
} from "@infrabyx/contracts/ports";
import {
  cloudEventSigningPayload,
  encodeKmsContext,
  hashedActorId,
  newId,
  SealCertificateError,
  randomBytes,
  readSealCertificate,
  sealForCertificate,
  sha256Hex,
  signDetachedJws,
  spkiToEs256Jwk,
  toBase64Url,
  toHex,
  type SecretKey,
} from "@infrabyx/crypto";
import {
  NotFoundError,
  ServiceReader,
  tenantFieldKeyId,
  type ApprovalsEngine,
} from "@infrabyx/tenancy";
import {
  packageArchive,
  rootName,
  type LegalHoldStatement,
  renderDataset,
  signPackage,
  zipArchive,
  type ArchiveChain,
  type ArchiveInput,
  type ArchiveSigner,
  type DatasetInput,
  type PackagedArchive,
  type Relationship,
  type RenderedPart,
  type SealedFiles,
} from "./archive.js";
import {
  folderOf,
  PLATFORM_REFERENCE_V1,
  restrictedClassesOf,
  type FolderProfile,
} from "./profiles.js";
import { keyFingerprint, restrictedRole } from "./restricted.js";
import {
  collectAttachments,
  ATTACHMENTS_DEFAULT_MAX_BYTES,
  ATTACHMENTS_LIMIT_BYTES,
  ATTACHMENTS_MAX_FILES,
  SEALED_FILES_LIMIT_BYTES,
  openDataset,
  PARTS_DEFAULT_BYTES,
  PARTS_MAX_FILES,
  readAttachments,
  type ArchivePart,
  type Attachments,
  type StoredFile,
  type PartCheckpoint,
  type PartOptions,
  type OpenSealed,
} from "./attachments.js";
import { countFiles, entitiesFor, readSnapshot } from "./snapshot.js";

export const EXPORT_PRINCIPAL_ID = "svc_export";
export const EXPORT_SWEEP_PRINCIPAL_ID = "svc_export_sweep";
/** The maker-checker action an ORG_ADMIN export waits on; only ORG_OWNER may check it. */
export const EXPORT_APPROVAL_ACTION = "export.job.request";
/**
 * The maker-checker action every FULL_TENANT export waits on (PR-FBX-913, decision 4): a second
 * ORG_OWNER, never the maker, with an MFA step-up of at most `EXPORT_STEP_UP_MAX_AGE_SECONDS`.
 */
export const EXPORT_FULL_TENANT_ACTION = "export.full_tenant.request";
/**
 * The maker-checker action an export with restricted folders waits on (PR-FBX-903 decision 2): R3,
 * one level per class, each decided by a holder of the class's role or an ORG_OWNER, never the maker.
 */
export const EXPORT_RESTRICTED_ACTION = "export.restricted.request";
/** Releasing a restricted folder's key (decision 3): R3, another person approves; applied once. */
export const EXPORT_KEY_RELEASE_ACTION = "export.restricted.release_key";
/** Registering a storage target: R3, another ORG_OWNER approves; applied by `activateTarget`. */
export const EXPORT_TARGET_REGISTER_ACTION = "export.target.register";
/** Delivery to a REGULATORY_SUBMISSION target (decision 5): R3, another ORG_OWNER approves. */
export const EXPORT_REGULATORY_DELIVERY_ACTION = "export.delivery.regulatory";
/** An export of a product's own map (PR-OH-35): one of the map's approvers, never the asker. */
export const EXPORT_OWN_MAP_ACTION = "export.own_map.request";
/** How often a long step of a job renews its lease. */
const LEASE_RENEW_MS = 60_000;
/** `dat.export.archive_retention_days`: its default and range (decision 4). */
export const ARCHIVE_RETENTION_DEFAULT_DAYS = 30;
export const ARCHIVE_RETENTION_MIN_DAYS = 7;
export const ARCHIVE_RETENTION_MAX_DAYS = 3650;
/** The folder delivered archives are written to on a target. */
export const DELIVERY_PREFIX = "infrabyx-exports";
/** How fresh the full-tenant approver's MFA step-up must be (decision 4). */
export const EXPORT_STEP_UP_MAX_AGE_SECONDS = 300;
/** Days an archive stays downloadable before `sweep` deletes it (owner approval, PL3-D-25). */
export const ARCHIVE_AVAILABLE_DAYS = 30;
/** Days a single-use download link is valid, never past the archive's own expiry (decision 5). */
export const DOWNLOAD_LINK_DAYS = 7;
/** Failures of one part that end the job (PR-FBX-913). */
export const EXPORT_PART_MAX_ATTEMPTS = 3;
/** Hours an approved job may wait to start before it ends `expired`. */
export const EXPORT_START_WITHIN_HOURS = 24;
/** Seconds a worker holds a job before another may take it over. */
export const EXPORT_LEASE_SECONDS = 600;
/** How long the product has to answer `legalHolds`, well inside the lease. */
export const EXPORT_LEGAL_HOLD_TIMEOUT_MS = 60_000;
/** Seconds before `since` an incremental's window also reads (R1-D-435). */
export const INCREMENTAL_OVERLAP_SECONDS = 600;
/** The roles that export, fixed by the owner (PL3-D-25): products cannot add others. */
export const EXPORT_DIRECT_ROLE = "ORG_OWNER";
export const EXPORT_REQUEST_ROLE = "ORG_ADMIN";
/** Approved jobs the sweep re-enqueues are at least this old, so a normal enqueue goes first. */
const SWEEP_GRACE_MS = 60_000;
/**
 * The worker identity a job runs as, in the job's own tenant context. An archive is the whole
 * tenant's, so it sees the rows of every branch (PR-FBX-117, R1-D-721): without that, the database
 * hides them and says nothing. Who may ask for an archive and who approves it is decided before.
 */
export const exportWorkerContext = (tenantId: string): KernelContext => ({
  tenantId,
  allBranches: true,
  principal: { id: EXPORT_PRINCIPAL_ID, type: "service", roles: ["SVC_EXPORT"] },
});

/** C-22 signer over KMS `sign` with the platform export-signing key (`kid` = KMS key id). */
export async function kmsArchiveSigner(kms: KmsPort, keyId: string): Promise<ArchiveSigner> {
  return {
    kid: keyId,
    sign: (input) => kms.sign(keyId, input, "ecdsa-p256-sha256"),
    publicJwk: spkiToEs256Jwk(await kms.getPublicKey(keyId), keyId),
  };
}

export type ExportScopeType = "DATASET" | "AUDIT_PACK" | "FULL_TENANT";

export interface ExportRequest {
  scope: { type: ExportScopeType | (string & {}); ref?: string | null };
  /**
   * Restricted folder classes to include (`hr`, `legal`, `collections`; PR-FBX-903): only through
   * `submit`, by a requester holding each class's role, for a FULL archive.
   */
  restricted?: readonly (RestrictedFolderClass | (string & {}))[];
  /**
   * `download` (default; download stays available for every archive), or an ACTIVE
   * TENANT_ARCHIVE target the archive is also delivered to once made.
   */
  destination?: "download" | { targetId: string } | (string & {});
  /**
   * The instant every dataset is cut at (PR-FBX-913); default the snapshot time. Not in the future,
   * not before the tenant's earliest audit event (IPB-EXP-007).
   */
  asOf?: Date;
  /** FULL (default), DAILY or WEEKLY; an incremental follows the latest archive of its scope. */
  kind?: ArchiveKind;
}

/** The step-up a full-tenant approver passes from the verified session token (`mfa`, `iat`). */
export interface ExportStepUp {
  mfa?: boolean;
  /** Token issue time, seconds since the epoch; the MFA time when `authTime` is absent. */
  iat: number;
  /** When the user last authenticated (`auth_time`), seconds since the epoch; preferred to `iat`. */
  authTime?: number;
}

export type ExportJobState =
  | "requested"
  | "running"
  | "completed"
  | "failed"
  | "approved"
  | "snapshot"
  | "render"
  | "package"
  | "sign"
  | "deliver"
  | "confirmed"
  | "rejected"
  | "cancelled"
  | "expired";

export interface ExportJob {
  id: string;
  scopeType: string;
  scopeRef: string | null;
  mapVersion: string;
  state: ExportJobState;
  kind: ArchiveKind;
  /** The instant asked; null for the snapshot time. */
  asOf: Date | null;
  /** The ORG_OWNER approval an ORG_ADMIN or FULL_TENANT job runs under; null for a direct export. */
  approvalId: string | null;
  archiveId: string | null;
  bytes: number | null;
  fileCount: number | null;
  manifestHash: string | null;
  errorCode: string | null;
  /** The dataset (`*` for a whole-archive step) and step of a part that failed three times. */
  failedDataset: string | null;
  failedStep: string | null;
  confirmedAt: Date | null;
  createdAt: Date;
  /** The storage target the archive is delivered to; null for download only. */
  targetId: string | null;
  /** The restricted classes the job includes. */
  restrictedClasses: RestrictedFolderClass[];
  /** The product's own map the job runs under (its name before `-EXPORT-`); null for the main one. */
  ownMap: string | null;
  /** The one subject an own map was asked for. */
  subjectRef: string | null;
  /** Files carried beside the tables, and files left out (listed in the archive with the reason). */
  filesAttached: number | null;
  filesLeftOut: number | null;
  /** Further ZIP files of the archive (PR-LD-70), each downloaded on its own; 0 when there are none. */
  parts: number;
}

/** What is known before an export starts about the files it would carry (PR-LD-70). */
export interface ExportFilesCheck {
  files: number;
  /** Null when the map names no column with a file's size, or a row has none. */
  bytes: number | null;
  /**
   * False: some files will be left out, and the archive will name them. Null: the sizes are not known,
   * so nobody can say before the start.
   */
  fits: boolean | null;
  /** What one archive carries: null where parts are switched on. */
  maxFiles: number | null;
  maxBytes: number | null;
  /**
   * The bytes of files that the restricted folders asked for carry together, parts or not
   * (LDC-1001). Absent when none of their records has a file.
   */
  sealedMaxBytes?: number;
}

/** One of a person's own requests, for a page that lists them (LawDocs PR-LD-49). */
export interface OwnExport extends ExportJob {
  /** The finished archive; null while there is none. */
  archive: {
    id: string;
    /**
     * The SHA-256 of the whole file as it is downloaded, in lower-case hex, so that a person can
     * compare it with the file on their own device (PR-LD-57). It stays after the archive is deleted.
     */
    sha256: string;
    /** The last moment it can be downloaded. */
    availableUntil: Date;
    /** When the daily sweep deleted it; null while it is stored. */
    deletedAt: Date | null;
    /** Whether `download` and `createLink` would answer this person now. */
    downloadable: boolean;
  } | null;
}

/**
 * A map of a product's own (PR-OH-35, R1-D-605): the product names who asks and who approves. The
 * approver is always another person, and ORG_OWNER may download and cancel as for every archive.
 */
export interface OwnExportMap {
  /** Its name before `-EXPORT-` differs from the main map's and from every other own map's. */
  map: ExportMap;
  /** Roles of the product that may ask, and that may approve. */
  askRoles: readonly string[];
  approveRoles: readonly string[];
  /** Default `platform_reference_v1`; without restricted folders. */
  profile?: FolderProfile;
}

export interface OwnExportRequest {
  /** The own map's name, e.g. `CRM` for `CRM-EXPORT-1.0`. */
  map: string;
  /** Required when the map names subject columns, refused when it does not: an opaque record id. */
  subject?: string;
}

/** Builds the Ecosystem envelope for `ExportRequested` / `ExportCompleted` (products own it, D-13). */
export type EcosystemEventBuilder = (
  tx: Tx,
  event: "ExportRequested" | "ExportCompleted" | "StorageTargetConnected",
  data: Record<string, unknown>,
) => Promise<Record<string, unknown> | null>;

/** A full export by one person: who may, and how that person is told of it (PR-LD-21, R1-D-599). */
export interface PersonalWorkspaceOption {
  is: (tenantId: string) => boolean | Promise<boolean>;
  /**
   * Tells the person by e-mail that everything was asked for in their name, so that a stranger in
   * their session does not go unnoticed. Runs in the request's transaction: `notifySoleMemberExport`
   * of `@infrabyx/notify` records the notice there. If it throws, no export is made.
   */
  tell: (tx: Tx, notice: SoleMemberExportNotice) => Promise<void>;
}
export interface SoleMemberExportNotice {
  jobId: string;
  userId: string;
  requestedAt: string;
}

export interface ExportServiceOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  storage: StoragePort;
  product: string;
  release: string;
  map: ExportMap;
  signer: ArchiveSigner;
  /** Hashes requester and approver ids in the manifest (`ids_only`). */
  pseudonymKey: SecretKey;
  outbox?: OutboxWriter;
  ecosystemEvent?: EcosystemEventBuilder;
  /**
   * Called after the request commits, and by `sweep` for approved jobs not yet run; enqueue
   * `{ tenantId, jobId }` (ids only) on QUEUE. `run` is idempotent, so a repeat is harmless.
   */
  enqueue?: (tenantId: string, jobId: string) => Promise<void>;
  /**
   * The tenancy approvals engine (from `createWorkflow`); the service registers
   * `export.job.request` and `export.full_tenant.request` on it. Without it an ORG_ADMIN cannot
   * submit an export and no full-tenant export can be made.
   */
  approvals?: ApprovalsEngine;
  /** `api.export`: concurrent jobs and jobs per day per principal (default 5 and 20). */
  limits?: { concurrent?: number; perDay?: number };
  /** The clock for step-up freshness (tests). */
  now?: () => Date;
  /** The folder profile archives are written under (PR-FBX-903); default `platform_reference_v1`. */
  profile?: FolderProfile;
  /**
   * The KMS holding the tenants' keys: a restricted folder's data key is made under the tenant's
   * key with the context `{ tenant_id, purpose: "export" }`, and unwrapped only to release it.
   * Without it no restricted folder can be asked for.
   */
  kms?: KmsPort;
  /**
   * Asked before a job is worked on, for a tenant with its own key: `(ctx) => tenantKeys.gate(ctx)`
   * (PR-FBX-918). When it throws `IPB-KMS-001` the job stays as it is, with `key_unavailable` as its
   * error code, and the next run goes on; any other error is thrown on.
   */
  keyGate?: (ctx: KernelContext) => Promise<void>;
  /**
   * The tenant's KMS key id; default the platform's tenant key convention (`tenantFieldKeyId`). With
   * `keyGate` and `kms` it has to be named: `(_, ctx) => tenantKeys.keyId(ctx)`.
   */
  restrictedKeyId?: (tenantId: string, ctx: KernelContext) => string | Promise<string>;
  /**
   * Opens a registered target through the STORAGE_TARGET port: the product builds the adapter from
   * the target's adapter name and settings, and its credential from SECRETS by `secretRef`.
   * Without it no target can be activated or delivered to.
   */
  storageTargets?: (target: StorageTargetRecord) => StorageTargetPort | Promise<StorageTargetPort>;
  /**
   * The tenant's `dat.export.archive_retention_days` (7 to 3,650; default 30), read when an
   * archive is made; the product reads it from the settings engine.
   */
  archiveRetentionDays?: (tenantId: string) => number | Promise<number>;
  /**
   * Which of these datasets hold a record under legal hold now (PR-OH-24 of 23 Dec). Asked once per
   * archive, when it is packaged; `{ datasets: [] }` confirms that none does. Without the function,
   * or when it answers null, the archive says that nothing was confirmed. When it throws, no
   * archive is made and the job's step is retried; an answer that takes too long counts as that.
   */
  legalHolds?: (q: LegalHoldQuery) => Promise<LegalHoldStatement | null>;
  /**
   * Which expired archives are under legal hold now: the sweep keeps them and their files (PR-OH-24
   * of 23 Dec, R1-D-547). An expired archive stays refused for download, held or not.
   */
  legalHoldCheck?: LegalHoldCheck;
  /**
   * Whether the tenant is a workspace made for one person (PR-LD-21). Only there may the owner, while
   * they are its only member, export everything without a second ORG_OWNER, with their own fresh MFA
   * step-up. Answer from how the workspace was opened, never from how many people are in it now: a
   * company whose other owner has left is not one. Without it every full export needs two people.
   */
  personalWorkspace?: PersonalWorkspaceOption;
  /**
   * Opens a value a map `opens` (PR-LD-27, PR-OH-35), e.g. `fieldOpener((t) => fieldCryptoForTenant(kms, t), kms)`.
   * It is asked while the archive is written, never in the snapshot; when it throws, the job's step
   * is tried again and then fails. Required when a map opens a column.
   */
  openSealed?: OpenSealed;
  /** Bytes of files one archive carries (PR-LD-25): default 256 MiB, at most 1 GiB. */
  attachmentsMaxBytes?: number;
  /**
   * An archive of any size (PR-LD-70): files that the archive itself cannot hold go into further,
   * numbered ZIP files with files of at most `bytes` together (default 256 MiB, at most 1 GiB; a
   * larger file has a part of its own), named with their SHA-256 in its signed manifest. Off without
   * it. A job that is delivered to a storage target is made without parts, and an archive with parts
   * is not delivered to one.
   */
  attachmentParts?: { bytes?: number };
  /** Maps of the product's own, each with its askers and approvers (PR-OH-35). */
  ownMaps?: readonly OwnExportMap[];
  /** Milliseconds to wait for `legalHolds` (default 60,000). */
  legalHoldTimeoutMs?: number;
}

/** What `legalHolds` is asked: a tenant and the datasets of the archive being made. */
export interface LegalHoldQuery {
  tenantId: string;
  datasets: string[];
}

/** A registered storage target, as `storageTargets` is given it (never a credential). */
export interface StorageTargetRecord {
  id: string;
  tenantId: string;
  name: string;
  adapter: string;
  purpose: StorageTargetPurpose;
  dataClasses: DataClass[];
  /** Non-secret adapter settings (host, bucket, prefix, root). */
  settings: Record<string, unknown>;
  /** A SECRETS reference to the credential; null where the adapter needs none. */
  secretRef: string | null;
  state: "PENDING" | "ACTIVE" | "REJECTED" | "DISABLED";
  version: number;
  provider: string | null;
  region: string | null;
  writeOnce: string | null;
  residencyCheckedAt: Date | null;
  /** The certificate archives are sealed for (R1-D-700); null where they go as they are. */
  seal: StorageTargetSeal | null;
}
export interface StorageTargetSeal {
  /** SHA-256 of the certificate: the people who approve compare it with what the tenant reads out. */
  fingerprint: string;
  /** After it nothing is delivered. Register a target with a new certificate before then. */
  notAfter: Date;
  /** The sealed test file, once `activateTarget` has written it. */
  testPath: string | null;
  /** When the tenant proved that it can open the test file. */
  confirmedAt: Date | null;
}

/** What `registerTarget` takes. */
export interface StorageTargetInput {
  name: string;
  adapter: string;
  purpose: StorageTargetPurpose;
  /** Classes it may receive: PUBLIC, INTERNAL, CONFIDENTIAL or REGULATED; never SECRET. */
  dataClasses: readonly DataClass[];
  settings?: Record<string, unknown>;
  secretRef?: string | null;
  /**
   * The tenant's certificate, PEM (RSA, 3072 bits or more). Each archive is then sealed for it, and
   * only the tenant's private key opens it: **a lost key makes the delivered archives unreadable for
   * everybody**. The target becomes ACTIVE after `confirmSealedTarget`.
   */
  sealCertificate?: string;
}

/** One delivery of an archive to a target. */
export interface ExportDelivery {
  id: string;
  archiveId: string;
  targetId: string;
  purpose: StorageTargetPurpose;
  state: "requested" | "delivering" | "delivered" | "failed" | "rejected" | "cancelled";
  approvalId: string | null;
  path: string | null;
  sha256: string;
  remoteSha256: string | null;
  /** SHA-256 of the sealed file as it was sent; null where the archive went as it is. */
  sealedSha256: string | null;
  errorCode: string | null;
}

interface JobRow {
  id: string;
  scope_type: string;
  scope_ref: string | null;
  map_version: string;
  requester_id: string;
  requester_role: string;
  approval_id: string | null;
  state: ExportJobState;
  kind: ArchiveKind;
  as_of: Date | null;
  archive_id: string | null;
  bytes: string | null;
  file_count: number | null;
  manifest_hash: string | null;
  error_code: string | null;
  failed_dataset: string | null;
  failed_step: string | null;
  confirmed_at: Date | null;
  start_by: Date | null;
  lease_token: string | null;
  created_at: Date;
  target_id: string | null;
  restricted_classes: RestrictedFolderClass[] | null;
  own_map: string | null;
  subject_ref: string | null;
  files_attached: number | null;
  files_left_out: number | null;
  parts: number | null;
}

/**
 * The worker no longer holds the job: its lease lapsed and another worker took the job over, or the
 * job ended. Nothing the worker would write is written; `run` returns the job as it is.
 */
class LeaseLost extends Error {
  constructor() {
    super("export job lease lost");
  }
}
const toJob = (r: JobRow): ExportJob => ({
  id: r.id,
  scopeType: r.scope_type,
  scopeRef: r.scope_ref,
  mapVersion: r.map_version,
  state: r.state,
  kind: r.kind,
  asOf: r.as_of,
  approvalId: r.approval_id,
  archiveId: r.archive_id,
  bytes: r.bytes === null ? null : Number(r.bytes),
  fileCount: r.file_count,
  manifestHash: r.manifest_hash,
  errorCode: r.error_code,
  failedDataset: r.failed_dataset,
  failedStep: r.failed_step,
  confirmedAt: r.confirmed_at,
  createdAt: r.created_at,
  targetId: r.target_id ?? null,
  restrictedClasses: [...(r.restricted_classes ?? [])],
  ownMap: r.own_map ?? null,
  subjectRef: r.subject_ref ?? null,
  filesAttached: r.files_attached ?? null,
  filesLeftOut: r.files_left_out ?? null,
  parts: r.parts ?? 0,
});

/** States of a job that has not ended: they count against `api.export`. */
const OPEN_STATES = [
  "requested",
  "running",
  "approved",
  "snapshot",
  "render",
  "package",
  "sign",
  "deliver",
] as const;
/** The worker's steps, in order. */
export const EXPORT_STEPS = ["snapshot", "render", "package", "sign", "deliver"] as const;
type Step = (typeof EXPORT_STEPS)[number];
/** Codes that a retry cannot change: the job fails at once, without three attempts. */
const FINAL_CODES = new Set([
  "IPB-EXP-002",
  "IPB-EXP-004",
  "IPB-EXP-007",
  "IPB-EXP-008",
  "IPB-EXP-010",
]);

/** What the snapshot step stages beside the rows: the archive's run-time inputs. */
interface StagedHead {
  asOf: string;
  snapshotAt: string;
  ownerName: string;
  relationships: Relationship[];
  auditHeads: Record<string, number>;
  approvers: string[];
  archiveId: string;
  predecessorArchiveId: string | null;
  chain: {
    kind: ArchiveKind;
    since: string | null;
    chainSeq: number;
    predecessorPackSha256: string | null;
    windowOverlapSeconds: number;
  };
}

/** The package step's staged output: the package and each restricted folder's wrapped key. */
type StagedPackage = PackagedArchive & {
  wrapped?: Array<{ cls: RestrictedFolderClass; keyId: string; wrapped: Uint8Array }>;
  /** Absent on a package of a version that stated "no legal hold" without asking (R1-D-546). */
  holdsAsked?: true;
  attachments?: Attachments;
  /** The sealed folders, each staged as an object of its own: part name by path (LDC-1001). */
  sealedParts?: Record<string, string>;
  /** How many files the sealed folders carry and leave out; the lists are inside them. */
  sealedFiles?: { files: number; leftOut: number };
};

const mapName = (m: ExportMap): string => parseMapVersion(m.map_version)?.product ?? "";
const opensSealed = (m: ExportMap, entities: readonly string[]): boolean =>
  entities.some((e) => (m.entities[e]?.opens?.length ?? 0) > 0);

/** A map the service can carry out, or an error when it is made, not when a customer asks. */
function assertUsableMap(m: ExportMap, profile: FolderProfile, open: OpenSealed | undefined): void {
  const bad = (why: string) => new Error(`export map ${m.map_version}: ${why}`);
  for (const [name, e] of Object.entries(m.entities)) {
    if (e.source === "audit.ledger" && (e.opens || e.attach || e.subject))
      throw bad("the audit trail has no sealed values, files or subject");
    if (e.opens && !open) throw bad(`${name} opens a sealed column and there is no openSealed`);
    if (!e.attach) continue;
    if (e.attach.folder === profile.auditTrail)
      throw bad(`${e.attach.folder} is the audit folder of profile ${profile.id}`);
    if (profile.folders.some((f) => f.name === e.attach?.folder))
      throw bad(`${e.attach.folder} is a data folder of profile ${profile.id}`);
  }
}

interface Predecessor {
  id: string;
  as_of: Date;
  pack_sha256: string;
  chain_seq: number;
  audit_heads: Record<string, number> | null;
}

/** JSON that keeps instants (`{ "$d": iso }`) and buffers (`{ "$b": base64 }`) apart. */
function stageEncode(v: unknown): Buffer {
  return Buffer.from(
    JSON.stringify(v, function (this: Record<string, unknown>, k: string, x: unknown) {
      const raw = this[k];
      if (raw instanceof Date) return { $d: raw.toISOString() };
      if (Buffer.isBuffer(raw)) return { $b: raw.toString("base64") };
      return x;
    }),
    "utf8",
  );
}
function stageDecode<T>(b: Uint8Array): T {
  return JSON.parse(Buffer.from(b).toString("utf8"), (_k, x: unknown) => {
    if (x && typeof x === "object" && !Array.isArray(x)) {
      const o = x as Record<string, unknown>;
      const keys = Object.keys(o);
      if (keys.length === 1 && typeof o.$d === "string") return new Date(o.$d);
      if (keys.length === 1 && typeof o.$b === "string") return Buffer.from(o.$b, "base64");
    }
    return x;
  }) as T;
}

/**
 * Whether a job that is not `approved` may run: one mid-way through its steps, or `requested`
 * with no approval to wait for (a job made before export 0004) or an executed one. An approval
 * that is `approved` but not yet `executed` (a delay) has not passed its executor, which holds the
 * full-tenant step-up check, so its job waits.
 */
function runnableState(j: {
  state: string;
  approval_id: string | null;
  approval_state: string | null;
}): boolean {
  return (
    j.state === "running" ||
    (EXPORT_STEPS as readonly string[]).includes(j.state) ||
    (j.state === "requested" && (j.approval_id === null || j.approval_state === "executed"))
  );
}

/** The error code of a job that waits for the tenant's own key (PR-FBX-918). It is not a failure. */
export const EXPORT_KEY_UNAVAILABLE = "key_unavailable";

/** A code of the IPB form, or the generic one. */
/** The `meta.reason` of a refusal, for the ledger; nothing of another error. */
function reasonOf(e: unknown): { reason?: string } {
  const reason = e instanceof IpbError ? e.meta?.reason : undefined;
  return typeof reason === "string" ? { reason } : {};
}

function codeOf(e: unknown): string {
  const code = (e as { code?: unknown }).code;
  return typeof code === "string" && /^[A-Z]{2,5}-[A-Z]{2,6}-\d{3}$/.test(code)
    ? code
    : "IPB-API-500";
}

/** The product holds the expired archive: its deletion is rolled back. */
const HELD = Symbol("held");

export class ExportService {
  private readonly sweeper: ServiceReader;
  private readonly own = new Map<string, OwnExportMap>();
  constructor(private readonly o: ExportServiceOptions) {
    if (o.keyGate && o.kms && !o.restrictedKeyId)
      throw new RangeError(
        "a key gate with a KMS needs restrictedKeyId, the tenant's key of today",
      );
    const partBytes = o.attachmentParts?.bytes;
    if (
      partBytes !== undefined &&
      !(Number.isInteger(partBytes) && partBytes > 0 && partBytes <= ATTACHMENTS_LIMIT_BYTES)
    )
      throw new RangeError(`attachmentParts.bytes must be 1 to ${ATTACHMENTS_LIMIT_BYTES}`);
    this.checkMaps();
    if (this.own.size)
      o.approvals?.register(EXPORT_OWN_MAP_ACTION, {
        checkerRoles: [...new Set([...this.own.values()].flatMap((m) => m.approveRoles))],
        execute: (tx, payload, request) =>
          this.executeApproved(tx, request.id, payload.full === true),
      });
    o.approvals?.register(EXPORT_APPROVAL_ACTION, {
      checkerRoles: [EXPORT_DIRECT_ROLE],
      execute: (tx, _payload, request) => this.executeApproved(tx, request.id, false),
    });
    o.approvals?.register(EXPORT_FULL_TENANT_ACTION, {
      checkerRoles: [EXPORT_DIRECT_ROLE],
      execute: (tx, _payload, request) => this.executeApproved(tx, request.id, true),
    });
    const restrictedCheckers = [
      EXPORT_DIRECT_ROLE,
      ...RESTRICTED_FOLDER_CLASSES.map(restrictedRole),
    ];
    o.approvals?.register(EXPORT_RESTRICTED_ACTION, {
      checkerRoles: restrictedCheckers,
      execute: (tx, payload, request) =>
        this.executeApproved(tx, request.id, payload.full === true),
    });
    o.approvals?.register(EXPORT_KEY_RELEASE_ACTION, {
      checkerRoles: restrictedCheckers,
      autoExecute: false,
    });
    o.approvals?.register(EXPORT_TARGET_REGISTER_ACTION, {
      checkerRoles: [EXPORT_DIRECT_ROLE],
      autoExecute: false,
    });
    o.approvals?.register(EXPORT_REGULATORY_DELIVERY_ACTION, {
      checkerRoles: [EXPORT_DIRECT_ROLE],
      autoExecute: false,
    });
    this.sweeper = new ServiceReader({
      kernel: o.kernel,
      audit: o.audit,
      role: "SVC_EXPORT_SWEEP",
      principalId: EXPORT_SWEEP_PRINCIPAL_ID,
    });
  }

  private checkMaps(): void {
    assertUsableMap(this.o.map, this.profile, this.o.openSealed);
    if (Object.values(this.o.map.entities).some((e) => e.subject))
      throw new Error(`${this.o.map.map_version}: only a map in ownMaps is for one subject`);
    for (const m of this.o.ownMaps ?? []) {
      const name = mapName(m.map);
      const bad = (why: string) => new Error(`own export map ${m.map.map_version}: ${why}`);
      if (name === mapName(this.o.map) || this.own.has(name)) throw bad("its name is taken");
      if (!m.askRoles.length || !m.approveRoles.length)
        throw bad("name the roles that ask and the roles that approve");
      const profile = m.profile ?? PLATFORM_REFERENCE_V1;
      if (restrictedClassesOf(profile).length) throw bad("it cannot have restricted folders");
      const all = Object.values(m.map.entities);
      if (!all.length) throw bad("it has no entity");
      // The trail and the tenant's own record are the whole tenant's, whoever the subject is.
      if (all.some((e) => e.source === "audit.ledger")) throw bad("it cannot hold the audit trail");
      if (all.some((e) => e.subject) && !all.every((e) => e.subject))
        throw bad("every entity names its subject column, or none does");
      assertUsableMap(m.map, profile, this.o.openSealed);
      this.own.set(name, m);
    }
  }

  /** The map and the profile a job runs under. An own map that is gone never falls back to another. */
  private under(job: { own_map: string | null }): { map: ExportMap; profile: FolderProfile } {
    if (job.own_map === null || job.own_map === undefined)
      return { map: this.o.map, profile: this.profile };
    const m = this.own.get(job.own_map);
    if (!m)
      throw new IpbError("IPB-EXP-002", {
        detail: `the export map ${job.own_map} is no longer offered`,
        meta: { reason: "export_own_map_gone" },
      });
    return { map: m.map, profile: m.profile ?? PLATFORM_REFERENCE_V1 };
  }

  private holds(ctx: KernelContext, roles: readonly string[]): boolean {
    return ctx.principal.type === "user" && roles.some((r) => ctx.principal.roles.includes(r));
  }
  private asksOwn(ctx: KernelContext): boolean {
    return [...this.own.values()].some((m) => this.holds(ctx, m.askRoles));
  }

  private now(): Date {
    return this.o.now?.() ?? new Date();
  }

  private isUser(ctx: KernelContext, role: string): boolean {
    return ctx.principal.type === "user" && ctx.principal.roles.includes(role);
  }

  /**
   * A full-tenant export, which needs the second ORG_OWNER (decision 4): `FULL_TENANT`, or a
   * DATASET scope naming every dataset of the map (the whole tenant by another name).
   */
  private isWholeTenant(scope: { type: string; ref: string | null }): boolean {
    return (
      scope.type === "FULL_TENANT" ||
      (scope.type === "DATASET" &&
        entitiesFor(this.o.map, scope).length === Object.keys(this.o.map.entities).length)
    );
  }

  /**
   * An export that a second person approves with a fresh second factor: the whole tenant, or one
   * that carries opened values (R1-D-605).
   */
  private needsSecond(scope: { type: string; ref: string | null }): boolean {
    return this.isWholeTenant(scope) || opensSealed(this.o.map, entitiesFor(this.o.map, scope));
  }

  private get profile(): FolderProfile {
    return this.o.profile ?? PLATFORM_REFERENCE_V1;
  }

  /** The restricted classes and the target a request asks for (PR-FBX-903). */
  private extrasOf(req: ExportRequest): {
    restricted: RestrictedFolderClass[];
    targetId: string | null;
  } {
    const asked = [...new Set(req.restricted ?? [])];
    const offered = restrictedClassesOf(this.profile) as string[];
    for (const c of asked)
      if (!offered.includes(c))
        throw new IpbError("IPB-EXP-001", {
          detail: `the folder profile ${this.profile.id} has no restricted folder of class ${String(c)}`,
          meta: { reason: "export_restricted_unknown" },
        });
    if (asked.length && (req.kind ?? "FULL") !== "FULL")
      throw new IpbError("IPB-EXP-002", {
        detail: "restricted folders are exported in full archives only",
        meta: { reason: "export_restricted_full_only" },
      });
    const d = req.destination ?? "download";
    let targetId: string | null = null;
    if (typeof d === "object" && d !== null && typeof d.targetId === "string")
      targetId = d.targetId;
    else if (d !== "download")
      throw new IpbError("IPB-EXP-002", {
        detail: "a destination is download or { targetId } of a registered storage target",
      });
    return { restricted: asked as RestrictedFolderClass[], targetId };
  }

  /** The datasets a job writes: its scope's, less restricted ones it did not ask for. */
  private jobEntities(job: JobRow): string[] {
    const asked = job.restricted_classes ?? [];
    const { map, profile } = this.under(job);
    if (job.own_map) return Object.keys(map.entities).sort();
    return entitiesFor(map, { type: job.scope_type, ref: job.scope_ref }).filter((name) => {
      const f = folderOf(profile, name);
      return !f.restricted || asked.includes(f.restricted);
    });
  }

  private scopeOf(req: ExportRequest): { type: string; ref: string | null } {
    this.extrasOf(req);
    if (req.kind !== undefined && !ARCHIVE_KINDS.includes(req.kind))
      throw new IpbError("IPB-EXP-002", { meta: { kind: String(req.kind) } });
    if (req.asOf !== undefined && !(req.asOf instanceof Date && !isNaN(req.asOf.getTime())))
      throw new IpbError("IPB-EXP-007", { meta: { reason: "export_as_of_invalid" } });
    const scope = { type: req.scope.type, ref: req.scope.ref ?? null };
    entitiesFor(this.o.map, scope);
    return scope;
  }

  /** The as-of instant and kind a request may ask for (IPB-EXP-007, IPB-EXP-008). */
  private async assertRequestable(
    tx: Tx,
    scope: { type: string; ref: string | null },
    req: ExportRequest,
  ): Promise<void> {
    if (req.asOf) {
      const r = await tx.query<{ now: Date; earliest: Date | null }>(
        `select now() as now,
                (select min(occurred_at) from audit.ledger where tenant_id = $1) as earliest`,
        [tx.ctx.tenantId],
      );
      const { now, earliest } = r.rows[0] as { now: Date; earliest: Date | null };
      if (req.asOf.getTime() > now.getTime())
        throw new IpbError("IPB-EXP-007", { meta: { reason: "export_as_of_future" } });
      if (earliest && req.asOf.getTime() < earliest.getTime())
        throw new IpbError("IPB-EXP-007", { meta: { reason: "export_as_of_before_audit" } });
      // A dataset with no as-of column changes in place: it has no past state to cut (the
      // snapshot checks again, for an instant that becomes past while the job waits).
      if (req.asOf.getTime() < now.getTime())
        for (const name of entitiesFor(this.o.map, scope)) {
          const e = this.o.map.entities[name];
          if (e && e.source !== "audit.ledger" && !e.asOf)
            throw new IpbError("IPB-EXP-007", {
              detail: `${name} changes in place and cannot be cut at a past instant`,
              meta: { dataset: name, reason: "export_as_of_not_cuttable" },
            });
        }
    }
    if ((req.kind ?? "FULL") !== "FULL" && !(await this.predecessorOf(tx, scope, req.asOf ?? null)))
      throw new IpbError("IPB-EXP-008", { meta: { reason: "export_chain_no_predecessor" } });
  }

  /** The latest archive of the same scope made before `asOf` (null: now), the chain's head. */
  private async predecessorOf(
    tx: Tx,
    scope: { type: string; ref: string | null },
    asOf: Date | null,
    own: { map: string | null; subject: string | null } = { map: null, subject: null },
  ): Promise<Predecessor | null> {
    const r = await tx.query<Predecessor>(
      `select a.id, a.as_of, a.pack_sha256, a.chain_seq, a.audit_heads
         from export.archive a join export.export_job j on j.id = a.job_id
        where a.scope_type = $1 and coalesce(j.scope_ref, '') = coalesce($2, '')
          and ($3::timestamptz is null or a.as_of < $3)
          and j.own_map is not distinct from $4 and j.subject_ref is not distinct from $5
        order by a.as_of desc, a.created_at desc, a.id desc limit 1`,
      [scope.type, scope.ref, asOf, own.map, own.subject],
    );
    return r.rows[0] ?? null;
  }

  /** `api.export`: open and daily jobs per requester (default 5 and 20). */
  private async assertWithinLimits(tx: Tx, requesterId: string): Promise<void> {
    const n = await tx.query<{ open: number; day: number }>(
      `select count(*) filter (where state = any($2))::int as open,
              count(*) filter (where created_at > now() - interval '1 day')::int as day
         from export.export_job where requester_id = $1`,
      [requesterId, OPEN_STATES],
    );
    const c = n.rows[0] ?? { open: 0, day: 0 };
    if (c.open >= (this.o.limits?.concurrent ?? 5) || c.day >= (this.o.limits?.perDay ?? 20))
      throw new IpbError("IPB-SEC-019", { meta: { limit: "api.export" } });
  }

  private async insertJob(
    tx: Tx,
    scope: { type: string; ref: string | null },
    req: ExportRequest,
    requester: { id: string; role: string },
    approvalId: string | null,
    alone?: { mfaAt: string },
    own?: { name: string; map: ExportMap; subject: string | null },
  ): Promise<ExportJob> {
    await this.assertWithinLimits(tx, requester.id);
    const { restricted, targetId } = this.extrasOf(req);
    if (targetId) await this.usableTarget(tx, targetId, "TENANT_ARCHIVE");
    const id = newId("exj");
    const kind = req.kind ?? "FULL";
    const r = await tx.query<JobRow>(
      `insert into export.export_job
         (id, tenant_id, scope_type, scope_ref, map_version, requester_id, requester_role,
          approval_id, state, kind, as_of, start_by, target_id, restricted_classes, own_map,
          subject_ref)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11,
               case when $9 = 'approved' then now() + make_interval(hours => $12) end, $13, $14, $15,
               $16)
       returning *`,
      [
        id,
        tx.ctx.tenantId,
        scope.type,
        scope.ref,
        (own?.map ?? this.o.map).map_version,
        requester.id,
        requester.role,
        approvalId,
        approvalId ? "requested" : "approved",
        kind,
        req.asOf ?? null,
        EXPORT_START_WITHIN_HOURS,
        targetId,
        restricted,
        own?.name ?? null,
        own?.subject ?? null,
      ],
    );
    await this.o.audit.record(tx, {
      action: "export.job.request",
      resourceType: "export_job",
      resourceId: id,
      after: {
        scope_type: scope.type,
        map_version: (own?.map ?? this.o.map).map_version,
        requester_role: requester.role,
        ...(own ? { own_map: own.name, subject_ref: own.subject } : {}),
        approval_id: approvalId,
        kind,
        as_of: req.asOf?.toISOString() ?? null,
        target_id: targetId,
        restricted_classes: restricted,
      },
    });
    // An action of its own: the ledger keeps only a digest of the detail, and an auditor must see
    // which full exports one person made.
    if (alone)
      await this.o.audit.record(tx, {
        action: "export.job.sole_member",
        resourceType: "export_job",
        resourceId: id,
        after: { mfa_at: alone.mfaAt },
      });
    const SPEC: Record<RestrictedFolderClass, string> = {
      hr: "HR",
      legal: "LEGAL",
      collections: "FINANCIAL",
    };
    await this.event(
      tx,
      "ExportRequested",
      ExportRequestedData.parse({
        job_id: id,
        scope_type: scope.type,
        data_classes: ["INTERNAL", "CONFIDENTIAL", ...restricted.map((c) => SPEC[c])],
        destination_type: targetId ? "storage_target" : "download",
        requester_role: requester.role,
      }),
    );
    return toJob(r.rows[0] as JobRow);
  }

  private secondOwnerNeeded(): IpbError {
    return new IpbError("IPB-EXP-010", {
      detail:
        "an export of the whole tenant, or with opened values, needs a second ORG_OWNER: submit it for approval",
      meta: { reason: "export_second_approver_required" },
    });
  }

  /** When the MFA of a step-up of at most 300 seconds was done (seconds), or IPB-EXP-010. */
  private freshStepUp(stepUp: ExportStepUp | undefined, what: string): number {
    const mfaAt = stepUp?.authTime ?? stepUp?.iat ?? Number.NaN;
    // Up to 30 s ahead is the identity provider's clock, not a future step-up.
    const age = this.now().getTime() / 1000 - mfaAt;
    if (stepUp?.mfa !== true || !(age >= -30 && age <= EXPORT_STEP_UP_MAX_AGE_SECONDS))
      throw new IpbError("IPB-EXP-010", {
        detail: `${what} needs an MFA step-up within 300 seconds`,
        meta: { reason: "export_step_up_required", step_up: true, required_acr: "mfa" },
      });
    return Math.min(mfaAt, this.now().getTime() / 1000);
  }

  /**
   * The asker is the only member of the tenant, and its ORG_OWNER, by the platform's own table. A
   * member whose account is disabled counts too; a tenant with no memberships there is refused.
   */
  private async assertAlone(tx: Tx, stepUp?: ExportStepUp): Promise<{ mfaAt: string }> {
    const r = await tx.query<{ user_id: string; owner: boolean }>(
      `select user_id, $2 = any(roles) as owner from tenancy.membership where tenant_id = $1 limit 2`,
      [tx.ctx.tenantId, EXPORT_DIRECT_ROLE],
    );
    const [only] = r.rows;
    if (r.rows.length !== 1 || only?.user_id !== tx.ctx.principal.id || !only.owner)
      throw this.secondOwnerNeeded();
    const mfaAt = this.freshStepUp(stepUp, "a full export by the only member");
    return { mfaAt: new Date(mfaAt * 1000).toISOString() };
  }

  /**
   * An ORG_OWNER records an export job for their tenant (R0) and it is enqueued. A FULL_TENANT
   * export is refused here (IPB-EXP-010): it is `submit`ted for a second ORG_OWNER. The one
   * exception is the only member of a `personalWorkspace`, who passes their own `stepUp` (MFA within
   * 300 seconds); `reason: "export_step_up_required"` says that the step-up is all that is missing.
   */
  async request(ctx: KernelContext, req: ExportRequest, stepUp?: ExportStepUp): Promise<ExportJob> {
    if (!this.isUser(ctx, EXPORT_DIRECT_ROLE))
      throw new IpbError("IPB-EXP-005", {
        detail: "only ORG_OWNER exports directly; ORG_ADMIN submits a request for approval",
      });
    const scope = this.scopeOf(req);
    if (this.extrasOf(req).restricted.length)
      throw new IpbError("IPB-EXP-001", {
        detail: "a restricted folder needs a second approver: submit the export for approval",
        meta: { reason: "export_second_approver_required" },
      });
    const whole = this.needsSecond(scope);
    // Asked outside the transaction: the product's answer may take a query of its own.
    if (whole && (await this.o.personalWorkspace?.is(ctx.tenantId)) !== true)
      throw this.secondOwnerNeeded();
    const job = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const alone = whole ? await this.assertAlone(tx, stepUp) : undefined;
        await this.assertRequestable(tx, scope, req);
        const made = await this.insertJob(
          tx,
          scope,
          req,
          { id: ctx.principal.id, role: EXPORT_DIRECT_ROLE },
          null,
          alone,
        );
        if (alone)
          await this.o.personalWorkspace!.tell(tx, {
            jobId: made.id,
            userId: ctx.principal.id,
            requestedAt: this.now().toISOString(),
          });
        return made;
      },
      { action: "export.job.request" },
    );
    await this.o.enqueue?.(ctx.tenantId, job.id);
    return job;
  }

  /**
   * Ask for an export through maker-checker: an ORG_ADMIN for any scope (R2, checked by an
   * ORG_OWNER), an ORG_OWNER for FULL_TENANT (checked by another ORG_OWNER with a fresh MFA
   * step-up, through `decide`). The job is recorded now as `requested`; the approval makes it
   * `approved` and the next `sweep` enqueues it; a rejection makes it `rejected`.
   */
  async submit(
    ctx: KernelContext,
    req: ExportRequest,
  ): Promise<{ approvalId: string; jobId: string }> {
    const scope = this.scopeOf(req);
    const full = this.needsSecond(scope);
    const { restricted } = this.extrasOf(req);
    const role = this.isUser(ctx, EXPORT_REQUEST_ROLE)
      ? EXPORT_REQUEST_ROLE
      : (full || restricted.length) && this.isUser(ctx, EXPORT_DIRECT_ROLE)
        ? EXPORT_DIRECT_ROLE
        : null;
    if (role && restricted.length) {
      const missing = restricted.filter((c) => !ctx.principal.roles.includes(restrictedRole(c)));
      if (missing.length)
        throw new IpbError("IPB-EXP-001", {
          detail: `asking for a restricted folder needs ${missing.map(restrictedRole).join(", ")}`,
          meta: { reason: "export_restricted_permission" },
        });
      if (!this.o.kms)
        throw new IpbError("IPB-EXP-001", {
          detail: "no KMS is configured for restricted folders",
          meta: { reason: "export_restricted_unavailable" },
        });
    }
    if (!role || !this.o.approvals)
      throw new IpbError("IPB-EXP-005", {
        detail:
          "ORG_ADMIN submits an export request, and ORG_OWNER a full-tenant one, through maker-checker",
      });
    const approvals = this.o.approvals;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.assertWithinLimits(tx, ctx.principal.id);
        await this.assertRequestable(tx, scope, req);
        const { id } = await approvals.request(tx, {
          action: restricted.length
            ? EXPORT_RESTRICTED_ACTION
            : full
              ? EXPORT_FULL_TENANT_ACTION
              : EXPORT_APPROVAL_ACTION,
          riskClass: restricted.length ? "R3" : "R2",
          payload: {
            scopeType: scope.type,
            scopeRef: scope.ref,
            mapVersion: this.o.map.map_version,
            kind: req.kind ?? "FULL",
            asOf: req.asOf?.toISOString() ?? null,
            ...(restricted.length ? { restricted, full } : {}),
          },
          ...(restricted.length
            ? {
                levels: restricted.map((c) => ({
                  checkerRoles: [restrictedRole(c), EXPORT_DIRECT_ROLE],
                  checkers: 1,
                })),
              }
            : {}),
          summary: `Export (${scope.type}${scope.ref ? ` ${scope.ref}` : ""}, ${req.kind ?? "FULL"}) under ${this.o.map.map_version}, requested by an ${role}${restricted.length ? `; includes restricted folders (${restricted.join(", ")}), each approved by a holder of its class or an ORG_OWNER` : ""}${full ? "; needs a second ORG_OWNER with MFA" : ""}`,
        });
        await this.o.audit.record(tx, {
          action: "export.job.submit",
          resourceType: "approval_request",
          resourceId: id,
          after: { scope_type: scope.type, map_version: this.o.map.map_version },
        });
        const job = await this.insertJob(tx, scope, req, { id: ctx.principal.id, role }, id);
        return { approvalId: id, jobId: job.id };
      },
      { action: "export.job.submit" },
    );
  }

  /**
   * Ask for an export under a map of the product's own (PR-OH-35): a holder of one of its `askRoles`,
   * always for approval by another person who holds one of its `approveRoles` (through `decide`; with
   * an MFA step-up when the map opens sealed values). `subject` limits every entity to one subject.
   */
  async submitOwn(
    ctx: KernelContext,
    req: OwnExportRequest,
  ): Promise<{ approvalId: string; jobId: string }> {
    const m = this.own.get(req.map);
    if (!m) throw new IpbError("IPB-EXP-002", { meta: { reason: "export_own_map_unknown" } });
    const role = m.askRoles.find((r) => this.isUser(ctx, r));
    const approvals = this.o.approvals;
    if (!role || !approvals) throw new IpbError("IPB-EXP-005");
    const perSubject = Object.values(m.map.entities).some((e) => e.subject);
    // An id, never a name: it is written to the ledger, the approval and the README.
    if (
      perSubject !== (req.subject !== undefined) ||
      !/^[A-Za-z0-9_:-]{1,64}$/.test(req.subject ?? "x")
    )
      throw new IpbError("IPB-EXP-002", {
        detail: perSubject ? "name the id of one subject" : "this export is not for one subject",
        meta: { reason: "export_own_map_subject" },
      });
    const entities = Object.keys(m.map.entities).sort();
    const full = opensSealed(m.map, entities);
    const scope = { type: "DATASET", ref: entities.join(",") };
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const { id } = await approvals.request(tx, {
          action: EXPORT_OWN_MAP_ACTION,
          riskClass: full ? "R3" : "R2",
          payload: {
            map: req.map,
            mapVersion: m.map.map_version,
            subject: req.subject ?? null,
            full,
          },
          levels: [{ checkerRoles: [...m.approveRoles], checkers: 1 }],
          summary: `Export under ${m.map.map_version}${req.subject ? ` of ${req.subject}` : ""}, requested by a ${role}${full ? "; it carries values the product keeps encrypted, so its approver needs MFA" : ""}`,
        });
        await this.o.audit.record(tx, {
          action: "export.job.submit",
          resourceType: "approval_request",
          resourceId: id,
          after: { map_version: m.map.map_version, subject_ref: req.subject ?? null },
        });
        const job = await this.insertJob(
          tx,
          scope,
          { scope },
          { id: ctx.principal.id, role },
          id,
          undefined,
          { name: req.map, map: m.map, subject: req.subject ?? null },
        );
        return { approvalId: id, jobId: job.id };
      },
      { action: "export.job.submit" },
    );
  }

  /** The own map an approval asks for, by its job. */
  private async ownOf(ctx: KernelContext, approvalId: string): Promise<OwnExportMap | undefined> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<{ own_map: string | null }>(
        "select own_map from export.export_job where approval_id = $1",
        [approvalId],
      ),
    );
    return this.own.get(r.rows[0]?.own_map ?? "");
  }

  /**
   * An ORG_OWNER decides an export request. For a FULL_TENANT export the approver passes the step-up
   * of their verified session (`mfa` true, issued within 300 seconds), which is recorded and which
   * the approval's executor requires; the maker may never decide (IPB-EXP-011,
   * `export_self_approval`). A rejection makes the job `rejected`.
   */
  async decide(
    ctx: KernelContext,
    approvalId: string,
    decision: "approve" | "reject",
    stepUp?: ExportStepUp,
    reason?: string,
  ): Promise<ExportJob> {
    const approvals = this.o.approvals;
    const restrictedChecker =
      ctx.principal.type === "user" &&
      RESTRICTED_FOLDER_CLASSES.some((c) => ctx.principal.roles.includes(restrictedRole(c)));
    const ownChecker = [...this.own.values()].some((m) => this.holds(ctx, m.approveRoles));
    if (!approvals || !(this.isUser(ctx, EXPORT_DIRECT_ROLE) || restrictedChecker || ownChecker))
      throw new IpbError("IPB-EXP-005");
    const rec = await approvals.get(ctx, approvalId);
    if (
      rec.action !== EXPORT_APPROVAL_ACTION &&
      rec.action !== EXPORT_FULL_TENANT_ACTION &&
      rec.action !== EXPORT_RESTRICTED_ACTION &&
      rec.action !== EXPORT_OWN_MAP_ACTION
    )
      throw new NotFoundError("export request");
    const own =
      rec.action === EXPORT_OWN_MAP_ACTION ? await this.ownOf(ctx, approvalId) : undefined;
    if (rec.action === EXPORT_OWN_MAP_ACTION) {
      if (!own || !this.holds(ctx, own.approveRoles)) throw new IpbError("IPB-EXP-005");
    } else if (rec.action === EXPORT_RESTRICTED_ACTION) {
      if (!this.isUser(ctx, EXPORT_DIRECT_ROLE) && !restrictedChecker)
        throw new IpbError("IPB-EXP-005");
    } else if (!this.isUser(ctx, EXPORT_DIRECT_ROLE)) throw new IpbError("IPB-EXP-005");
    if (rec.makerId === ctx.principal.id)
      throw new IpbError(rec.action === EXPORT_RESTRICTED_ACTION ? "IPB-EXP-001" : "IPB-EXP-011", {
        meta: { reason: "export_self_approval" },
      });
    let full =
      rec.action === EXPORT_FULL_TENANT_ACTION ||
      (own !== undefined && opensSealed(own.map, Object.keys(own.map.entities)));
    if (rec.action === EXPORT_RESTRICTED_ACTION) {
      const j = await this.o.kernel.read(ctx, (tx) =>
        tx.query<{ scope_type: string; scope_ref: string | null }>(
          "select scope_type, scope_ref from export.export_job where approval_id = $1",
          [approvalId],
        ),
      );
      const row = j.rows[0];
      full = row ? this.needsSecond({ type: row.scope_type, ref: row.scope_ref }) : false;
    }
    if (full && decision === "approve") {
      const iat = this.freshStepUp(stepUp, "approving this export");
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          await tx.query(
            `insert into export.approval_step_up (approval_id, tenant_id, checker_id, mfa_at)
             values ($1, $2, $3, to_timestamp($4))
             on conflict (approval_id, checker_id)
             do update set mfa_at = excluded.mfa_at, recorded_at = now()`,
            [approvalId, ctx.tenantId, ctx.principal.id, iat],
          );
          await this.o.audit.record(tx, {
            action: "export.approval.step_up",
            resourceType: "approval_request",
            resourceId: approvalId,
            after: { mfa_at: new Date(iat * 1000).toISOString() },
          });
        },
        { action: "export.approval.step_up" },
      );
    }
    await approvals.decide(ctx, approvalId, decision, reason);
    if (decision === "reject")
      await this.o.kernel.mutate(ctx, (tx) => this.endRequested(tx, approvalId, "rejected"), {
        action: "export.job.reject",
      });
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<JobRow>("select * from export.export_job where approval_id = $1", [
        approvalId,
      ]);
      if (!r.rows[0]) throw new NotFoundError("export job");
      return toJob(r.rows[0]);
    });
  }

  /** A requested job whose approval ended without approval: `rejected`, `cancelled` or `expired`. */
  private async endRequested(
    tx: Tx,
    approvalId: string,
    state: "rejected" | "cancelled" | "expired",
  ): Promise<void> {
    const r = await tx.query<{ id: string }>(
      `update export.export_job set state = $2, finished_at = now()
        where approval_id = $1 and state = 'requested' returning id`,
      [approvalId, state],
    );
    for (const j of r.rows)
      await this.o.audit.record(tx, {
        action: `export.job.${state === "rejected" ? "reject" : state === "cancelled" ? "cancel" : "expire"}`,
        resourceType: "export_job",
        resourceId: j.id,
        after: { state, approval_id: approvalId },
      });
  }

  /**
   * The approved request's executor, in the approving transaction: the job becomes `approved`. A
   * FULL_TENANT approval also needs every approving checker's MFA step-up recorded within 300
   * seconds (through `decide`); without it the approval is refused and rolled back (IPB-EXP-010).
   */
  private async executeApproved(tx: Tx, approvalId: string, full: boolean): Promise<void> {
    if (full) {
      const r = await tx.query<{ checker_id: string; fresh: boolean | null }>(
        `select d.checker_id,
                s.mfa_at >= now() - make_interval(secs => $2)
                  and s.mfa_at <= now() + interval '30 seconds' as fresh
           from tenancy.approval_decision d
           left join export.approval_step_up s
             on s.approval_id = d.request_id and s.checker_id = d.checker_id
          where d.request_id = $1 and d.decision = 'approve'`,
        [approvalId, EXPORT_STEP_UP_MAX_AGE_SECONDS],
      );
      if (!r.rows.length || r.rows.some((x) => x.fresh !== true))
        throw new IpbError("IPB-EXP-010", {
          detail: "a full-tenant export approver needs an MFA step-up within 300 seconds",
          meta: { reason: "export_second_approver_required", step_up: true },
        });
    }
    const r = await tx.query<{ id: string }>(
      `update export.export_job
          set state = 'approved', start_by = now() + make_interval(hours => $2)
        where approval_id = $1 and state = 'requested' returning id`,
      [approvalId, EXPORT_START_WITHIN_HOURS],
    );
    if (!r.rows[0]) throw new NotFoundError("export job");
    await this.o.audit.record(tx, {
      action: "export.job.approve",
      resourceType: "export_job",
      resourceId: r.rows[0].id,
      after: { state: "approved", approval_id: approvalId },
    });
  }

  /**
   * Cancel a job before its snapshot starts: its requester or an ORG_OWNER. A job still waiting
   * for its approval has the approval cancelled too.
   */
  async cancel(
    ctx: KernelContext,
    jobId: string,
    reason = "cancelled by the requester",
  ): Promise<ExportJob> {
    const owner = this.isUser(ctx, EXPORT_DIRECT_ROLE);
    if (!owner && !this.isUser(ctx, EXPORT_REQUEST_ROLE) && !this.asksOwn(ctx))
      throw new IpbError("IPB-EXP-005");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<JobRow>(
          "select * from export.export_job where id = $1 for update",
          [jobId],
        );
        const j = r.rows[0];
        if (!j) throw new NotFoundError("export job");
        if (!owner && (j.requester_id !== ctx.principal.id || !this.mayAsk(ctx, j.own_map)))
          throw new IpbError("IPB-EXP-005");
        if (j.state !== "requested" && j.state !== "approved")
          throw new IpbError("IPB-EXP-002", {
            detail: `a job in state ${j.state} can no longer be cancelled`,
            meta: { reason: "export_not_cancellable", state: j.state },
          });
        if (j.state === "requested" && j.approval_id && this.o.approvals) {
          const a = await tx.query<{ state: string }>(
            "select state from tenancy.approval_request where id = $1",
            [j.approval_id],
          );
          if (a.rows[0]?.state === "pending" || a.rows[0]?.state === "approved")
            await this.o.approvals.cancelIn(tx, j.approval_id, reason);
        }
        const u = await tx.query<JobRow>(
          `update export.export_job set state = 'cancelled', finished_at = now()
            where id = $1 returning *`,
          [jobId],
        );
        await this.o.audit.record(tx, {
          action: "export.job.cancel",
          resourceType: "export_job",
          resourceId: jobId,
          before: { state: j.state },
          after: { state: "cancelled" },
        });
        return toJob(u.rows[0] as JobRow);
      },
      { action: "export.job.cancel" },
    );
  }

  /**
   * The worker: snapshot, render, package, sign and deliver, each part recorded, so a re-run
   * (a retried message, or the sweep after a crash) skips what is done. Idempotent per job.
   */
  async run(tenantId: string, jobId: string): Promise<ExportJob> {
    const ctx = exportWorkerContext(tenantId);
    // A job that has ended, waits for its approval or is held by another worker is left as it is,
    // without a transaction to ledger.
    const peek = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<
        JobRow & { approval_state: string | null; held: boolean; due: boolean }
      >(
        `select j.*, a.state as approval_state,
                j.start_by is not null and j.start_by < now() as due,
                j.lease_until is not null and j.lease_until >= now() as held
           from export.export_job j
           left join tenancy.approval_request a on a.id = j.approval_id
          where j.id = $1`,
        [jobId],
      );
      return r.rows[0];
    });
    if (!peek) throw new NotFoundError("export job");
    if (!(peek.state === "approved" || runnableState(peek)) || peek.held)
      return this.get(ctx, jobId);
    // A job whose day to start has passed needs no key to end.
    if (!(peek.state === "approved" && peek.due) && !(await this.keyThere(ctx, peek)))
      return this.get(ctx, jobId);
    const job = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const cur = await tx.query<JobRow & { approval_state: string | null; due: boolean }>(
          `select j.*, a.state as approval_state,
                  j.start_by is not null and j.start_by < now() as due
             from export.export_job j
             left join tenancy.approval_request a on a.id = j.approval_id
            where j.id = $1 for update of j`,
          [jobId],
        );
        const j = cur.rows[0];
        if (!j) throw new NotFoundError("export job");
        if (j.state === "approved" && j.due) {
          await tx.query(
            "update export.export_job set state = 'expired', finished_at = now() where id = $1",
            [jobId],
          );
          await this.o.audit.record(tx, {
            action: "export.job.expire",
            resourceType: "export_job",
            resourceId: jobId,
            after: { state: "expired" },
          });
          return undefined;
        }
        if (!(j.state === "approved" || runnableState(j))) {
          // Another worker ended it after the check above.
          await this.o.audit.record(tx, {
            action: "export.job.start",
            resourceType: "export_job",
            resourceId: jobId,
            after: { started: false, state: j.state },
          });
          return undefined;
        }
        const r = await tx.query<JobRow>(
          `update export.export_job
              set state = case when state in ('requested', 'approved', 'running') then 'snapshot'
                               else state end,
                  started_at = coalesce(started_at, now()),
                  lease_until = now() + make_interval(secs => $2),
                  lease_token = $3
            where id = $1 and (lease_until is null or lease_until < now()) returning *`,
          [jobId, EXPORT_LEASE_SECONDS, Buffer.from(randomBytes(16)).toString("hex")],
        );
        await this.o.audit.record(tx, {
          action: "export.job.start",
          resourceType: "export_job",
          resourceId: jobId,
          after: { started: Boolean(r.rows[0]), step: r.rows[0]?.state ?? null },
        });
        return r.rows[0];
      },
      { action: "export.job.start" },
    );
    if (!job) return this.get(ctx, jobId);
    try {
      await this.runSteps(ctx, job);
    } catch (e) {
      if (!(e instanceof LeaseLost)) throw e;
    }
    return this.get(ctx, jobId);
  }

  /** False when the tenant's own key cannot be used now; the job says so until a run goes on. */
  private async keyThere(ctx: KernelContext, job: JobRow): Promise<boolean> {
    if (!this.o.keyGate) return true;
    let there = true;
    try {
      await this.o.keyGate(ctx);
    } catch (e) {
      if (codeOf(e) !== "IPB-KMS-001") throw e;
      there = false;
    }
    const code = there ? null : EXPORT_KEY_UNAVAILABLE;
    // Written once, not at each try.
    if (job.error_code !== code)
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          await tx.query(
            `update export.export_job set error_code = $2
              where id = $1 and finished_at is null and (lease_until is null or lease_until < now())`,
            [job.id, code],
          );
          await this.o.audit.record(tx, {
            action: there ? "export.job.key_back" : "export.job.key_unavailable",
            resourceType: "export_job",
            resourceId: job.id,
            after: { state: job.state, error: code },
          });
        },
        { action: "export.job.key" },
      );
    return there;
  }

  private async runSteps(ctx: KernelContext, job: JobRow): Promise<void> {
    const jobId = job.id;
    let state = job.state as Step;
    // A package staged by a version that never asked about legal holds is made, and signed, again.
    if (await this.packagedUnasked(ctx, jobId))
      for (const s of ["package", "sign"] as const)
        if (EXPORT_STEPS.indexOf(s) <= EXPORT_STEPS.indexOf(state))
          await this.runStep(ctx, job, s, true);
    while ((EXPORT_STEPS as readonly string[]).includes(state)) {
      await this.runStep(ctx, job, state);
      const next = EXPORT_STEPS[EXPORT_STEPS.indexOf(state) + 1];
      if (!next) break;
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const u = await tx.query(
            `update export.export_job set state = $2,
                    lease_until = now() + make_interval(secs => $3)
              where id = $1 and state = $4 and lease_token = $5`,
            [jobId, next, EXPORT_LEASE_SECONDS, state, job.lease_token],
          );
          if (!u.rowCount) throw new LeaseLost();
          await this.o.audit.record(tx, {
            action: "export.job.step",
            resourceType: "export_job",
            resourceId: jobId,
            before: { state },
            after: { state: next },
          });
        },
        { action: "export.job.step" },
      );
      state = next;
    }
  }

  /**
   * Inside a job's write: renew the worker's lease, or throw `LeaseLost` (rolling the write back)
   * when another worker holds the job or it has ended.
   */
  private async fence(tx: Tx, job: JobRow): Promise<void> {
    const r = await tx.query(
      `update export.export_job set lease_until = now() + make_interval(secs => $3)
        where id = $1 and lease_token = $2 and state = any($4::text[])`,
      [job.id, job.lease_token, EXPORT_LEASE_SECONDS, EXPORT_STEPS],
    );
    if (!r.rowCount) throw new LeaseLost();
  }

  private async parts(
    ctx: KernelContext,
    jobId: string,
    step: Step,
  ): Promise<Map<string, { state: string; attempts: number; stage_key: string | null }>> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{
        dataset: string;
        state: string;
        attempts: number;
        stage_key: string | null;
      }>(
        "select dataset, state, attempts, stage_key from export.job_part where job_id = $1 and step = $2",
        [jobId, step],
      );
      return new Map(r.rows.map((x) => [x.dataset, x]));
    });
  }

  /** Stage a part's output and mark it done, in one transaction after the object is stored. */
  private async finishPart(
    ctx: KernelContext,
    job: JobRow,
    dataset: string,
    step: Step,
    body: Buffer | null,
  ): Promise<void> {
    let key: string | null = null;
    if (body) {
      key = storageKey(ctx.tenantId, "export_stage", newId("stg").slice(4), "json");
      await this.o.storage.put(key, body, {
        bucketClass: "CONFIDENTIAL",
        contentType: "application/json",
        sha256: sha256Hex(body),
      });
    }
    const jobId = job.id;
    const replaced = await this.o.kernel
      .mutate(
        ctx,
        async (tx) => {
          await this.fence(tx, job);
          const prior = await tx.query<{ stage_key: string | null }>(
            `select stage_key from export.job_part
            where job_id = $1 and dataset = $2 and step = $3 for update`,
            [jobId, dataset, step],
          );
          await tx.query(
            `insert into export.job_part (job_id, tenant_id, dataset, step, state, attempts, stage_key)
           values ($1, $2, $3, $4, 'done', 1, $5)
           on conflict (job_id, dataset, step) do update
             set state = 'done', attempts = export.job_part.attempts + 1,
                 stage_key = excluded.stage_key, last_error = null, updated_at = now()`,
            [jobId, ctx.tenantId, dataset, step, key],
          );
          await this.o.audit.record(tx, {
            action: "export.job.part",
            resourceType: "export_job",
            resourceId: jobId,
            after: { dataset, step, state: "done" },
          });
          return prior.rows[0]?.stage_key ?? null;
        },
        { action: "export.job.part" },
      )
      .catch(async (e: unknown) => {
        // Not recorded: the staged object is nobody's.
        if (key) await this.o.storage.delete(key).catch(() => undefined);
        throw e;
      });
    // A part staged again (its step was retried) replaces its earlier object.
    if (replaced && replaced !== key) await this.o.storage.delete(replaced).catch(() => undefined);
  }

  /** Record a part's failure; its third, or one no retry can change, ends the job. */
  private async failPart(
    ctx: KernelContext,
    job: JobRow,
    dataset: string,
    step: Step,
    e: unknown,
  ): Promise<void> {
    if (e instanceof LeaseLost) return;
    const jobId = job.id;
    const code = codeOf(e);
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.fence(tx, job);
        const r = await tx.query<{ attempts: number }>(
          `insert into export.job_part (job_id, tenant_id, dataset, step, state, attempts, last_error)
           values ($1, $2, $3, $4, 'pending', 1, $5)
           on conflict (job_id, dataset, step) do update
             set attempts = export.job_part.attempts + 1, last_error = excluded.last_error,
                 updated_at = now()
           returning attempts`,
          [jobId, ctx.tenantId, dataset, step, code],
        );
        const attempts = r.rows[0]?.attempts ?? 1;
        const final = FINAL_CODES.has(code) || attempts >= EXPORT_PART_MAX_ATTEMPTS;
        await this.o.audit.record(tx, {
          action: "export.job.part_fail",
          resourceType: "export_job",
          resourceId: jobId,
          after: { dataset, step, attempts, error: code },
        });
        if (!final) {
          // Let another attempt take the job over at once.
          await tx.query(
            "update export.export_job set lease_until = null where id = $1 and lease_token = $2",
            [jobId, job.lease_token],
          );
          return;
        }
        const label = FINAL_CODES.has(code) || code === "IPB-EXP-003" ? code : "IPB-EXP-009";
        await tx.query(
          `update export.job_part set state = 'failed' where job_id = $1 and dataset = $2 and step = $3`,
          [jobId, dataset, step],
        );
        await tx.query(
          `update export.export_job set state = 'failed', finished_at = now(), error_code = $2,
                  failed_dataset = $3, failed_step = $4, lease_until = null
            where id = $1 and lease_token = $5`,
          [jobId, label, dataset, step, job.lease_token],
        );
        await this.o.audit.record(tx, {
          action: "export.job.fail",
          resourceType: "export_job",
          resourceId: jobId,
          after: { error: label, dataset, step, attempts },
        });
      },
      { action: "export.job.fail" },
    );
    if (FINAL_CODES.has(code) || (await this.get(ctx, jobId)).state === "failed")
      await this.dropStage(ctx, jobId);
  }

  private async stageOf<T>(key: string | null | undefined): Promise<T> {
    if (!key) throw new Error("a finished part has no staged output");
    return stageDecode<T>((await this.o.storage.get(key)).body);
  }

  /** Delete a job's staged outputs (best effort; the archive itself is what is kept). */
  private async dropStage(ctx: KernelContext, jobId: string): Promise<number> {
    await this.dropParts(ctx, jobId);
    const keys = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{ stage_key: string }>(
        "select stage_key from export.job_part where job_id = $1 and stage_key is not null",
        [jobId],
      );
      return r.rows.map((x) => x.stage_key);
    });
    if (!keys.length) return 0;
    for (const k of keys) await this.o.storage.delete(k).catch(() => undefined);
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          "update export.job_part set stage_key = null where job_id = $1 and stage_key = any($2::text[])",
          [jobId, keys],
        );
        await this.o.audit.record(tx, {
          action: "export.job.stage_drop",
          resourceType: "export_job",
          resourceId: jobId,
          after: { parts: keys.length },
        });
      },
      { action: "export.job.stage_drop" },
    );
    return keys.length;
  }

  /**
   * After a job ended: the lists it went on from, and, when it made no archive, the parts it had
   * stored. A file that cannot be deleted now stays on record for the next sweep.
   */
  private async dropParts(ctx: KernelContext, jobId: string): Promise<void> {
    const left = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{
        number: number;
        storage_key: string;
        stage_key: string | null;
        lost: boolean;
      }>(
        `select p.number, p.storage_key, p.stage_key, j.archive_id is null as lost
           from export.archive_part p join export.export_job j on j.id = p.job_id
          where p.job_id = $1 and j.finished_at is not null
            and (p.stage_key is not null or (j.archive_id is null and p.dropped_at is null))
          order by p.number`,
        [jobId],
      );
      return r.rows;
    });
    if (!left.length) return;
    const done: number[] = [];
    for (const p of left) {
      try {
        if (p.stage_key) await this.o.storage.delete(p.stage_key);
        if (p.lost) await this.o.storage.delete(p.storage_key);
        done.push(p.number);
      } catch {
        // The next sweep tries it again.
      }
    }
    if (!done.length) return;
    const lost = left[0]?.lost === true;
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          `update export.archive_part
              set stage_key = null, dropped_at = case when $3 then coalesce(dropped_at, now()) else dropped_at end
            where job_id = $1 and number = any($2::int[])`,
          [jobId, done, lost],
        );
        await this.o.audit.record(tx, {
          action: "export.job.part_drop",
          resourceType: "export_job",
          resourceId: jobId,
          after: { parts: done.length, files_deleted: lost },
        });
      },
      { action: "export.job.part_drop" },
    );
  }

  /** How a job's files go into parts, going on behind the parts that an earlier run stored. */
  private async partOptions(
    ctx: KernelContext,
    job: JobRow,
    asOf: Date,
  ): Promise<PartOptions | undefined> {
    if (job.target_id) return undefined;
    const kept = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{ stage_key: string | null; stored: boolean }>(
        `select stage_key, stored_at is not null as stored from export.archive_part
          where job_id = $1 order by number`,
        [job.id],
      );
      return r.rows;
    });
    // Switched off after a part was stored: the job still ends as it began.
    if (!this.o.attachmentParts && !kept.length) return undefined;
    const done: PartCheckpoint[] = [];
    for (const p of kept) {
      if (!p.stored) break;
      done.push(await this.stageOf<PartCheckpoint>(p.stage_key));
    }
    return {
      bytes: this.o.attachmentParts?.bytes ?? PARTS_DEFAULT_BYTES,
      entryTime: asOf,
      done,
      store: (zip, c) => this.storePart(ctx, job, zip, c),
    };
  }

  /** Its row first, then the file, then the row says that it is complete. */
  private async storePart(
    ctx: KernelContext,
    job: JobRow,
    zip: Buffer,
    c: PartCheckpoint,
  ): Promise<void> {
    const { part } = c;
    const key = storageKey(ctx.tenantId, "export", newId("arp").slice(4), "zip");
    const stage = storageKey(ctx.tenantId, "export_stage", newId("stg").slice(4), "json");
    const audit = (tx: Tx, action: string) =>
      this.o.audit.record(tx, {
        action,
        resourceType: "export_job",
        resourceId: job.id,
        after: { part: part.number, sha256: part.sha256, bytes: part.bytes, files: part.files },
      });
    const before = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.fence(tx, job);
        // A run that stopped in the middle of this part left its row, and perhaps its files.
        const old = await tx.query<{ storage_key: string; stage_key: string | null }>(
          `select storage_key, stage_key from export.archive_part
            where job_id = $1 and number = $2 for update`,
          [job.id, part.number],
        );
        await tx.query(
          `insert into export.archive_part
             (job_id, tenant_id, number, storage_key, stage_key, sha256, bytes, files)
           values ($1, $2, $3, $4, $5, $6, $7, $8)
           on conflict (job_id, number) do update
             set storage_key = excluded.storage_key, stage_key = excluded.stage_key,
                 sha256 = excluded.sha256, bytes = excluded.bytes, files = excluded.files`,
          [job.id, ctx.tenantId, part.number, key, stage, part.sha256, part.bytes, part.files],
        );
        await audit(tx, "export.job.part_begin");
        return old.rows[0];
      },
      { action: "export.job.part_begin" },
    );
    for (const k of [before?.storage_key, before?.stage_key])
      if (k) await this.o.storage.delete(k).catch(() => undefined);
    await this.o.storage.put(key, zip, {
      bucketClass: "CONFIDENTIAL",
      contentType: "application/zip",
      sha256: part.sha256,
    });
    const list = stageEncode(c);
    await this.o.storage.put(stage, list, {
      bucketClass: "CONFIDENTIAL",
      contentType: "application/json",
      sha256: sha256Hex(list),
    });
    await this.o.kernel
      .mutate(
        ctx,
        async (tx) => {
          await this.fence(tx, job);
          await tx.query(
            "update export.archive_part set stored_at = now() where job_id = $1 and number = $2 and storage_key = $3",
            [job.id, part.number, key],
          );
          await audit(tx, "export.job.part_store");
        },
        { action: "export.job.part_store" },
      )
      .catch(async (e: unknown) => {
        // Another worker has the job, and its row names a file of its own: nobody would know this one.
        if (e instanceof LeaseLost)
          for (const k of [key, stage]) await this.o.storage.delete(k).catch(() => undefined);
        throw e;
      });
  }

  private async packagedUnasked(ctx: KernelContext, jobId: string): Promise<boolean> {
    const key = (await this.parts(ctx, jobId, "package")).get("*")?.stage_key;
    return Boolean(key) && !(await this.stageOf<StagedPackage>(key)).holdsAsked;
  }

  /** The product's answer about legal holds, or an error once it has taken too long. */
  private async askLegalHolds(q: LegalHoldQuery): Promise<LegalHoldStatement | null> {
    if (!this.o.legalHolds) return null;
    const ms = this.o.legalHoldTimeoutMs ?? EXPORT_LEGAL_HOLD_TIMEOUT_MS;
    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        this.o.legalHolds(q),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error(`legalHolds: no answer in ${ms} ms`)), ms);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** For a step that can take long: renews the job's lease once a minute. */
  private leaseTick(ctx: KernelContext, job: JobRow): () => Promise<void> {
    let last = Date.now();
    return async () => {
      if (Date.now() - last < LEASE_RENEW_MS) return;
      last = Date.now();
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          await this.fence(tx, job);
          await this.o.audit.record(tx, {
            action: "export.job.lease",
            resourceType: "export_job",
            resourceId: job.id,
          });
        },
        { action: "export.job.lease" },
      );
    };
  }

  /** The files of the job's records (PR-LD-25), or none when no map entity attaches any. */
  private async attachmentsOf(
    ctx: KernelContext,
    job: JobRow,
    head: StagedHead,
    entities: readonly string[],
  ): Promise<Attachments | undefined> {
    const { map, profile } = this.under(job);
    const withFiles = entities.filter(
      (e) => map.entities[e]?.attach && !folderOf(profile, e).restricted,
    );
    if (!withFiles.length) return undefined;
    const parts = await this.parts(ctx, job.id, "snapshot");
    const sets = [];
    for (const dataset of withFiles) {
      const d = await this.stageOf<DatasetInput>(parts.get(dataset)?.stage_key);
      sets.push({
        dataset,
        folder: map.entities[dataset]?.attach?.folder as string,
        files: d.files ?? [],
      });
    }
    const inParts = await this.partOptions(ctx, job, new Date(head.asOf));
    return collectAttachments({
      storage: this.o.storage,
      tenantId: ctx.tenantId,
      root: rootName(this.archiveInput(ctx, job, head, [])),
      sets,
      ...(this.o.attachmentsMaxBytes ? { maxBytes: this.o.attachmentsMaxBytes } : {}),
      ...(inParts ? { parts: inParts } : {}),
      tick: this.leaseTick(ctx, job),
    });
  }

  /**
   * The files of the datasets in the job's restricted folders (LDC-1001), by folder, with their
   * bytes: they go into the sealed folder and nowhere else. Never into a numbered part, which is
   * not encrypted, so what does not fit is left out, and the list inside the folder says so.
   */
  private async sealedFilesOf(
    ctx: KernelContext,
    job: JobRow,
    head: StagedHead,
    entities: readonly string[],
  ): Promise<Map<string, SealedFiles>> {
    const { map, profile } = this.under(job);
    const out = new Map<string, SealedFiles>();
    const sets = new Map<string, Array<{ dataset: string; folder: string; files: StoredFile[] }>>();
    const staged = await this.parts(ctx, job.id, "snapshot");
    for (const dataset of entities) {
      const attach = map.entities[dataset]?.attach;
      const folder = folderOf(profile, dataset);
      if (!attach || !folder.restricted) continue;
      const d = await this.stageOf<DatasetInput>(staged.get(dataset)?.stage_key);
      const set = { dataset, folder: attach.folder, files: [...(d.files ?? [])] };
      sets.set(folder.name, [...(sets.get(folder.name) ?? []), set]);
    }
    let left = this.sealedLimit();
    const tick = this.leaseTick(ctx, job);
    for (const [folder, of] of sets) {
      const found = await collectAttachments({
        storage: this.o.storage,
        tenantId: ctx.tenantId,
        root: `${rootName(this.archiveInput(ctx, job, head, []))}/${folder}`,
        sets: of,
        maxBytes: left,
        tick,
      });
      left -= found.files.reduce((n, f) => n + f.bytes, 0);
      out.set(folder, {
        ...found,
        bytes: await readAttachments(this.o.storage, found, tick),
      });
    }
    return out;
  }

  /** Bytes of files that the restricted folders of one archive carry together. */
  private sealedLimit(): number {
    return Math.min(
      this.o.attachmentsMaxBytes ?? ATTACHMENTS_DEFAULT_MAX_BYTES,
      SEALED_FILES_LIMIT_BYTES,
    );
  }

  /** `again` makes a finished `package` or `sign` step run once more. */
  private async runStep(ctx: KernelContext, job: JobRow, step: Step, again = false): Promise<void> {
    const done = await this.parts(ctx, job.id, step);
    const isDone = (d: string) => done.get(d)?.state === "done";
    let entities: string[];
    try {
      entities = this.jobEntities(job);
      // What was approved is what is opened: a map that changed since is asked for again.
      const { map } = this.under(job);
      if (opensSealed(map, entities) && job.map_version !== map.map_version)
        throw new IpbError("IPB-EXP-004", { meta: { reason: "export_map_changed" } });
    } catch (e) {
      await this.failPart(ctx, job, "*", step, e);
      throw e;
    }
    if (step === "snapshot") {
      // One consistent snapshot: it is read whole unless every part of it is already staged.
      if (isDone("*") && entities.every(isDone)) return;
      let failing = "*";
      try {
        const head = await this.prepareHead(ctx, job);
        const snap = await readSnapshot(this.o.kernel, ctx, this.under(job).map, entities, {
          ...(job.subject_ref ? { subject: job.subject_ref } : {}),
          ...(job.as_of ? { asOf: job.as_of } : {}),
          ...(head.window ? { window: head.window } : {}),
        });
        for (const d of snap.datasets) {
          failing = d.name;
          await this.finishPart(ctx, job, d.name, "snapshot", stageEncode(d));
        }
        failing = "*";
        const staged: StagedHead = {
          ...head.staged,
          asOf: snap.asOf.toISOString(),
          snapshotAt: snap.snapshotAt.toISOString(),
          ownerName: snap.ownerName,
          relationships: snap.relationships,
          auditHeads: snap.auditHeads,
        };
        await this.finishPart(ctx, job, "*", "snapshot", stageEncode(staged));
      } catch (e) {
        const ds = (e as { meta?: { dataset?: unknown } }).meta?.dataset;
        await this.failPart(ctx, job, typeof ds === "string" ? ds : failing, "snapshot", e);
        throw e;
      }
      return;
    }
    const snapParts = await this.parts(ctx, job.id, "snapshot");
    const head = await this.stageOf<StagedHead>(snapParts.get("*")?.stage_key);
    const input = (datasets: readonly DatasetInput[]) =>
      this.archiveInput(ctx, job, head, datasets);
    if (step === "render") {
      for (const name of entities) {
        if (isDone(name)) continue;
        try {
          const d = await this.stageOf<DatasetInput>(snapParts.get(name)?.stage_key);
          const open = await openDataset(d, {
            tenantId: ctx.tenantId,
            idField: this.under(job).map.entities[name]?.id ?? "id",
            ...(this.o.openSealed ? { open: this.o.openSealed } : {}),
            tick: this.leaseTick(ctx, job),
          });
          const i = input([open]);
          await this.finishPart(ctx, job, name, "render", stageEncode(renderDataset(i, open)));
        } catch (e) {
          await this.failPart(ctx, job, name, "render", e);
          throw e;
        }
      }
      return;
    }
    if (isDone("*") && step !== "deliver" && !again) return;
    const renderParts = await this.parts(ctx, job.id, "render");
    try {
      const rendered: RenderedPart[] = [];
      for (const name of entities)
        rendered.push(await this.stageOf<RenderedPart>(renderParts.get(name)?.stage_key));
      const i = input([]);
      if (step === "package") {
        const legalHold = await this.askLegalHolds({
          tenantId: ctx.tenantId,
          datasets: rendered.map((r) => r.dataset).sort(),
        });
        const attachments = await this.attachmentsOf(ctx, job, head, entities);
        // Each restricted class gets a fresh data key, wrapped by the tenant's key; only the wrapped
        // key is staged, the plaintext key seals the folder here and is dropped.
        const sealedFiles = await this.sealedFilesOf(ctx, job, head, entities);
        const keys = await this.restrictedKeys(ctx, job.restricted_classes ?? []);
        const pkg = packageArchive(
          {
            ...i,
            restrictedKeys: new Map(keys.map((k) => [k.cls, k.plaintext])),
            ...(legalHold ? { legalHold } : {}),
            ...(attachments ? { attachments } : {}),
            ...(sealedFiles.size ? { sealedFiles } : {}),
          },
          rendered,
        );
        for (const k of keys) k.plaintext.fill(0);
        // A sealed folder with files can be large: it is staged as it is, beside the package.
        const sealedParts: Record<string, string> = {};
        for (const r of pkg.manifest.restricted_folders ?? []) {
          if (!sealedFiles.has(r.folder)) continue;
          const body = pkg.files.find(([p]) => p === r.file)?.[1] as Buffer;
          // Under its first dataset's name: in this step only `*` is a part of its own.
          const part = r.datasets[0] as string;
          sealedParts[r.file] = part;
          await this.finishPart(ctx, job, part, "package", body);
        }
        const inside = [...sealedFiles.values()];
        const staged: StagedPackage = {
          ...pkg,
          files: pkg.files.filter(([p]) => !Object.hasOwn(sealedParts, p)),
          holdsAsked: true,
          ...(attachments ? { attachments } : {}),
          ...(inside.length
            ? {
                sealedParts,
                sealedFiles: {
                  files: inside.reduce((n, x) => n + x.files.length, 0),
                  leftOut: inside.reduce((n, x) => n + x.leftOut.length, 0),
                },
              }
            : {}),
          wrapped: keys.map((k) => ({
            cls: k.cls,
            keyId: k.keyId,
            wrapped: Buffer.from(k.wrapped),
          })),
        };
        await this.finishPart(ctx, job, "*", "package", stageEncode(staged));
        return;
      }
      const pkgParts = await this.parts(ctx, job.id, "package");
      const pkg = await this.stageOf<StagedPackage>(pkgParts.get("*")?.stage_key);
      if (step === "sign") {
        await this.finishPart(
          ctx,
          job,
          "*",
          "sign",
          stageEncode({ jws: await signPackage(i, pkg) }),
        );
        return;
      }
      const signParts = await this.parts(ctx, job.id, "sign");
      const { jws } = await this.stageOf<{ jws: string }>(signParts.get("*")?.stage_key);
      const dataClass = highestClass(
        rendered
          .flatMap((r) => r.dict.map((d) => d.data_class))
          .filter((c): c is DataClass => (DATA_CLASSES as readonly unknown[]).includes(c)),
      );
      const attached = pkg.attachments
        ? await readAttachments(this.o.storage, pkg.attachments, this.leaseTick(ctx, job))
        : undefined;
      for (const [path, part] of Object.entries(pkg.sealedParts ?? {})) {
        const key = pkgParts.get(part)?.stage_key;
        const body = key ? Buffer.from((await this.o.storage.get(key)).body) : null;
        const said = pkg.manifest.files.find((f) => f.path === path)?.sha256;
        if (!body || sha256Hex(body) !== said)
          throw new Error("a sealed folder is not the one that the manifest names");
        pkg.files.push([path, body]);
      }
      await this.deliver(
        ctx,
        job,
        head,
        zipArchive(i, rendered, pkg, jws, attached),
        pkg.wrapped ?? [],
        pkg.attachments?.files.length || pkg.sealedFiles?.files
          ? highestClass([dataClass, "REGULATED"])
          : dataClass,
        pkg.attachments,
        pkg.sealedFiles,
      );
      await this.dropStage(ctx, job.id);
      if (job.target_id) await this.deliverJobArchive(ctx, job, head.archiveId);
    } catch (e) {
      await this.failPart(ctx, job, "*", step, e);
      throw e;
    }
  }

  /** The archive's run-time inputs, decided once before the snapshot (and staged with it). */
  private async prepareHead(
    ctx: KernelContext,
    job: JobRow,
  ): Promise<{
    staged: Omit<StagedHead, "asOf" | "snapshotAt" | "ownerName" | "relationships" | "auditHeads">;
    window?: { since: Date; overlapSeconds: number; auditHeads: Record<string, number> };
  }> {
    const scope = { type: job.scope_type, ref: job.scope_ref };
    return this.o.kernel.read(ctx, async (tx) => {
      const pred = await this.predecessorOf(tx, scope, job.as_of, {
        map: job.own_map,
        subject: job.subject_ref,
      });
      const a = job.approval_id
        ? await tx.query<{ checker_id: string }>(
            `select checker_id from tenancy.approval_decision
              where request_id = $1 and decision = 'approve' order by checker_id`,
            [job.approval_id],
          )
        : { rows: [] };
      const approvers = a.rows.map((r) => hashedActorId(this.o.pseudonymKey, r.checker_id));
      const archiveId = newId("arc");
      if (job.kind === "FULL")
        return {
          staged: {
            approvers,
            archiveId,
            predecessorArchiveId: pred?.id ?? null,
            chain: {
              kind: "FULL",
              since: null,
              chainSeq: 0,
              predecessorPackSha256: null,
              windowOverlapSeconds: 0,
            },
          },
        };
      if (!pred)
        throw new IpbError("IPB-EXP-008", { meta: { reason: "export_chain_no_predecessor" } });
      return {
        staged: {
          approvers,
          archiveId,
          predecessorArchiveId: pred.id,
          chain: {
            kind: job.kind,
            since: pred.as_of.toISOString(),
            chainSeq: pred.chain_seq + 1,
            predecessorPackSha256: pred.pack_sha256,
            windowOverlapSeconds: INCREMENTAL_OVERLAP_SECONDS,
          },
        },
        window: {
          since: pred.as_of,
          overlapSeconds: INCREMENTAL_OVERLAP_SECONDS,
          auditHeads: pred.audit_heads ?? {},
        },
      };
    });
  }

  private archiveInput(
    ctx: KernelContext,
    job: JobRow,
    head: StagedHead,
    datasets: readonly DatasetInput[],
  ): ArchiveInput {
    const chain: ArchiveChain = {
      kind: head.chain.kind,
      since: head.chain.since ? new Date(head.chain.since) : null,
      snapshotAt: new Date(head.snapshotAt),
      chainSeq: head.chain.chainSeq,
      predecessorPackSha256: head.chain.predecessorPackSha256,
      windowOverlapSeconds: head.chain.windowOverlapSeconds,
    };
    const { map, profile } = this.under(job);
    return {
      map,
      archiveId: head.archiveId,
      tenantId: ctx.tenantId,
      ownerName: head.ownerName,
      product: this.o.product,
      release: this.o.release,
      scope: { type: job.scope_type as never, ref: job.scope_ref },
      requester: hashedActorId(this.o.pseudonymKey, job.requester_id),
      approvers: head.approvers,
      asOf: new Date(head.asOf),
      predecessorArchiveId: head.predecessorArchiveId,
      datasets,
      relationships: head.relationships,
      signer: this.o.signer,
      chain,
      profile,
      ...(job.subject_ref ? { subject: job.subject_ref } : {}),
    };
  }

  /** Store the archive and record it, the job `completed`, in one transaction (idempotent). */
  private async deliver(
    ctx: KernelContext,
    job: JobRow,
    head: StagedHead,
    built: ReturnType<typeof zipArchive>,
    wrapped: StagedPackage["wrapped"],
    dataClass: DataClass,
    attachments?: Attachments,
    sealedFiles?: StagedPackage["sealedFiles"],
  ): Promise<void> {
    const tenantId = ctx.tenantId;
    const archiveId = head.archiveId;
    const retentionDays = await this.retentionDays(tenantId);
    const key = storageKey(tenantId, "export", archiveId.slice(4), "zip");
    await this.o.storage.put(key, built.zip, {
      bucketClass: "CONFIDENTIAL",
      contentType: "application/zip",
      sha256: built.sha256,
    });
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.fence(tx, job);
        // Delivered already: another worker finished the job under its own lease.
        const exists = await tx.query("select 1 from export.archive where id = $1", [archiveId]);
        if (exists.rows.length) throw new LeaseLost();
        const standard = built.manifest.archive_standard_version;
        const further = attachments?.parts ?? [];
        const add = (of: (p: ArchivePart) => number) => further.reduce((n, p) => n + of(p), 0);
        const completed = ExportCompletedData.parse({
          archive_id: archiveId,
          archive_standard_version: standard,
          folder_profile: built.manifest.folder_profile,
          // The whole archive, with its parts.
          file_count: built.files.size + add((p) => p.files),
          bytes: built.zip.length + add((p) => p.bytes),
          manifest_hash: built.manifestHash,
          destination_type: job.target_id ? "storage_target" : "download",
          predecessor_archive_id: head.predecessorArchiveId,
        });
        const eventJws = await this.event(tx, "ExportCompleted", completed, true);
        await tx.query(
          `insert into export.archive
             (id, tenant_id, job_id, map_version, archive_standard_version, folder_profile,
              scope_type, storage_key, sha256, bytes, file_count, manifest_hash, pack_sha256,
              signing_kid, manifest_jws, completed_event_jws, predecessor_archive_id, as_of,
              expires_at, kind, scope_ref, since, snapshot_at, chain_seq, window_overlap_seconds,
              audit_heads, data_class)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18,
                   now() + make_interval(days => $19), $20, $21, $22, $23, $24, $25, $26, $27)`,
          [
            archiveId,
            tenantId,
            job.id,
            built.manifest.map_version,
            standard,
            built.manifest.folder_profile,
            job.scope_type,
            key,
            built.sha256,
            built.zip.length,
            built.files.size,
            built.manifestHash,
            built.manifest.pack_sha256,
            this.o.signer.kid,
            built.jws,
            eventJws,
            head.predecessorArchiveId,
            new Date(head.asOf),
            retentionDays,
            head.chain.kind,
            job.scope_ref,
            head.chain.since ? new Date(head.chain.since) : null,
            new Date(head.snapshotAt),
            head.chain.chainSeq,
            head.chain.windowOverlapSeconds,
            JSON.stringify(head.auditHeads),
            dataClass,
          ],
        );
        for (const r of built.manifest.restricted_folders ?? []) {
          const w = (wrapped ?? []).find((x) => x.cls === r.class);
          if (!w) throw new Error(`restricted folder ${r.folder} has no wrapped key`);
          await tx.query(
            `insert into export.restricted_folder
               (archive_id, tenant_id, class, folder, key_id, wrapped_key, key_sha256,
                plaintext_sha256, inner_manifest_sha256)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
            [
              archiveId,
              tenantId,
              r.class,
              r.folder,
              w.keyId,
              Buffer.from(w.wrapped),
              r.key_sha256,
              r.plaintext_sha256,
              r.inner_manifest_sha256,
            ],
          );
        }
        const done = await tx.query(
          `update export.export_job set state = 'completed', finished_at = now(), archive_id = $2,
                  bytes = $3, file_count = $4, manifest_hash = $5, lease_until = null,
                  files_attached = $7, files_left_out = $8, parts = $9
            where id = $1 and state = 'deliver' and lease_token = $6`,
          [
            job.id,
            archiveId,
            built.zip.length,
            built.files.size,
            built.manifestHash,
            job.lease_token,
            attachments || sealedFiles
              ? (attachments?.files.length ?? 0) + (sealedFiles?.files ?? 0)
              : null,
            attachments || sealedFiles
              ? (attachments?.leftOut.length ?? 0) + (sealedFiles?.leftOut ?? 0)
              : null,
            further.length || null,
          ],
        );
        if (!done.rowCount) throw new LeaseLost();
        await this.o.audit.record(tx, {
          action: "export.archive.create",
          resourceType: "archive",
          resourceId: `${archiveId}:${built.sha256}`,
          after: {
            manifest_hash: built.manifestHash,
            files: built.files.size,
            kind: head.chain.kind,
            chain_seq: head.chain.chainSeq,
            folder_profile: built.manifest.folder_profile,
            retention_days: retentionDays,
            data_class: dataClass,
            ...(job.own_map ? { own_map: job.own_map, subject_ref: job.subject_ref } : {}),
            ...(attachments
              ? { attached: attachments.files.length, left_out: attachments.leftOut.length }
              : {}),
            ...(further.length ? { parts: further.map((p) => p.sha256) } : {}),
            opened: this.jobEntities(job).flatMap((e) =>
              (this.under(job).map.entities[e]?.opens ?? []).map((x) => `${e}.${x.column}`),
            ),
            restricted: (built.manifest.restricted_folders ?? []).map((r) => ({
              class: r.class,
              key_sha256: r.key_sha256,
            })),
          },
        });
      },
      { action: "export.archive.create" },
    );
  }

  async get(ctx: KernelContext, jobId: string): Promise<ExportJob> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<JobRow>("select * from export.export_job where id = $1", [jobId]);
      if (!r.rows[0]) throw new NotFoundError("export job");
      return toJob(r.rows[0]);
    });
  }

  /**
   * The person's own requests, newest first, each with its archive (LawDocs PR-LD-49): never anybody
   * else's, not for an ORG_OWNER either. `before` is the id of the last one shown, for the next page.
   * `filesLeftOut` counts what was left out; the archive's `files-left-out.csv` names each with the
   * reason. A person who lost the role still sees what they asked for, and cannot download it.
   */
  async listOwn(
    ctx: KernelContext,
    o: { limit?: number; before?: string } = {},
  ): Promise<OwnExport[]> {
    if (ctx.principal.type !== "user") throw new IpbError("IPB-EXP-005");
    const limit = o.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200)
      throw new IpbError("IPB-EXP-002", { meta: { reason: "export_list_limit" } });
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<
        JobRow & {
          a_id: string | null;
          a_sha256: string;
          a_until: Date;
          a_deleted: Date | null;
          a_live: boolean;
        }
      >(
        `select j.*, a.id as a_id, a.sha256 as a_sha256, x.until as a_until, d.deleted_at as a_deleted,
                (d.archive_id is null and x.until > now()) as a_live
           from export.export_job j
           left join export.archive a on a.job_id = j.id
           left join export.archive_deletion d on d.archive_id = a.id
           cross join lateral (
             select coalesce(a.expires_at, a.created_at + make_interval(days => $2)) as until) x
          where j.requester_id = $1
            and ($3::text is null or (j.created_at, j.id) <
                 (select b.created_at, b.id from export.export_job b
                   where b.id = $3 and b.requester_id = $1))
          order by j.created_at desc, j.id desc limit $4`,
        [ctx.principal.id, ARCHIVE_AVAILABLE_DAYS, o.before ?? null, limit],
      );
      const owner = this.isUser(ctx, EXPORT_DIRECT_ROLE);
      return r.rows.map((j) => ({
        ...toJob(j),
        archive: j.a_id
          ? {
              id: j.a_id,
              sha256: j.a_sha256,
              availableUntil: j.a_until,
              deletedAt: j.a_deleted,
              downloadable:
                j.a_live && (owner || (j.approval_id !== null && this.mayAsk(ctx, j.own_map))),
            }
          : null,
      }));
    });
  }

  /** Whether the person still holds a role that may ask for a job of this map. */
  private mayAsk(ctx: KernelContext, ownMap: string | null): boolean {
    if (ownMap === null) return this.isUser(ctx, EXPORT_REQUEST_ROLE);
    return this.holds(ctx, this.own.get(ownMap)?.askRoles ?? []);
  }

  /** Who may download an archive: ORG_OWNER any; another only an approved job they asked for. */
  private async downloadable(
    tx: Tx,
    ctx: KernelContext,
    archiveId: string,
  ): Promise<{
    storage_key: string;
    sha256: string;
    job_id: string;
    requester_id: string;
    expires_at: Date;
  }> {
    const owner = this.isUser(ctx, EXPORT_DIRECT_ROLE);
    const r = await tx.query<{
      storage_key: string;
      sha256: string;
      job_id: string;
      requester_id: string;
      approval_id: string | null;
      own_map: string | null;
      deleted: boolean;
      expired: boolean;
      expires_at: Date;
    }>(
      `select a.storage_key, a.sha256, a.job_id, j.requester_id, j.approval_id, j.own_map,
              exists (select 1 from export.archive_deletion d where d.archive_id = a.id) as deleted,
              coalesce(a.expires_at, a.created_at + make_interval(days => $2)) <= now() as expired,
              coalesce(a.expires_at, a.created_at + make_interval(days => $2)) as expires_at
         from export.archive a join export.export_job j on j.id = a.job_id
        where a.id = $1`,
      [archiveId, ARCHIVE_AVAILABLE_DAYS],
    );
    const a = r.rows[0];
    if (!a) throw new NotFoundError("archive");
    if (
      !owner &&
      (a.requester_id !== ctx.principal.id || !a.approval_id || !this.mayAsk(ctx, a.own_map))
    )
      throw new IpbError("IPB-EXP-005");
    if (a.deleted || a.expired)
      throw new IpbError("IPB-EXP-006", { meta: { archive_id: archiveId } });
    return a;
  }

  /** One stored part of a job's archive. Who may have the archive is decided before. */
  private async partFile(
    tx: Tx,
    jobId: string,
    number: number,
  ): Promise<{ storage_key: string; sha256: string }> {
    const r = await tx.query<{ storage_key: string; sha256: string }>(
      `select storage_key, sha256 from export.archive_part
        where job_id = $1 and number = $2 and stored_at is not null and dropped_at is null`,
      [jobId, Number.isSafeInteger(number) && Math.abs(number) < 1e9 ? number : 0],
    );
    if (!r.rows[0]) throw new NotFoundError("archive part");
    return r.rows[0];
  }

  /**
   * The further ZIP files of an archive, in order (PR-LD-70); none for an archive that fits into one.
   * For whoever may download it. The archive itself is not among them.
   */
  async listParts(
    ctx: KernelContext,
    archiveId: string,
  ): Promise<Array<{ number: number; bytes: number; sha256: string; files: number }>> {
    return this.o.kernel.read(ctx, async (tx) => {
      const a = await this.downloadable(tx, ctx, archiveId);
      const r = await tx.query<{ number: number; bytes: string; sha256: string; files: number }>(
        `select number, bytes, sha256, files from export.archive_part
          where job_id = $1 and stored_at is not null and dropped_at is null order by number`,
        [a.job_id],
      );
      return r.rows.map((p) => ({ ...p, bytes: Number(p.bytes) }));
    });
  }

  /**
   * Before an export is asked for: whether the files of its records all fit (PR-LD-70). For whoever
   * may ask for that export. It counts now; the archive is made later, so it is a forecast. For an
   * incremental it counts the files of all records, which is at most too many.
   */
  async checkFiles(
    ctx: KernelContext,
    req: ExportRequest | OwnExportRequest,
  ): Promise<ExportFilesCheck> {
    const worker = exportWorkerContext(ctx.tenantId);
    let map = this.o.map;
    let entities: string[];
    let targetId: string | null = null;
    const o: { subject?: string; asOf?: Date } = {};
    if ("map" in req) {
      const m = this.own.get(req.map);
      if (!m) throw new IpbError("IPB-EXP-002", { meta: { reason: "export_own_map_unknown" } });
      if (!this.holds(ctx, m.askRoles)) throw new IpbError("IPB-EXP-005");
      map = m.map;
      entities = Object.keys(map.entities).sort();
      if ((req.subject !== undefined) !== Object.values(map.entities).some((e) => e.subject))
        throw new IpbError("IPB-EXP-002", { meta: { reason: "export_own_map_subject" } });
      if (req.subject !== undefined) o.subject = req.subject;
    } else {
      if (!this.isUser(ctx, EXPORT_DIRECT_ROLE) && !this.isUser(ctx, EXPORT_REQUEST_ROLE))
        throw new IpbError("IPB-EXP-005");
      entities = entitiesFor(map, this.scopeOf(req));
      const extras = this.extrasOf(req);
      targetId = extras.targetId;
      entities = entities.filter((n) => {
        const c = folderOf(this.profile, n).restricted;
        return !c || extras.restricted.includes(c);
      });
      if (req.asOf && req.asOf.getTime() < this.now().getTime()) o.asOf = req.asOf;
    }
    const inside = (e: string) =>
      !("map" in req) && folderOf(this.profile, e).restricted !== undefined;
    const open = entities.filter((e) => !inside(e));
    const n = await countFiles(this.o.kernel, worker, map, open, o);
    const shut = await countFiles(this.o.kernel, worker, map, entities.filter(inside), o);
    const parts = this.o.attachmentParts !== undefined && targetId === null;
    const maxFiles = parts ? PARTS_MAX_FILES : ATTACHMENTS_MAX_FILES;
    const maxBytes = Math.min(
      this.o.attachmentsMaxBytes ?? ATTACHMENTS_DEFAULT_MAX_BYTES,
      ATTACHMENTS_LIMIT_BYTES,
    );
    const size = parts ? n.largest : n.bytes;
    const fits =
      n.files > maxFiles
        ? false
        : n.files === 0
          ? true
          : size === null
            ? null
            : size <= (parts ? ATTACHMENTS_LIMIT_BYTES : maxBytes);
    const sealedMaxBytes = this.sealedLimit();
    const shutFits =
      shut.files === 0
        ? true
        : shut.files > ATTACHMENTS_MAX_FILES
          ? false
          : shut.bytes === null
            ? null
            : shut.bytes <= sealedMaxBytes;
    return {
      files: n.files + shut.files,
      bytes: n.bytes === null || shut.bytes === null ? null : n.bytes + shut.bytes,
      // One that is sure not to fit decides; then one that nobody can say.
      fits: fits === false || shutFits === false ? false : fits === null ? null : shutFits,
      maxFiles: parts ? null : maxFiles,
      maxBytes: parts ? null : maxBytes,
      ...(shut.files ? { sealedMaxBytes } : {}),
    };
  }

  /** The requester's first download confirms the job (decision 3). */
  private async confirmIfRequester(tx: Tx, jobId: string, requesterId: string): Promise<void> {
    if (tx.ctx.principal.id !== requesterId) return;
    const r = await tx.query(
      `update export.export_job set state = 'confirmed', confirmed_at = now()
        where id = $1 and state = 'completed' returning id`,
      [jobId],
    );
    if (r.rows.length)
      await this.o.audit.record(tx, {
        action: "export.job.confirm",
        resourceType: "export_job",
        resourceId: jobId,
        after: { state: "confirmed" },
      });
  }

  /**
   * A presigned URL (at most 300 s) for a completed archive, with its SHA-256 written to the ledger
   * (`export.archive.download`, resource `<archive id>:<sha256>`). ORG_OWNER downloads any archive
   * of the tenant; an ORG_ADMIN only the archive of a job they asked for and an owner approved.
   * After 30 days the archive is gone (IPB-EXP-006). The requester's first download confirms it.
   * With `part`, one of its further ZIP files (PR-LD-70), under the same rules.
   */
  async download(
    ctx: KernelContext,
    archiveId: string,
    o: { part?: number } = {},
  ): Promise<{ url: string; sha256: string }> {
    if (
      !this.isUser(ctx, EXPORT_DIRECT_ROLE) &&
      !this.isUser(ctx, EXPORT_REQUEST_ROLE) &&
      !this.asksOwn(ctx)
    )
      throw new IpbError("IPB-EXP-005");
    const row = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const a = await this.downloadable(tx, ctx, archiveId);
        const file = o.part === undefined ? a : await this.partFile(tx, a.job_id, o.part);
        await this.o.audit.record(tx, {
          action: "export.archive.download",
          resourceType: "archive",
          resourceId: `${archiveId}:${file.sha256}`,
          ...(o.part === undefined ? {} : { after: { part: o.part } }),
        });
        await this.confirmIfRequester(tx, a.job_id, a.requester_id);
        return file;
      },
      { action: "export.archive.download" },
    );
    const url = await this.o.storage.presign(row.storage_key, "get", 300);
    return { url, sha256: row.sha256 };
  }

  /**
   * A single-use download link (decision 5): a 256-bit token, answered once and stored only as its
   * SHA-256, valid 7 days and never past the archive's own expiry. Same roles as `download`. With
   * `part` it is for one of the archive's further ZIP files (PR-LD-70).
   */
  async createLink(
    ctx: KernelContext,
    archiveId: string,
    o: { part?: number } = {},
  ): Promise<{ linkId: string; token: string; expiresAt: string }> {
    if (
      !this.isUser(ctx, EXPORT_DIRECT_ROLE) &&
      !this.isUser(ctx, EXPORT_REQUEST_ROLE) &&
      !this.asksOwn(ctx)
    )
      throw new IpbError("IPB-EXP-005");
    const token = Buffer.from(randomBytes(32)).toString("base64url");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const a = await this.downloadable(tx, ctx, archiveId);
        if (o.part !== undefined) await this.partFile(tx, a.job_id, o.part);
        const id = newId("dll");
        const r = await tx.query<{ expires_at: Date }>(
          `insert into export.download_link
             (id, tenant_id, archive_id, token_sha256, created_by, expires_at, part)
           select $1, $2, $3, $4, $5,
                  least(now() + make_interval(days => $6),
                        coalesce(a.expires_at, a.created_at + make_interval(days => $7))), $8
             from export.archive a where a.id = $3
           returning expires_at`,
          [
            id,
            ctx.tenantId,
            archiveId,
            sha256Hex(token),
            ctx.principal.id,
            DOWNLOAD_LINK_DAYS,
            ARCHIVE_AVAILABLE_DAYS,
            o.part ?? null,
          ],
        );
        const expiresAt = (r.rows[0] as { expires_at: Date }).expires_at.toISOString();
        await this.o.audit.record(tx, {
          action: "export.link.create",
          resourceType: "download_link",
          resourceId: id,
          after: {
            archive_id: archiveId,
            expires_at: expiresAt,
            ...(o.part === undefined ? {} : { part: o.part }),
          },
        });
        return { linkId: id, token, expiresAt };
      },
      { action: "export.link.create" },
    );
  }

  /**
   * Redeem a single-use link: marked used in the same transaction that ledgers the download, then
   * the 300-second presigned URL. A used link is refused (`link_used`), an expired one
   * (`link_expired`), both IPB-EXP-012 (410); an unknown token, or another tenant's, is not found.
   */
  async redeem(ctx: KernelContext, token: string): Promise<{ url: string; sha256: string }> {
    if (ctx.principal.type !== "user") throw new IpbError("IPB-EXP-005");
    const row = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<{
          id: string;
          archive_id: string;
          part: number | null;
          used: boolean;
          expired: boolean;
        }>(
          `select id, archive_id, part, used_at is not null as used, expires_at <= now() as expired
             from export.download_link where token_sha256 = $1 for update`,
          [sha256Hex(token)],
        );
        const l = r.rows[0];
        if (!l) throw new NotFoundError("download link");
        if (l.used || l.expired) {
          const reason = l.used ? "link_used" : "link_expired";
          throw new IpbError("IPB-EXP-012", { meta: { reason, link_id: l.id } });
        }
        const a = await tx.query<{
          storage_key: string;
          sha256: string;
          job_id: string;
          requester_id: string;
          gone: boolean;
        }>(
          `select a.storage_key, a.sha256, a.job_id, j.requester_id,
                  exists (select 1 from export.archive_deletion d where d.archive_id = a.id)
                  or coalesce(a.expires_at, a.created_at + make_interval(days => $2)) <= now() as gone
             from export.archive a join export.export_job j on j.id = a.job_id where a.id = $1`,
          [l.archive_id, ARCHIVE_AVAILABLE_DAYS],
        );
        const arc = a.rows[0];
        if (!arc || arc.gone)
          throw new IpbError("IPB-EXP-006", { meta: { archive_id: l.archive_id } });
        const file = l.part === null ? arc : await this.partFile(tx, arc.job_id, l.part);
        await tx.query(
          "update export.download_link set used_at = now(), used_by = $2 where id = $1",
          [l.id, ctx.principal.id],
        );
        await this.o.audit.record(tx, {
          action: "export.link.redeem",
          resourceType: "download_link",
          resourceId: l.id,
          after: { archive_id: l.archive_id },
        });
        await this.o.audit.record(tx, {
          action: "export.archive.download",
          resourceType: "archive",
          resourceId: `${l.archive_id}:${file.sha256}`,
          after: { link_id: l.id, ...(l.part === null ? {} : { part: l.part }) },
        });
        await this.confirmIfRequester(tx, arc.job_id, arc.requester_id);
        return file;
      },
      { action: "export.link.redeem" },
    );
    const url = await this.o.storage.presign(row.storage_key, "get", 300);
    return { url, sha256: row.sha256 };
  }

  /**
   * The housekeeping worker (run it every few minutes from one worker): enqueue approved jobs that
   * have not started and jobs whose worker's lease lapsed, settle requested jobs whose approval
   * ended or expired, end approved jobs past `start_by`, and delete archives past their 30 days.
   * Cross-tenant reads go through SVC_EXPORT_SWEEP and are ledgered per tenant; each deletion removes the object from STORAGE and
   * writes `export.archive_deletion` and an `export.archive.delete` ledger entry in one
   * transaction, so a failed STORAGE delete leaves the archive for the next sweep.
   */
  async sweep(
    o: { limit?: number } = {},
  ): Promise<{ enqueued: number; deleted: number; expired: number; settled: number }> {
    const limit = o.limit ?? 100;
    let enqueued = 0;
    let expired = 0;
    let settled = 0;
    const due = await this.sweeper.read<{
      id: string;
      tenant_id: string;
      state: string;
      late: boolean;
    }>(
      "export.export_job",
      `select id, tenant_id, state, start_by is not null and start_by < now() as late
         from export.export_job
        where (state in ('approved', 'requested') and created_at < now() - make_interval(secs => $1))
           or (state in ('snapshot', 'render', 'package', 'sign', 'deliver', 'running')
               and (lease_until is null or lease_until < now()))
        order by state = 'requested', created_at limit $2`,
      [SWEEP_GRACE_MS / 1000, limit],
    );
    for (const j of due) {
      if (j.state === "approved" && j.late) {
        if (await this.expireJob(j.tenant_id, j.id)) expired++;
        continue;
      }
      if (j.state === "requested") {
        const s = await this.settleRequested(j.tenant_id, j.id);
        if (s === "settled") {
          settled++;
          continue;
        }
        if (s === "waiting") continue;
      }
      if (this.o.enqueue) {
        await this.o.enqueue(j.tenant_id, j.id);
        enqueued++;
      }
    }
    let deleted = 0;
    const held: string[] = [];
    for (;;) {
      const old = await this.sweeper.read<{ id: string; tenant_id: string }>(
        "export.archive",
        `select a.id, a.tenant_id from export.archive a
          where coalesce(a.expires_at, a.created_at + make_interval(days => $1)) <= now()
            and not exists (select 1 from export.archive_deletion d where d.archive_id = a.id)
            and a.id <> all($3::text[])
          order by a.created_at limit $2`,
        [ARCHIVE_AVAILABLE_DAYS, limit, held],
      );
      const before = held.length;
      for (const a of old) {
        if (deleted >= limit) break;
        const r = await this.deleteExpired(a.tenant_id, a.id);
        if (r === "held") held.push(a.id);
        else if (r === "deleted") deleted++;
      }
      // Held archives do not use up the limit: read on behind them.
      if (held.length === before || deleted >= limit) break;
    }
    // Staged parts a worker left behind when it stopped between ending a job and deleting them.
    const ended = await this.sweeper.read<{ id: string; tenant_id: string }>(
      "export.export_job",
      `select id, tenant_id from export.export_job
        where state in ('completed', 'confirmed', 'failed')
          and created_at > now() - interval '2 days'
        order by created_at desc limit $1`,
      [limit],
    );
    // And the parts of an archive that could not be deleted then, however long ago that was.
    const left = await this.sweeper.read<{ id: string; tenant_id: string }>(
      "export.archive_part",
      `select p.job_id as id, p.tenant_id, min(p.created_at) as at
         from export.archive_part p join export.export_job j on j.id = p.job_id
        where p.dropped_at is null
          and (j.state in ('failed', 'expired')
               or (j.state in ('completed', 'confirmed') and p.stage_key is not null))
        group by 1, 2 order by 3 limit $1`,
      [limit],
    );
    const jobs = new Map([...ended, ...left].map((j) => [j.id, j.tenant_id]));
    for (const [id, tenantId] of jobs) await this.dropStage(exportWorkerContext(tenantId), id);
    return { enqueued, deleted, expired, settled };
  }

  private async expireJob(tenantId: string, jobId: string): Promise<boolean> {
    return this.o.kernel.mutate(
      exportWorkerContext(tenantId),
      async (tx) => {
        const r = await tx.query(
          `update export.export_job set state = 'expired', finished_at = now()
            where id = $1 and state = 'approved' and start_by < now() returning id`,
          [jobId],
        );
        if (!r.rows.length) return false;
        await this.o.audit.record(tx, {
          action: "export.job.expire",
          resourceType: "export_job",
          resourceId: jobId,
          after: { state: "expired" },
        });
        return true;
      },
      { action: "export.job.expire" },
    );
  }

  /**
   * A requested job: one needing no approval (made before 0004) runs; one whose approval was
   * rejected, cancelled or expired ends so; one whose approval is still pending waits.
   */
  private async settleRequested(
    tenantId: string,
    jobId: string,
  ): Promise<"run" | "settled" | "waiting"> {
    const ctx = exportWorkerContext(tenantId);
    const look = (tx: Tx) =>
      tx
        .query<{ approval_id: string | null; state: string | null; lapsed: boolean | null }>(
          `select j.approval_id, a.state, a.expires_at <= now() as lapsed
             from export.export_job j left join tenancy.approval_request a on a.id = j.approval_id
            where j.id = $1 and j.state = 'requested'`,
          [jobId],
        )
        .then((r) => r.rows[0]);
    const ending = (x: Awaited<ReturnType<typeof look>>) =>
      !x || !x.approval_id
        ? null
        : x.state === "rejected" || x.state === "cancelled" || x.state === "expired"
          ? x.state
          : x.lapsed
            ? "expired"
            : null;
    // Read first: only a request that has ended is written to (and ledgered).
    const x = await this.o.kernel.read(ctx, look);
    if (!x) return "settled";
    if (!x.approval_id || x.state === "executed") return "run";
    if (!ending(x)) return "waiting";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const y = await look(tx);
        const end = ending(y);
        if (!y?.approval_id || !end) {
          await this.o.audit.record(tx, {
            action: "export.job.settle",
            resourceType: "export_job",
            resourceId: jobId,
            after: { settled: false },
          });
          return "waiting";
        }
        await this.endRequested(tx, y.approval_id, end);
        return "settled";
      },
      { action: "export.job.settle" },
    );
  }

  private async deleteExpired(
    tenantId: string,
    archiveId: string,
  ): Promise<"deleted" | "held" | "gone"> {
    const ctx = exportWorkerContext(tenantId);
    const a = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{
        storage_key: string;
        sha256: string;
        job_id: string;
        expires_at: Date;
      }>(
        `select storage_key, sha256, job_id,
                coalesce(expires_at, created_at + make_interval(days => $2)) as expires_at
           from export.archive a
          where id = $1 and coalesce(expires_at, created_at + make_interval(days => $2)) <= now()
            and not exists (select 1 from export.archive_deletion d where d.archive_id = a.id)`,
        [archiveId, ARCHIVE_AVAILABLE_DAYS],
      );
      return r.rows[0];
    });
    if (!a) return "gone";
    const check = this.o.legalHoldCheck;
    try {
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          if (check) {
            const unheld = new UnheldRecords(check, { tenantId, resourceType: "export.archive" });
            const free = await unheld.pick(tx, 1, async (held) =>
              held.includes(archiveId) ? [] : [{ id: archiveId }],
            );
            if (!free.length) throw HELD;
          }
          // The deletion row goes first: its primary key makes a concurrent sweep fail here.
          await tx.query(
            `insert into export.archive_deletion (archive_id, tenant_id, reason)
             values ($1, $2, 'expired')`,
            [archiveId, tenantId],
          );
          const parts = await tx.query<{ storage_key: string }>(
            `update export.archive_part set dropped_at = now()
              where job_id = $1 and dropped_at is null returning storage_key`,
            [a.job_id],
          );
          for (const p of parts.rows) await this.o.storage.delete(p.storage_key);
          await this.o.storage.delete(a.storage_key);
          await this.o.audit.record(tx, {
            action: "export.archive.delete",
            resourceType: "archive",
            resourceId: `${archiveId}:${a.sha256}`,
            after: {
              reason: "expired",
              expired_at: a.expires_at.toISOString(),
              ...(parts.rows.length ? { parts: parts.rows.length } : {}),
            },
          });
        },
        { action: "export.archive.delete" },
      );
    } catch (e) {
      if (e === HELD) return "held";
      if ((e as { code?: unknown }).code === "23505") return "gone";
      throw e;
    }
    return "deleted";
  }

  // ---------------------------------------------------------------------------------------------
  // Retention and restricted keys (PR-FBX-903 decisions 1 and 4)

  /** The tenant's `dat.export.archive_retention_days`, read when an archive is made. */
  private async retentionDays(tenantId: string): Promise<number> {
    const d = (await this.o.archiveRetentionDays?.(tenantId)) ?? ARCHIVE_RETENTION_DEFAULT_DAYS;
    if (!Number.isInteger(d) || d < ARCHIVE_RETENTION_MIN_DAYS || d > ARCHIVE_RETENTION_MAX_DAYS)
      throw new RangeError(
        `dat.export.archive_retention_days must be ${ARCHIVE_RETENTION_MIN_DAYS} to ${ARCHIVE_RETENTION_MAX_DAYS}`,
      );
    return d;
  }

  /** The KMS that wraps a tenant's restricted folder keys, and the context. */
  private restrictedKey(tenantId: string): { kms: KmsPort; aad: Uint8Array } {
    const kms = this.o.kms;
    if (!kms)
      throw new IpbError("IPB-EXP-001", {
        detail: "no KMS is configured for restricted folders",
        meta: { reason: "export_restricted_unavailable" },
      });
    return {
      kms,
      aad: encodeKmsContext({ tenant_id: tenantId, purpose: "export" }),
    };
  }

  /** A fresh data key per restricted class (decision 1); the caller zeroes the plaintexts. */
  private async restrictedKeys(
    ctx: KernelContext,
    classes: readonly RestrictedFolderClass[],
  ): Promise<
    Array<{ cls: RestrictedFolderClass; keyId: string; plaintext: Uint8Array; wrapped: Uint8Array }>
  > {
    if (!classes.length) return [];
    const { tenantId } = ctx;
    const { kms, aad } = this.restrictedKey(tenantId);
    const keyId =
      (await this.o.restrictedKeyId?.(tenantId, ctx)) ?? tenantFieldKeyId(kms, tenantId);
    const out = [];
    for (const cls of classes) {
      const k = await kms.generateDataKey(keyId, aad);
      out.push({ cls, keyId: k.keyId, plaintext: k.plaintext, wrapped: k.ciphertext });
    }
    return out;
  }

  /**
   * Ask for a restricted folder's key (decision 3): the export's requester, signed in, holding the
   * class's role. Another holder of the role, or an ORG_OWNER, approves (R3); `releaseKey` then
   * gives the key once.
   */
  async requestKeyRelease(
    ctx: KernelContext,
    archiveId: string,
    cls: RestrictedFolderClass,
  ): Promise<{ releaseId: string; approvalId: string }> {
    const approvals = this.o.approvals;
    if (
      !approvals ||
      ctx.principal.type !== "user" ||
      !ctx.principal.roles.includes(restrictedRole(cls))
    )
      throw new IpbError("IPB-EXP-015", { meta: { reason: "key_release_not_requester" } });
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<{ key_sha256: string; requester_id: string; gone: boolean }>(
          `select f.key_sha256, j.requester_id,
                  exists (select 1 from export.archive_deletion d where d.archive_id = a.id)
                  or coalesce(a.expires_at, a.created_at + make_interval(days => $3)) <= now() as gone
             from export.restricted_folder f
             join export.archive a on a.id = f.archive_id
             join export.export_job j on j.id = a.job_id
            where f.archive_id = $1 and f.class = $2`,
          [archiveId, cls, ARCHIVE_AVAILABLE_DAYS],
        );
        const f = r.rows[0];
        if (!f) throw new NotFoundError("restricted folder");
        if (f.requester_id !== ctx.principal.id)
          throw new IpbError("IPB-EXP-015", { meta: { reason: "key_release_not_requester" } });
        if (f.gone) throw new IpbError("IPB-EXP-006", { meta: { archive_id: archiveId } });
        const open = await tx.query(
          `select 1 from export.key_release
            where archive_id = $1 and class = $2 and state in ('requested', 'released')`,
          [archiveId, cls],
        );
        if (open.rows.length)
          throw new IpbError("IPB-EXP-015", { meta: { reason: "key_release_once" } });
        const { id: approvalId } = await approvals.request(tx, {
          action: EXPORT_KEY_RELEASE_ACTION,
          riskClass: "R3",
          payload: { archiveId, class: cls, keySha256: f.key_sha256 },
          levels: [{ checkerRoles: [restrictedRole(cls), EXPORT_DIRECT_ROLE], checkers: 1 }],
          summary: `Release the key of the restricted ${cls} folder of archive ${archiveId} to its requester, once`,
        });
        const id = newId("ekr");
        await tx.query(
          `insert into export.key_release (id, tenant_id, archive_id, class, approval_id, requester_id)
           values ($1, $2, $3, $4, $5, $6)`,
          [id, ctx.tenantId, archiveId, cls, approvalId, ctx.principal.id],
        );
        await this.o.audit.record(tx, {
          action: "export.key_release.request",
          resourceType: "key_release",
          resourceId: id,
          after: { archive_id: archiveId, class: cls, approval_id: approvalId },
        });
        return { releaseId: id, approvalId };
      },
      { action: "export.key_release.request" },
    );
  }

  /** Another person decides a key release; never its requester (IPB-EXP-015). */
  async decideKeyRelease(
    ctx: KernelContext,
    approvalId: string,
    decision: "approve" | "reject",
    reason?: string,
  ): Promise<void> {
    const approvals = this.o.approvals;
    if (!approvals || ctx.principal.type !== "user") throw new IpbError("IPB-EXP-005");
    const rec = await approvals.get(ctx, approvalId);
    if (rec.action !== EXPORT_KEY_RELEASE_ACTION) throw new NotFoundError("key release");
    if (rec.makerId === ctx.principal.id)
      throw new IpbError("IPB-EXP-015", { meta: { reason: "export_self_approval" } });
    await approvals.decide(ctx, approvalId, decision, reason);
    if (decision === "reject")
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const r = await tx.query<{ id: string }>(
            `update export.key_release set state = 'rejected'
              where approval_id = $1 and state = 'requested' returning id`,
            [approvalId],
          );
          for (const x of r.rows)
            await this.o.audit.record(tx, {
              action: "export.key_release.reject",
              resourceType: "key_release",
              resourceId: x.id,
              after: { state: "rejected" },
            });
        },
        { action: "export.key_release.reject" },
      );
  }

  /**
   * The approved key, once, to its requester's signed-in session (decision 3): unwrapped by KMS,
   * checked against the fingerprint the archive's manifest names, never stored; the release and
   * the key's SHA-256 are ledgered. Base64url of the 32 bytes, the verifier's `--key` argument.
   */
  async releaseKey(
    ctx: KernelContext,
    releaseId: string,
  ): Promise<{ archiveId: string; class: RestrictedFolderClass; key: string; keySha256: string }> {
    const approvals = this.o.approvals;
    if (!approvals || ctx.principal.type !== "user")
      throw new IpbError("IPB-EXP-015", { meta: { reason: "key_release_not_requester" } });
    const { kms, aad } = this.restrictedKey(ctx.tenantId);
    let key: Uint8Array | null = null;
    try {
      return await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const r = await tx.query<{
            archive_id: string;
            class: RestrictedFolderClass;
            approval_id: string;
            requester_id: string;
            state: string;
            key_id: string;
            wrapped_key: Buffer;
            key_sha256: string;
          }>(
            `select k.archive_id, k.class, k.approval_id, k.requester_id, k.state,
                    f.key_id, f.wrapped_key, f.key_sha256
               from export.key_release k
               join export.restricted_folder f on f.archive_id = k.archive_id and f.class = k.class
              where k.id = $1 for update of k`,
            [releaseId],
          );
          const k = r.rows[0];
          if (!k) throw new NotFoundError("key release");
          if (k.requester_id !== ctx.principal.id)
            throw new IpbError("IPB-EXP-015", { meta: { reason: "key_release_not_requester" } });
          if (k.state !== "requested")
            throw new IpbError("IPB-EXP-015", {
              meta: { reason: "key_release_once", state: k.state },
            });
          // Approved, past any delay, and used once, here; refused to an agent.
          await approvals.consumeIn(tx, k.approval_id, EXPORT_KEY_RELEASE_ACTION);
          key = await kms.decrypt(k.key_id, new Uint8Array(k.wrapped_key), aad);
          const fp = keyFingerprint(key);
          if (fp !== k.key_sha256)
            throw new IpbError("IPB-EXP-015", { meta: { reason: "key_release_fingerprint" } });
          await tx.query(
            `update export.key_release set state = 'released', released_at = now(), key_sha256 = $2
              where id = $1`,
            [releaseId, fp],
          );
          await this.o.audit.record(tx, {
            action: "export.key_release.release",
            resourceType: "key_release",
            resourceId: releaseId,
            after: { archive_id: k.archive_id, class: k.class, key_sha256: fp },
          });
          return { archiveId: k.archive_id, class: k.class, key: toBase64Url(key), keySha256: fp };
        },
        { action: "export.key_release.release" },
      );
    } finally {
      (key as Uint8Array | null)?.fill(0);
    }
  }

  // ---------------------------------------------------------------------------------------------
  // Storage targets (PR-FBX-903 decisions 5 and 6; the STORAGE_TARGET port, PR-FBX-904)

  private static targetOf(r: Record<string, unknown>): StorageTargetRecord {
    return {
      id: r.id as string,
      tenantId: r.tenant_id as string,
      name: r.name as string,
      adapter: r.adapter as string,
      purpose: r.purpose as StorageTargetPurpose,
      dataClasses: [...(r.data_classes as DataClass[])],
      settings: (r.settings ?? {}) as Record<string, unknown>,
      secretRef: (r.secret_ref as string | null) ?? null,
      state: r.state as StorageTargetRecord["state"],
      version: r.version as number,
      provider: (r.provider as string | null) ?? null,
      region: (r.region as string | null) ?? null,
      writeOnce: (r.write_once as string | null) ?? null,
      residencyCheckedAt: (r.residency_checked_at as Date | null) ?? null,
      seal: r.seal_fingerprint
        ? {
            fingerprint: r.seal_fingerprint as string,
            notAfter: r.seal_not_after as Date,
            testPath: (r.seal_test_path as string | null) ?? null,
            confirmedAt: (r.seal_confirmed_at as Date | null) ?? null,
          }
        : null,
    };
  }

  private async openTarget(t: StorageTargetRecord): Promise<StorageTargetPort> {
    if (!this.o.storageTargets)
      throw new IpbError("IPB-EXP-013", {
        detail: "no storage target adapters are configured",
        meta: { reason: "target_unavailable" },
      });
    return this.o.storageTargets(t);
  }

  /** An ACTIVE target of the given purpose (IPB-EXP-013), or any purpose when none is named. */
  private async usableTarget(
    tx: Tx,
    targetId: string,
    purpose?: StorageTargetPurpose,
  ): Promise<StorageTargetRecord> {
    const r = await tx.query<Record<string, unknown>>(
      "select * from export.storage_target where id = $1",
      [targetId],
    );
    if (!r.rows[0]) throw new NotFoundError("storage target");
    const t = ExportService.targetOf(r.rows[0]);
    if (t.state !== "ACTIVE")
      throw new IpbError("IPB-EXP-013", { meta: { reason: "target_not_active", state: t.state } });
    if (purpose && t.purpose !== purpose)
      throw new IpbError(t.purpose === "REGULATORY_SUBMISSION" ? "IPB-EXP-014" : "IPB-EXP-013", {
        meta: { reason: "target_purpose", purpose: t.purpose },
      });
    if (t.seal && t.seal.notAfter <= new Date())
      throw new IpbError("IPB-EXP-013", { meta: { reason: "seal_not_valid_now" } });
    return t;
  }

  /**
   * Register a target (decision 5): an ORG_OWNER, signed in. Its adapter, purpose and classes are
   * fixed here; another ORG_OWNER approves (R3), then `activateTarget` checks residency and a
   * canary write before it is ACTIVE.
   */
  async registerTarget(
    ctx: KernelContext,
    input: StorageTargetInput,
  ): Promise<{ targetId: string; approvalId: string }> {
    const approvals = this.o.approvals;
    if (!approvals || !this.isUser(ctx, EXPORT_DIRECT_ROLE)) throw new IpbError("IPB-EXP-005");
    if (!(STORAGE_TARGET_PURPOSES as readonly string[]).includes(input.purpose))
      throw new IpbError("IPB-EXP-013", { meta: { reason: "target_purpose" } });
    const classes = [...new Set(input.dataClasses)];
    if (!classes.length || classes.some((c) => c === "SECRET" || !DATA_CLASSES.includes(c)))
      throw new IpbError("IPB-EXP-013", {
        detail: "a target receives PUBLIC, INTERNAL, CONFIDENTIAL or REGULATED; never SECRET",
        meta: { reason: "target_data_class" },
      });
    let seal: { certificate: string; fingerprint: string; notAfter: Date } | null = null;
    if (input.sealCertificate !== undefined)
      try {
        const c = readSealCertificate(input.sealCertificate);
        seal = { certificate: input.sealCertificate, ...c };
      } catch (e) {
        if (!(e instanceof SealCertificateError)) throw e;
        throw new IpbError("IPB-EXP-013", { meta: { reason: `seal_${e.reason}` } });
      }
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const id = newId("stt");
        const { id: approvalId } = await approvals.request(tx, {
          action: EXPORT_TARGET_REGISTER_ACTION,
          riskClass: "R3",
          payload: {
            targetId: id,
            name: input.name,
            adapter: input.adapter,
            purpose: input.purpose,
            dataClasses: classes,
            settings: input.settings ?? {},
            secretRef: input.secretRef ?? null,
            ...(seal ? { sealFingerprint: seal.fingerprint } : {}),
          },
          // How the files arrive stands first, and the name in quotes: a name is free text, and could
          // say "sealed" of a target that is not.
          summary:
            (seal
              ? `SEALED for the certificate with SHA-256 ${seal.fingerprint}.`
              : "NOT SEALED: whoever reads this storage reads the files.") +
            ` Register the ${input.purpose} storage target ${JSON.stringify(input.name)} (${input.adapter}) for ${classes.join(", ")}`,
        });
        await tx.query(
          `insert into export.storage_target
             (id, tenant_id, name, adapter, purpose, data_classes, settings, secret_ref,
              approval_id, created_by, seal_certificate, seal_fingerprint, seal_not_after)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)`,
          [
            id,
            ctx.tenantId,
            input.name,
            input.adapter,
            input.purpose,
            classes,
            JSON.stringify(input.settings ?? {}),
            input.secretRef ?? null,
            approvalId,
            ctx.principal.id,
            seal?.certificate ?? null,
            seal?.fingerprint ?? null,
            seal?.notAfter ?? null,
          ],
        );
        await this.o.audit.record(tx, {
          action: "export.target.register",
          resourceType: "storage_target",
          resourceId: id,
          after: {
            adapter: input.adapter,
            purpose: input.purpose,
            data_classes: classes,
            approval_id: approvalId,
            ...(seal ? { seal_fingerprint: seal.fingerprint } : {}),
          },
        });
        return { targetId: id, approvalId };
      },
      { action: "export.target.register" },
    );
  }

  /** Another ORG_OWNER decides a target's registration; a rejection makes it REJECTED. */
  async decideTarget(
    ctx: KernelContext,
    approvalId: string,
    decision: "approve" | "reject",
    reason?: string,
  ): Promise<void> {
    const approvals = this.o.approvals;
    if (!approvals || !this.isUser(ctx, EXPORT_DIRECT_ROLE)) throw new IpbError("IPB-EXP-005");
    const rec = await approvals.get(ctx, approvalId);
    if (rec.action !== EXPORT_TARGET_REGISTER_ACTION) throw new NotFoundError("storage target");
    if (rec.makerId === ctx.principal.id)
      throw new IpbError("IPB-EXP-011", { meta: { reason: "export_self_approval" } });
    await approvals.decide(ctx, approvalId, decision, reason);
    if (decision === "reject")
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const r = await tx.query<{ id: string }>(
            `update export.storage_target set state = 'REJECTED'
              where approval_id = $1 and state = 'PENDING' returning id`,
            [approvalId],
          );
          for (const x of r.rows)
            await this.o.audit.record(tx, {
              action: "export.target.reject",
              resourceType: "storage_target",
              resourceId: x.id,
              after: { state: "REJECTED" },
            });
        },
        { action: "export.target.reject" },
      );
  }

  /**
   * Make an approved target ACTIVE: its residency in India and a canary write are verified first
   * (§12.2), then the approval is used and `StorageTargetConnected` published. An ORG_OWNER.
   *
   * A target with a certificate stays PENDING: this writes a sealed test file with a code in it
   * (`seal.testPath`), and `confirmSealedTarget` makes the target ACTIVE. Call it again for a new file.
   */
  async activateTarget(ctx: KernelContext, targetId: string): Promise<StorageTargetRecord> {
    const approvals = this.o.approvals;
    if (!approvals || !this.isUser(ctx, EXPORT_DIRECT_ROLE)) throw new IpbError("IPB-EXP-005");
    const { t, certificate, approvalId } = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<Record<string, unknown>>(
        "select * from export.storage_target where id = $1",
        [targetId],
      );
      const row = r.rows[0];
      if (!row) throw new NotFoundError("storage target");
      return {
        t: ExportService.targetOf(row),
        certificate: row.seal_certificate as string | null,
        approvalId: row.approval_id as string,
      };
    });
    if (t.state !== "PENDING")
      throw new IpbError("IPB-EXP-013", { meta: { reason: "target_not_pending", state: t.state } });
    // Before anything is written into the tenant's storage.
    if (t.seal) {
      const { state } = await approvals.get(ctx, approvalId);
      if (state !== "approved" && state !== "executed")
        throw new IpbError("IPB-EXP-013", { meta: { reason: "target_not_approved" } });
    }
    const port = await this.openTarget(t);
    const description = await port.describe();
    const residency = await port.verifyResidency();
    if (!residency.ok)
      throw new IpbError("IPB-EXP-013", {
        detail: "the target's residency in India could not be verified",
        meta: { reason: `residency_${residency.reason ?? "not_in"}` },
      });
    const canary = await port.testWrite();
    const test = t.seal ? await this.writeSealedTest(port, t, t.seal, certificate as string) : null;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<{
          approval_id: string;
          state: string;
          seal_code_sha256: string | null;
        }>(
          "select approval_id, state, seal_code_sha256 from export.storage_target where id = $1 for update",
          [targetId],
        );
        const row = r.rows[0];
        if (!row) throw new NotFoundError("storage target");
        if (row.state !== "PENDING")
          throw new IpbError("IPB-EXP-013", {
            meta: { reason: "target_not_pending", state: row.state },
          });
        // A second test file of a sealed target: its approval was used with the first one.
        if (row.seal_code_sha256 === null) {
          const { payload } = await approvals.consumeIn(
            tx,
            row.approval_id,
            EXPORT_TARGET_REGISTER_ACTION,
          );
          if (
            payload.targetId !== targetId ||
            (payload.sealFingerprint ?? null) !== (t.seal?.fingerprint ?? null)
          )
            throw new NotFoundError("storage target");
        }
        const u = await tx.query<Record<string, unknown>>(
          `update export.storage_target
              set provider = $2, region = $3, residency_basis = $4, residency_checked_at = now(),
                  write_once = $5, canary_sha256 = $6, seal_test_path = $7, seal_code_sha256 = $8
            where id = $1 returning *`,
          [
            targetId,
            description.provider,
            residency.region ?? description.region,
            residency.basis,
            description.writeOnce,
            canary.sha256,
            test?.path ?? null,
            test?.codeSha256 ?? null,
          ],
        );
        if (test) {
          await this.o.audit.record(tx, {
            action: "export.target.seal_test",
            resourceType: "storage_target",
            resourceId: targetId,
            after: { path: test.path, seal_fingerprint: t.seal?.fingerprint },
          });
          return ExportService.targetOf(u.rows[0] as Record<string, unknown>);
        }
        return this.makeActive(tx, targetId);
      },
      { action: test ? "export.target.seal_test" : "export.target.activate" },
    );
  }

  /** A file that only the certificate's key opens, with a code that nobody but its reader knows. */
  private async writeSealedTest(
    port: StorageTargetPort,
    t: StorageTargetRecord,
    seal: StorageTargetSeal,
    certificate: string,
  ): Promise<{ path: string; codeSha256: string }> {
    const code = toHex(randomBytes(16));
    const words =
      "This file was sealed for your certificate, and you opened it with your private key.\n\n" +
      `Give this code to the person who registers your storage:\n\n${code.replace(/(.{4})(?=.)/g, "$1-")}\n\n` +
      "Keep the private key, and a copy of it in another safe place. If it is lost, nobody can open\n" +
      "the archives in this folder any more: not you, and not us.\n";
    const sealed = this.sealed(new TextEncoder().encode(words), certificate, seal.fingerprint);
    const path = `${DELIVERY_PREFIX}/open-this-first-${toHex(randomBytes(6))}.txt.cms`;
    await port.put(path, sealed, sha256Hex(sealed), {
      writeOnce: true,
      dataClass: t.dataClasses[0]!,
    });
    return { path, codeSha256: sha256Hex(new TextEncoder().encode(code)) };
  }

  private sealed(bytes: Uint8Array, certificate: string, fingerprint: string): Uint8Array {
    try {
      return sealForCertificate(bytes, certificate, { fingerprint });
    } catch (e) {
      if (!(e instanceof SealCertificateError)) throw e;
      throw new IpbError("IPB-EXP-013", { meta: { reason: `seal_${e.reason}` } });
    }
  }

  /**
   * The last step of a target with a certificate: an ORG_OWNER gives the code from the sealed test
   * file. Only somebody with the private key can have read it, so the key exists and works before
   * the first archive is sealed for it. The target becomes ACTIVE.
   */
  async confirmSealedTarget(
    ctx: KernelContext,
    targetId: string,
    code: string,
  ): Promise<StorageTargetRecord> {
    if (!this.isUser(ctx, EXPORT_DIRECT_ROLE)) throw new IpbError("IPB-EXP-005");
    const said = sha256Hex(
      new TextEncoder().encode(
        code
          .toLowerCase()
          .replace(/^\s*code\s*:/, "")
          .replace(/[^0-9a-f]/g, ""),
      ),
    );
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<{ state: string; seal_code_sha256: string | null }>(
          "select state, seal_code_sha256 from export.storage_target where id = $1 for update",
          [targetId],
        );
        const row = r.rows[0];
        if (!row) throw new NotFoundError("storage target");
        if (row.state !== "PENDING" || row.seal_code_sha256 === null)
          throw new IpbError("IPB-EXP-013", {
            meta: { reason: "target_not_pending", state: row.state },
          });
        if (said !== row.seal_code_sha256)
          throw new IpbError("IPB-EXP-013", {
            detail: "this is not the code in the sealed test file",
            meta: { reason: "seal_code_wrong" },
          });
        await tx.query(
          `update export.storage_target set seal_confirmed_at = now(), seal_confirmed_by = $2
            where id = $1`,
          [targetId, ctx.principal.id],
        );
        return this.makeActive(tx, targetId);
      },
      { action: "export.target.activate" },
    );
  }

  /** PENDING to ACTIVE, ledgered and published. Every check was made before. */
  private async makeActive(tx: Tx, targetId: string): Promise<StorageTargetRecord> {
    const u = await tx.query<Record<string, unknown>>(
      `update export.storage_target set state = 'ACTIVE', activated_at = now()
        where id = $1 and state = 'PENDING' returning *`,
      [targetId],
    );
    const row = u.rows[0] as Record<string, unknown>;
    const active = ExportService.targetOf(row);
    await this.o.audit.record(tx, {
      action: "export.target.activate",
      resourceType: "storage_target",
      resourceId: targetId,
      before: { state: "PENDING" },
      after: {
        state: "ACTIVE",
        provider: active.provider,
        region: active.region,
        residency_basis: row.residency_basis,
        write_once: active.writeOnce,
        canary_sha256: row.canary_sha256,
        ...(active.seal ? { seal_fingerprint: active.seal.fingerprint } : {}),
      },
    });
    const spec = SPEC_FIELD_CLASSES.filter(
      (c) => c !== "WELLNESS" && active.dataClasses.includes(tierForSpecClass(c)),
    );
    await this.event(
      tx,
      "StorageTargetConnected",
      StorageTargetConnectedData.parse({
        target_id: targetId,
        version: active.version,
        provider: (active.provider ?? "").toUpperCase().replace(/-/g, "_"),
        region: active.region ?? "IN",
        data_classes_allowed: spec.slice(0, 10),
        key_mode: active.seal ? "CLIENT_SIDE" : "PROVIDER_MANAGED",
        write_once: active.writeOnce !== "NONE",
        connector_certification_version: this.o.release,
      }),
    );
    return active;
  }

  /** Stop delivering to a target (an ORG_OWNER): DISABLED, never deleted. */
  async disableTarget(ctx: KernelContext, targetId: string): Promise<void> {
    if (!this.isUser(ctx, EXPORT_DIRECT_ROLE)) throw new IpbError("IPB-EXP-005");
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<{ state: string }>(
          `update export.storage_target set state = 'DISABLED'
            where id = $1 and state <> 'DISABLED'
            returning (select state from export.storage_target where id = $1) as state`,
          [targetId],
        );
        if (!r.rows[0]) throw new NotFoundError("storage target");
        await this.o.audit.record(tx, {
          action: "export.target.disable",
          resourceType: "storage_target",
          resourceId: targetId,
          before: { state: r.rows[0].state },
          after: { state: "DISABLED" },
        });
      },
      { action: "export.target.disable" },
    );
  }

  async listTargets(ctx: KernelContext): Promise<StorageTargetRecord[]> {
    if (!this.isUser(ctx, EXPORT_DIRECT_ROLE) && !this.isUser(ctx, EXPORT_REQUEST_ROLE))
      throw new IpbError("IPB-EXP-005");
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<Record<string, unknown>>(
        "select * from export.storage_target order by created_at",
      );
      return r.rows.map((x) => ExportService.targetOf(x));
    });
  }

  // ---------------------------------------------------------------------------------------------
  // Deliveries

  private static deliveryOf(r: Record<string, unknown>): ExportDelivery {
    return {
      id: r.id as string,
      archiveId: r.archive_id as string,
      targetId: r.target_id as string,
      purpose: r.purpose as StorageTargetPurpose,
      state: r.state as ExportDelivery["state"],
      approvalId: (r.approval_id as string | null) ?? null,
      path: (r.path as string | null) ?? null,
      sha256: r.sha256 as string,
      remoteSha256: (r.remote_sha256 as string | null) ?? null,
      sealedSha256: (r.sealed_sha256 as string | null) ?? null,
      errorCode: (r.error_code as string | null) ?? null,
    };
  }

  /** The job's own delivery after its archive commits; a failure is recorded, never thrown. */
  private async deliverJobArchive(
    ctx: KernelContext,
    job: JobRow,
    archiveId: string,
  ): Promise<void> {
    if (!job.target_id) return;
    try {
      const id = await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const t = await this.usableTarget(tx, job.target_id as string, "TENANT_ARCHIVE");
          return this.insertDelivery(tx, archiveId, t, job.requester_id, null);
        },
        { action: "export.delivery.request" },
      );
      await this.pushToTarget(ctx, id);
    } catch (e) {
      await this.o.kernel.mutate(
        ctx,
        (tx) =>
          this.o.audit.record(tx, {
            action: "export.delivery.fail",
            resourceType: "archive",
            resourceId: archiveId,
            after: { target_id: job.target_id, error_code: codeOf(e), ...reasonOf(e) },
          }),
        { action: "export.delivery.fail" },
      );
    }
  }

  private async insertDelivery(
    tx: Tx,
    archiveId: string,
    t: StorageTargetRecord,
    requestedBy: string,
    approvalId: string | null,
  ): Promise<string> {
    const a = await tx.query<{
      sha256: string;
      data_class: DataClass | null;
      parts: boolean;
      gone: boolean;
    }>(
      `select sha256, data_class,
              exists (select 1 from export.archive_part p where p.job_id = a.job_id) as parts,
              exists (select 1 from export.archive_deletion d where d.archive_id = a.id)
              or coalesce(a.expires_at, a.created_at + make_interval(days => $2)) <= now() as gone
         from export.archive a where id = $1`,
      [archiveId, ARCHIVE_AVAILABLE_DAYS],
    );
    const arc = a.rows[0];
    if (!arc) throw new NotFoundError("archive");
    if (arc.gone) throw new IpbError("IPB-EXP-006", { meta: { archive_id: archiveId } });
    // Its files would be missing there, and nobody would be told.
    if (arc.parts)
      throw new IpbError("IPB-EXP-013", {
        detail: "an archive with parts is downloaded, not delivered to a storage target",
        meta: { reason: "archive_in_parts" },
      });
    const cls: DataClass = arc.data_class ?? "CONFIDENTIAL";
    if (!t.dataClasses.includes(cls))
      throw new IpbError("IPB-EXP-013", {
        detail: `the target may not receive ${cls} data`,
        meta: { reason: "target_data_class", data_class: cls },
      });
    const done = await tx.query(
      `select 1 from export.delivery
        where archive_id = $1 and target_id = $2 and state in ('requested', 'delivering', 'delivered')`,
      [archiveId, t.id],
    );
    if (done.rows.length)
      throw new IpbError("IPB-EXP-013", { meta: { reason: "delivery_exists" } });
    const id = newId("edl");
    await tx.query(
      `insert into export.delivery
         (id, tenant_id, archive_id, target_id, purpose, state, approval_id, requested_by, sha256,
          sealed_fingerprint)
       values ($1, $2, $3, $4, $5, 'requested', $6, $7, $8, $9)`,
      [
        id,
        tx.ctx.tenantId,
        archiveId,
        t.id,
        t.purpose,
        approvalId,
        requestedBy,
        arc.sha256,
        t.seal?.fingerprint ?? null,
      ],
    );
    await this.o.audit.record(tx, {
      action: "export.delivery.request",
      resourceType: "delivery",
      resourceId: id,
      after: {
        archive_id: archiveId,
        target_id: t.id,
        purpose: t.purpose,
        approval_id: approvalId,
      },
    });
    return id;
  }

  /**
   * Deliver an archive to a target. To a TENANT_ARCHIVE target: an ORG_OWNER, at once. To a
   * REGULATORY_SUBMISSION target (decision 5): only a signed-in person's request (R3), which
   * another ORG_OWNER approves through `decideDelivery`; the requester then calls
   * `completeDelivery`. Never a schedule, a retry or an agent (IPB-EXP-014).
   */
  async deliverArchive(
    ctx: KernelContext,
    archiveId: string,
    targetId: string,
  ): Promise<ExportDelivery> {
    if (!this.isUser(ctx, EXPORT_DIRECT_ROLE))
      throw new IpbError(ctx.principal.type === "user" ? "IPB-EXP-005" : "IPB-EXP-014");
    const approvals = this.o.approvals;
    const { id, regulatory } = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const t = await this.usableTarget(tx, targetId);
        if (t.purpose !== "REGULATORY_SUBMISSION")
          return {
            id: await this.insertDelivery(tx, archiveId, t, ctx.principal.id, null),
            regulatory: false,
          };
        if (!approvals) throw new IpbError("IPB-EXP-014");
        const { id: approvalId } = await approvals.request(tx, {
          action: EXPORT_REGULATORY_DELIVERY_ACTION,
          riskClass: "R3",
          payload: { archiveId, targetId },
          summary: `Deliver archive ${archiveId} to the regulatory submission target ${t.name}`,
        });
        return {
          id: await this.insertDelivery(tx, archiveId, t, ctx.principal.id, approvalId),
          regulatory: true,
        };
      },
      { action: "export.delivery.request" },
    );
    if (!regulatory) await this.pushToTarget(ctx, id);
    return this.getDelivery(ctx, id);
  }

  /** Another ORG_OWNER decides a regulatory delivery; never its requester (IPB-EXP-014). */
  async decideDelivery(
    ctx: KernelContext,
    approvalId: string,
    decision: "approve" | "reject",
    reason?: string,
  ): Promise<void> {
    const approvals = this.o.approvals;
    if (!approvals || !this.isUser(ctx, EXPORT_DIRECT_ROLE)) throw new IpbError("IPB-EXP-014");
    const rec = await approvals.get(ctx, approvalId);
    if (rec.action !== EXPORT_REGULATORY_DELIVERY_ACTION) throw new NotFoundError("delivery");
    if (rec.makerId === ctx.principal.id)
      throw new IpbError("IPB-EXP-014", { meta: { reason: "export_self_approval" } });
    await approvals.decide(ctx, approvalId, decision, reason);
    if (decision === "reject")
      await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const r = await tx.query<{ id: string }>(
            `update export.delivery set state = 'rejected'
              where approval_id = $1 and state = 'requested' returning id`,
            [approvalId],
          );
          for (const x of r.rows)
            await this.o.audit.record(tx, {
              action: "export.delivery.reject",
              resourceType: "delivery",
              resourceId: x.id,
              after: { state: "rejected" },
            });
        },
        { action: "export.delivery.reject" },
      );
  }

  /** The requester of an approved regulatory delivery, signed in, sends it (once). */
  async completeDelivery(ctx: KernelContext, deliveryId: string): Promise<ExportDelivery> {
    if (ctx.principal.type !== "user") throw new IpbError("IPB-EXP-014");
    const d = await this.getDelivery(ctx, deliveryId);
    const by = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{ requested_by: string }>(
        "select requested_by from export.delivery where id = $1",
        [deliveryId],
      );
      return r.rows[0]?.requested_by;
    });
    if (d.purpose !== "REGULATORY_SUBMISSION" || by !== ctx.principal.id)
      throw new IpbError("IPB-EXP-014", { meta: { reason: "delivery_not_requester" } });
    await this.pushToTarget(ctx, deliveryId);
    return this.getDelivery(ctx, deliveryId);
  }

  async getDelivery(ctx: KernelContext, deliveryId: string): Promise<ExportDelivery> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<Record<string, unknown>>(
        "select * from export.delivery where id = $1",
        [deliveryId],
      );
      if (!r.rows[0]) throw new NotFoundError("delivery");
      return ExportService.deliveryOf(r.rows[0]);
    });
  }

  /**
   * Send a requested delivery: claim it (a regulatory one uses its approval here), re-verify the
   * target's residency, read the archive from STORAGE, write it write-once and check what the
   * target holds. An object already there with the same SHA-256 counts as delivered.
   */
  private async pushToTarget(ctx: KernelContext, deliveryId: string): Promise<void> {
    const approvals = this.o.approvals;
    const claim = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<Record<string, unknown>>(
          "select * from export.delivery where id = $1 for update",
          [deliveryId],
        );
        if (!r.rows[0]) throw new NotFoundError("delivery");
        const d = ExportService.deliveryOf(r.rows[0]);
        if (d.state !== "requested")
          throw new IpbError("IPB-EXP-013", {
            meta: { reason: "delivery_not_requested", state: d.state },
          });
        if (d.purpose === "REGULATORY_SUBMISSION") {
          if (tx.ctx.principal.type !== "user" || !approvals || !d.approvalId)
            throw new IpbError("IPB-EXP-014");
          await approvals.consumeIn(tx, d.approvalId, EXPORT_REGULATORY_DELIVERY_ACTION);
        }
        const t = await this.usableTarget(tx, d.targetId, d.purpose);
        const a = await tx.query<{ storage_key: string; data_class: DataClass | null }>(
          "select storage_key, data_class from export.archive where id = $1",
          [d.archiveId],
        );
        await tx.query("update export.delivery set state = 'delivering' where id = $1", [
          deliveryId,
        ]);
        const c = await tx.query<{ seal_certificate: string | null }>(
          "select seal_certificate from export.storage_target where id = $1",
          [d.targetId],
        );
        await this.o.audit.record(tx, {
          action: "export.delivery.start",
          resourceType: "delivery",
          resourceId: deliveryId,
          before: { state: "requested" },
          after: { state: "delivering", target_id: d.targetId },
        });
        return {
          d,
          t,
          certificate: c.rows[0]?.seal_certificate ?? null,
          arc: a.rows[0] as { storage_key: string; data_class: DataClass | null },
        };
      },
      { action: "export.delivery.start" },
    );
    const { d, t, arc, certificate } = claim;
    // The certificate is in a sealed file's name: after a lost key the archive can be sent again, for
    // a new certificate, to the same storage, where the old file may be locked.
    const path = `${DELIVERY_PREFIX}/${d.archiveId}${
      t.seal ? `.${t.seal.fingerprint.slice(0, 16)}.zip.cms` : ".zip"
    }`;
    let result: { size: number; sha256: string | null } | null = null;
    let sealed: string | null = null;
    let error: string | null = null;
    try {
      const port = await this.openTarget(t);
      const residency = await port.verifyResidency();
      if (!residency.ok)
        throw new IpbError("IPB-EXP-013", {
          meta: { reason: `residency_${residency.reason ?? "not_in"}` },
        });
      let bytes: Uint8Array = (await this.o.storage.get(arc.storage_key)).body;
      let sent = [d.sha256];
      if (sha256Hex(bytes) !== d.sha256)
        throw new IpbError("IPB-EXP-013", { meta: { reason: "archive_hash_mismatch" } });
      if (t.seal) {
        bytes = this.sealed(bytes, certificate as string, t.seal.fingerprint);
        sent = await this.recordSealed(ctx, d, sha256Hex(bytes));
        sealed = sent[0]!;
      }
      const same = (h: StorageTargetObject | null): h is StorageTargetObject =>
        h !== null && h.size === bytes.length && (h.sha256 === null || sent.includes(h.sha256));
      const dataClass = arc.data_class ?? "CONFIDENTIAL";
      try {
        const o = await port.put(path, bytes, sent[0]!, { writeOnce: true, dataClass });
        result = { size: o.size, sha256: o.sha256 };
      } catch (e) {
        if (storageTargetReason(e) !== "exists") throw e;
        // Delivered before (a crash after the put): the same bytes count, others never.
        const h = await port.head(path);
        // A sealed file is ours only by its SHA-256: each sealing gives other bytes of one size.
        if (!same(h) || (t.seal && h.sha256 === null)) throw e;
        if (t.seal) sealed = h.sha256;
        result = { size: h.size, sha256: h.sha256 };
      }
      const h = await port.head(path);
      if (!same(h)) throw new IpbError("IPB-EXP-013", { meta: { reason: "delivery_unverified" } });
      result = { size: h.size, sha256: h.sha256 ?? result.sha256 };
    } catch (e) {
      error = storageTargetReason(e) ?? codeOf(e);
    }
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        if (result) {
          await tx.query(
            `update export.delivery set state = 'delivered', delivered_at = now(), path = $2,
                    remote_size = $3, remote_sha256 = $4, sealed_sha256 = $5
              where id = $1`,
            [deliveryId, path, result.size, result.sha256, sealed],
          );
          await this.o.audit.record(tx, {
            action: "export.delivery.deliver",
            resourceType: "delivery",
            resourceId: deliveryId,
            after: {
              archive_id: d.archiveId,
              target_id: d.targetId,
              path,
              sha256: d.sha256,
              remote_sha256: result.sha256,
            },
          });
        } else {
          await tx.query(
            "update export.delivery set state = 'failed', error_code = $2 where id = $1",
            [deliveryId, error],
          );
          await this.o.audit.record(tx, {
            action: "export.delivery.fail",
            resourceType: "delivery",
            resourceId: deliveryId,
            after: { archive_id: d.archiveId, target_id: d.targetId, error_code: error },
          });
        }
      },
      { action: result ? "export.delivery.deliver" : "export.delivery.fail" },
    );
  }

  /**
   * Keep the SHA-256 of a sealed file before it is sent, and answer all that were ever sent of this
   * archive to this target, this one first. Sealing the same archive twice gives different bytes, so
   * only this record can say that a file already there is ours.
   */
  private async recordSealed(
    ctx: KernelContext,
    d: ExportDelivery,
    sha256: string,
  ): Promise<string[]> {
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query("update export.delivery set sealed_sha256 = $2 where id = $1", [
          d.id,
          sha256,
        ]);
        await this.o.audit.record(tx, {
          action: "export.delivery.seal",
          resourceType: "delivery",
          resourceId: d.id,
          after: { archive_id: d.archiveId, target_id: d.targetId, sealed_sha256: sha256 },
        });
        const r = await tx.query<{ sealed_sha256: string }>(
          `select sealed_sha256 from export.delivery
            where archive_id = $1 and target_id = $2 and sealed_sha256 is not null and id <> $3`,
          [d.archiveId, d.targetId, d.id],
        );
        return [sha256, ...r.rows.map((x) => x.sealed_sha256)];
      },
      { action: "export.delivery.seal" },
    );
  }

  /**
   * Publish an Ecosystem event the product builds (D-13). `ExportCompleted` is signed (C-22): a
   * detached JWS over the JCS form of the event without its signature attribute, kept with the
   * archive so the proof can be re-verified later.
   */
  private async event(
    tx: Tx,
    event: "ExportRequested" | "ExportCompleted" | "StorageTargetConnected",
    data: Record<string, unknown>,
    sign = false,
  ): Promise<string | null> {
    const envelope = await this.o.ecosystemEvent?.(tx, event, data);
    if (!envelope) return null;
    const jws = sign
      ? await signDetachedJws({
          payload: cloudEventSigningPayload(envelope),
          kid: this.o.signer.kid,
          sign: this.o.signer.sign,
          typ: "JOSE",
        })
      : null;
    await this.o.outbox?.publish(tx, "export", { envelope });
    return jws;
  }
}
