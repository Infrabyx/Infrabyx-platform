// The template library (regulatory templates item (f); plan §6e; R1-D-334): download a controlled
// template, fill it, upload it back as evidence, with approval where the template needs it.
// - A template version is the owner's file in STORAGE, published in the platform context at its
//   SHA-256 (read back and checked); every tenant reads it, a version never changes, and a newer
//   one becomes current.
// - A download is a presigned GET of at most 300 s (IPB-02-15) served as an attachment (R1-D-292),
//   with the version's SHA-256, and is ledgered.
// - A submission is the `UploadRelease` of the platform upload pipeline (`releaseUpload`): a refused
//   release is refused, and the record's bytes must have its SHA-256. The bytes go to STORAGE under
//   the tenant's prefix (CONFIDENTIAL, under its retention) and the submission is linked to the
//   version it was filled from, flagged `stale` when that is no longer current. Where the template
//   needs approval it waits for a checker who is not the maker (the approvals engine's rule).
// - Every template needs that approval unless the owner has marked it exempt (owner answer #230,
//   R1-D-339): `TEMPLATE_APPROVAL_EXEMPT`, empty today. A product cannot publish a template without
//   it, and a version stored without it (cms 1.2.0) is read as needing it.
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import type { StoragePort, UploadRelease } from "@infrabyx/contracts/ports";
import { canonicalDigest, newId, sha256Hex } from "@infrabyx/crypto";
import {
  ConflictError,
  NotFoundError,
  type ActionPolicy,
  type ApprovalsEngine,
} from "@infrabyx/tenancy";
import { TEMPLATE_APPROVAL_EXEMPT } from "./template-exemptions.js";

export { TEMPLATE_APPROVAL_EXEMPT };

/** Whether the owner has marked a template exempt from approval of its filled copies (#230). */
export const templateApprovalExempt = (code: string): boolean =>
  TEMPLATE_APPROVAL_EXEMPT.includes(code);

/** The approval action a library submission waits under; register its checkers on the engine. */
export const TEMPLATE_SUBMISSION_ACTION = "cms.template.submission";
/** The longest a download URL lives (IPB-02-15). */
export const TEMPLATE_DOWNLOAD_TTL_SECONDS = 300;

const CODE = /^[A-Z][A-Z0-9]{0,9}(-[A-Z0-9]{1,10}){0,4}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const SHA = /^[0-9a-f]{64}$/;
const REF = /^[A-Za-z0-9_.:@/+=-]{1,128}$/;
const PLATFORM_TENANT = "tnt_platform";

export type TemplateRefusal =
  | "template_unknown"
  | "template_invalid"
  | "hash_mismatch"
  | "upload_refused"
  | "storage_key_invalid"
  | "approvals_missing"
  | "approval_exemption_refused";

export class TemplateLibraryError extends ConflictError {
  readonly code = "template_refused";
  constructor(
    readonly reason: TemplateRefusal,
    detail: string,
  ) {
    super(`${reason}: ${detail}`);
    this.name = "TemplateLibraryError";
  }
}

export interface TemplateVersion {
  id: string;
  code: string;
  version: string;
  title: string;
  storageKey: string;
  sha256: string;
  contentType: string;
  approvalRequired: boolean;
  current: boolean;
  publishedAt: Date;
}

export type SubmissionState = "accepted" | "pending" | "approved" | "rejected";
export interface TemplateSubmission {
  id: string;
  code: string;
  version: string;
  templateId: string;
  stale: boolean;
  storageKey: string;
  sha256: string;
  contentType: string;
  uploadSteps: string[];
  subjectRef: string | null;
  state: SubmissionState;
  approvalId: string | null;
  submittedBy: string;
  submittedAt: Date;
}

export interface TemplateLibraryOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  storage: StoragePort;
  /** Needed for templates that need approval. */
  approvals?: ApprovalsEngine;
}

export interface PublishInput {
  title: string;
  version: string;
  /** The owner's file, already in STORAGE. */
  storageKey: string;
  sha256: string;
  contentType: string;
  /**
   * Whether a filled copy waits for a checker. Required unless the owner has marked the template
   * exempt (owner answer #230): omitted, it is `true`, or `false` for an exempt template; `false`
   * for any other template is refused (`approval_exemption_refused`).
   */
  approvalRequired?: boolean;
}

export interface SubmitInput {
  /** The template version the copy was filled from. */
  version: string;
  /** What `releaseUpload` returned for the filled copy. */
  release: UploadRelease;
  /** Where to keep it: under `tenant/<tenant id>/`. */
  storageKey: string;
  subjectRef?: string;
  /** With a template that needs approval: the product's risk class for it. */
  riskClass?: "R2" | "R3" | "R4" | "R5";
}

interface VersionRow {
  id: string;
  code: string;
  version: string;
  title: string;
  storage_key: string;
  sha256: string;
  content_type: string;
  approval_required: boolean;
  is_current: boolean;
  published_at: Date;
}
interface SubmissionRow {
  id: string;
  code: string;
  version: string;
  template_id: string;
  stale: boolean;
  storage_key: string;
  sha256: string;
  content_type: string;
  upload_steps: string[];
  subject_ref: string | null;
  state: SubmissionState;
  approval_id: string | null;
  submitted_by: string;
  submitted_at: Date;
}

const toVersion = (r: VersionRow): TemplateVersion => ({
  id: r.id,
  code: r.code,
  version: r.version,
  title: r.title,
  storageKey: r.storage_key,
  sha256: r.sha256,
  contentType: r.content_type,
  // A version stored without approval (cms 1.2.0) still needs it unless the template is exempt.
  approvalRequired: r.approval_required || !templateApprovalExempt(r.code),
  current: r.is_current,
  publishedAt: r.published_at,
});
const toSubmission = (r: SubmissionRow): TemplateSubmission => ({
  id: r.id,
  code: r.code,
  version: r.version,
  templateId: r.template_id,
  stale: r.stale,
  storageKey: r.storage_key,
  sha256: r.sha256,
  contentType: r.content_type,
  uploadSteps: r.upload_steps,
  subjectRef: r.subject_ref,
  state: r.state,
  approvalId: r.approval_id,
  submittedBy: r.submitted_by,
  submittedAt: r.submitted_at,
});

export class TemplateLibrary {
  constructor(private readonly o: TemplateLibraryOptions) {}

  /**
   * Publish a version of a template, in the platform context. The file must be in STORAGE with
   * exactly `sha256`; the version becomes current, and the previous current one stays readable.
   */
  async publish(ctx: KernelContext, code: string, input: PublishInput): Promise<TemplateVersion> {
    if (!CODE.test(code))
      throw new TemplateLibraryError("template_invalid", "a template code as filed");
    if (!VERSION.test(input.version))
      throw new TemplateLibraryError("template_invalid", "a version x.y.z");
    const title = input.title?.trim();
    if (!title || title.length > 200)
      throw new TemplateLibraryError("template_invalid", "a title of 1 to 200 characters");
    if (!SHA.test(input.sha256)) throw new TemplateLibraryError("template_invalid", "a SHA-256");
    if (!input.contentType || input.contentType.length > 200)
      throw new TemplateLibraryError("template_invalid", "a content type");
    if (input.approvalRequired !== undefined && typeof input.approvalRequired !== "boolean")
      throw new TemplateLibraryError("template_invalid", "approvalRequired is a boolean");
    const exempt = templateApprovalExempt(code);
    const approvalRequired = input.approvalRequired ?? !exempt;
    if (!approvalRequired && !exempt)
      throw new TemplateLibraryError(
        "approval_exemption_refused",
        `${code}'s filled copies need a reviewer's approval; only the owner marks a template exempt`,
      );
    const got = sha256Hex((await this.o.storage.get(input.storageKey)).body);
    if (got !== input.sha256)
      throw new TemplateLibraryError("hash_mismatch", "the stored file does not have its SHA-256");
    const id = newId("ltv");
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          `update cms.library_template_version set is_current = false
            where tenant_id = $1 and code = $2 and is_current`,
          [PLATFORM_TENANT, code],
        );
        await tx.query(
          `insert into cms.library_template_version
             (id, tenant_id, code, version, title, storage_key, sha256, content_type,
              approval_required, is_current, published_by)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, true, $10)`,
          [
            id,
            PLATFORM_TENANT,
            code,
            input.version,
            title,
            input.storageKey,
            input.sha256,
            input.contentType,
            approvalRequired,
            ctx.principal.id,
          ],
        );
        await this.ledger(tx, "publish", id, "library_template", {
          code,
          version: input.version,
          sha256: input.sha256,
          approval_required: approvalRequired,
        });
      },
      { action: "cms.template.publish" },
    );
    return this.version(ctx, code, input.version);
  }

  /** Every version of a template, newest first. */
  async versions(ctx: KernelContext, code: string): Promise<TemplateVersion[]> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<VersionRow>(
        `select * from cms.library_template_version where tenant_id = $1 and code = $2
          order by published_at desc, id desc`,
        [PLATFORM_TENANT, code],
      ),
    );
    return r.rows.map(toVersion);
  }

  /** The current version of a template. */
  async current(ctx: KernelContext, code: string): Promise<TemplateVersion> {
    const v = (await this.versions(ctx, code)).find((x) => x.current);
    if (!v) throw new TemplateLibraryError("template_unknown", `no template ${code}`);
    return v;
  }

  private async version(
    ctx: KernelContext,
    code: string,
    version?: string,
  ): Promise<TemplateVersion> {
    if (version === undefined) return this.current(ctx, code);
    const v = (await this.versions(ctx, code)).find((x) => x.version === version);
    if (!v) throw new TemplateLibraryError("template_unknown", `no template ${code} ${version}`);
    return v;
  }

  /**
   * A download of a template version (the current one by default): a presigned GET of at most
   * 300 s, served as an attachment, with the version and its SHA-256. Ledgered in the caller's tenant.
   */
  async download(
    ctx: KernelContext,
    code: string,
    o: { version?: string; ttlSeconds?: number } = {},
  ): Promise<{ url: string; version: string; sha256: string; expiresInSeconds: number }> {
    const v = await this.version(ctx, code, o.version);
    const ttl = Math.min(
      o.ttlSeconds ?? TEMPLATE_DOWNLOAD_TTL_SECONDS,
      TEMPLATE_DOWNLOAD_TTL_SECONDS,
    );
    if (!Number.isInteger(ttl) || ttl < 1) throw new RangeError("ttlSeconds is 1 to 300");
    const url = await this.o.storage.presign(v.storageKey, "get", ttl);
    await this.o.kernel.mutate(
      ctx,
      async (tx) =>
        this.ledger(tx, "download", v.id, "library_template", { code, version: v.version }),
      { action: "cms.template.download" },
    );
    return { url, version: v.version, sha256: v.sha256, expiresInSeconds: ttl };
  }

  /** The policy to register for `TEMPLATE_SUBMISSION_ACTION`: its executor approves the submission. */
  approvalPolicy(base: Omit<ActionPolicy, "execute" | "autoExecute"> = {}): ActionPolicy {
    return {
      ...base,
      autoExecute: true,
      execute: async (tx, payload, request) => {
        const id = payload["submission_id"];
        if (typeof id !== "string") throw new ConflictError("not a library submission approval");
        const r = await tx.query<SubmissionRow>(
          "select * from cms.library_submission where id = $1 for update",
          [id],
        );
        const s = r.rows[0];
        if (
          !s ||
          s.approval_id !== request.id ||
          canonicalDigest(payload) !== canonicalDigest(approvalPayload(s))
        )
          throw new ConflictError("the approval request does not cover this submission");
        if (s.state !== "pending") return;
        await tx.query(
          "update cms.library_submission set state = 'approved', updated_at = now() where id = $1",
          [id],
        );
        await this.ledger(tx, "approve", id, "library_submission", { approval_id: request.id });
      },
    };
  }

  /**
   * Submit a filled copy. The release must be the pipeline's released result and its record must
   * have its SHA-256; the bytes are kept in STORAGE (CONFIDENTIAL) under the tenant's prefix and
   * the submission links to the version, `stale` when it is not current. With a template that
   * needs approval the submission is `pending` until a checker approves it.
   */
  async submit(ctx: KernelContext, code: string, input: SubmitInput): Promise<TemplateSubmission> {
    const v = await this.version(ctx, code, input.version);
    const current = await this.current(ctx, code);
    const rel = input.release;
    if (!rel || rel.released !== true)
      throw new TemplateLibraryError(
        "upload_refused",
        "the upload pipeline did not release this file",
      );
    if (sha256Hex(rel.record.bytes) !== rel.record.sha256)
      throw new TemplateLibraryError(
        "hash_mismatch",
        "the bytes are not the ones the pipeline released",
      );
    if (!input.storageKey.startsWith(`tenant/${ctx.tenantId}/`) || input.storageKey.length > 512)
      throw new TemplateLibraryError("storage_key_invalid", "a key under the tenant's own prefix");
    if (input.subjectRef !== undefined && !REF.test(input.subjectRef))
      throw new TemplateLibraryError("template_invalid", "a subject reference (an id)");
    if (v.approvalRequired && !this.o.approvals)
      throw new TemplateLibraryError("approvals_missing", "this template needs approval");
    await this.o.storage.put(input.storageKey, rel.record.bytes, {
      bucketClass: "CONFIDENTIAL",
      contentType: rel.record.mime,
      sha256: rel.record.sha256,
    });
    const id = newId("lsb");
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = {
          id,
          code,
          version: v.version,
          template_id: v.id,
          stale: v.id !== current.id,
          storage_key: input.storageKey,
          sha256: rel.record.sha256,
          content_type: rel.record.mime,
          upload_steps: [...rel.steps].slice(0, 20),
          subject_ref: input.subjectRef ?? null,
        };
        let approvalId: string | null = null;
        if (v.approvalRequired) {
          const req = await this.o.approvals!.request(tx, {
            action: TEMPLATE_SUBMISSION_ACTION,
            riskClass: input.riskClass ?? "R2",
            payload: approvalPayload({ ...row, id }),
            payloadDataClass: "CONFIDENTIAL",
            summary: `${code} ${v.version}: a filled copy to approve`,
          });
          approvalId = req.id;
        }
        await tx.query(
          `insert into cms.library_submission
             (id, tenant_id, code, version, template_id, stale, storage_key, sha256, content_type,
              upload_steps, subject_ref, state, approval_id, submitted_by)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10::jsonb, $11, $12, $13, $14)`,
          [
            id,
            ctx.tenantId,
            row.code,
            row.version,
            row.template_id,
            row.stale,
            row.storage_key,
            row.sha256,
            row.content_type,
            JSON.stringify(row.upload_steps),
            row.subject_ref,
            approvalId ? "pending" : "accepted",
            approvalId,
            ctx.principal.id,
          ],
        );
        await this.ledger(tx, "submit", id, "library_submission", {
          code,
          version: v.version,
          stale: row.stale,
          sha256: row.sha256,
          ...(approvalId ? { approval_id: approvalId } : {}),
        });
      },
      { action: "cms.template.submit" },
    );
    return this.submission(ctx, id);
  }

  /** Record a rejected, cancelled or expired approval on a pending submission. */
  async refreshApproval(ctx: KernelContext, id: string): Promise<TemplateSubmission> {
    if (!this.o.approvals)
      throw new TemplateLibraryError("approvals_missing", "no approvals engine");
    const s = await this.submission(ctx, id);
    if (s.state !== "pending" || !s.approvalId) return s;
    const apr = await this.o.approvals.get(ctx, s.approvalId);
    if (!["rejected", "cancelled", "expired"].includes(apr.state)) return s;
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          "update cms.library_submission set state = 'rejected', updated_at = now() where id = $1 and state = 'pending'",
          [id],
        );
        await this.ledger(tx, "reject", id, "library_submission", { approval_state: apr.state });
      },
      { action: "cms.template.reject" },
    );
    return this.submission(ctx, id);
  }

  async submission(ctx: KernelContext, id: string): Promise<TemplateSubmission> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<SubmissionRow>("select * from cms.library_submission where id = $1", [id]),
    );
    if (!r.rows[0]) throw new NotFoundError("library submission");
    return toSubmission(r.rows[0]);
  }

  /** The tenant's submissions, newest first, of one template or all. */
  async submissions(ctx: KernelContext, o: { code?: string } = {}): Promise<TemplateSubmission[]> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<SubmissionRow>(
        `select * from cms.library_submission where ($1::text is null or code = $1)
          order by submitted_at desc, id desc limit 500`,
        [o.code ?? null],
      ),
    );
    return r.rows.map(toSubmission);
  }

  private async ledger(
    tx: Tx,
    step: string,
    id: string,
    resourceType: string,
    after: Record<string, unknown>,
  ): Promise<void> {
    await this.o.audit.record(tx, {
      action: `cms.template.${step}`,
      resourceType,
      resourceId: id,
      after,
      businessIds: [id],
    });
  }
}

/** What a submission approval binds: the submission, the version and the exact file. */
function approvalPayload(
  s: Pick<SubmissionRow, "id" | "code" | "version" | "sha256" | "storage_key">,
) {
  return {
    submission_id: s.id,
    code: s.code,
    version: s.version,
    sha256: s.sha256,
    storage_key: s.storage_key,
  };
}
