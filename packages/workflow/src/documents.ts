// Issuing a document from a template (regulatory templates plan §8, items 2a and 2b; R1-D-315,
// R1-D-318, R1-D-321): render (DOCGEN) → review or approval (maker-checker) → signing (ESIGN) →
// archive (STORAGE, write-once with retention, IPB-01-29). One `workflow.document_issue` row per
// document holds references and SHA-256 hashes only, never the template data or a signer's
// details. Every step is a `MutationKernel.mutate` with its ledger entry, keyed on the record id:
// re-running a step that has already happened changes nothing.
//
// The owner's answers (R1-D-318):
//   - a template is registered as needing signatures (`signing: "required"`) or as unsigned
//     (`"none"`, e.g. a notice, a register extract or an MIS report). Only an unsigned template
//     goes from render to the archive, and only once a person has reviewed the render (`review`),
//     or a checker approved it where the product's rules ask for maker-checker (`approval`). A
//     signing template is refused without signers and can never be archived unsigned;
//   - the unsigned rendered copy of a signed document is kept, archived write-once with the signed
//     copy's retention, by reference with its SHA-256, linked to the signed version.
//
// Delivery after the archive (Finbyx PR-FBX-69; owner answer #280, option (i); R1-D-452, R1-D-453):
// NOTIFY carries a deep link to the product's signed-in route, never a link to the file. At the click
// the product calls `openDelivery`, which checks that the person is a recipient (or that the
// product's `deliveryAccess` says yes) and presigns the archived copy for at most 300 seconds
// (IPB-02-15). The records keep the channel, NOTIFY's message id, the document's SHA-256 and each
// presign's expiry, never the URL.
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import type {
  BucketClass,
  DocgenPort,
  EsignPort,
  NotifyChannel,
  NotifyPort,
  RenderFormat,
  Signer,
  StoragePort,
} from "@infrabyx/contracts/ports";
import {
  canonicalDigest,
  keptHash,
  keptHashes,
  newId,
  sha256Hex,
  ulid,
  type ValueHasher,
} from "@infrabyx/crypto";
import {
  ConflictError,
  NotFoundError,
  isAgentPrincipal,
  type ActionPolicy,
  type ApprovalsEngine,
} from "@infrabyx/tenancy";

/** The approval action a document issue is checked under; register its checkers on the engine. */
export const DOCUMENT_ISSUE_ACTION = "workflow.document.issue";

/** How a template is registered (R1-D-318 (1)). */
export type DocumentSigning = "required" | "none";

/**
 * Which filed template, and which approval of its text, a registered template comes from (Udofin
 * PR-UDF-095; batch 5 plan (b); R1-D-449): the template library's code and version and the id of the
 * approval that passed its text. Each issue records it, so the record proves its own source.
 */
export interface DocumentTemplateSource {
  code: string;
  version: string;
  approvalId: string;
}

/** What the issuer's `templateApproval` reader answers for an approval id. */
export interface TemplateApprovalRecord {
  state: "approved" | "pending" | "rejected" | "cancelled" | "expired";
  code: string;
  version: string;
}

export interface DocumentTemplatePolicy {
  signing: DocumentSigning;
  /** PR-UDF-095: the filed template and the approval of its text; checked at each `issue`. */
  template?: DocumentTemplateSource;
  /**
   * PR-FBX-69: how long a presigned GET made at a delivery's click lives, 1 to 300 seconds
   * (IPB-02-15); default 300. A longer value is refused at registration.
   */
  deliveryTtlSeconds?: number;
}

/** The longest a presigned GET of a delivered document lives (IPB-02-15; owner answer #280). */
export const DELIVERY_MAX_TTL_SECONDS = 300;
/** The most recipients one delivery names; each is checked at the click. */
export const DELIVERY_MAX_RECIPIENTS = 50;
/** The placeholder a delivery's deep link must hold once; it becomes the delivery id. */
export const DELIVERY_ID_PLACEHOLDER = ":deliveryId";

const TEMPLATE_CODE = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,119}$/;
const TEMPLATE_VERSION = /^[A-Za-z0-9][A-Za-z0-9_.+-]{0,63}$/;
const APPROVAL_ID = /^[A-Za-z0-9_.:-]{3,200}$/;

export const DOCUMENT_ISSUE_STATES = [
  "rendered",
  "reviewed",
  "approval_pending",
  "approved",
  "signing",
  "signed",
  "archived",
  "rejected",
  "expired",
  "failed",
] as const;
export type DocumentIssueState = (typeof DOCUMENT_ISSUE_STATES)[number];

/** Why a step is refused; the error's `reason`. */
export type DocumentIssueRefusal =
  | "template_unregistered"
  | "signers_required"
  | "signers_not_expected"
  | "signers_changed"
  | "format_not_signable"
  | "retention_invalid"
  | "render_unverified"
  | "approval_unavailable"
  | "approval_mismatch"
  | "review_not_applicable"
  | "not_signable"
  | "not_archivable"
  | "hash_mismatch"
  | "esign_unavailable"
  | "template_unapproved"
  | "not_deliverable"
  | "notify_unavailable"
  | "delivery_invalid"
  | "delivery_key_reused"
  | "delivery_person_only";

/** A refused step (409); nothing was changed, except where `hash_mismatch` recorded `failed`. */
export class DocumentIssueError extends ConflictError {
  readonly code = "document_issue_refused";
  constructor(
    readonly reason: DocumentIssueRefusal,
    detail: string,
  ) {
    super(`${reason}: ${detail}`);
    this.name = "DocumentIssueError";
  }
}

export interface DocumentIssue {
  id: string;
  templateId: string;
  templateVersion: string | null;
  format: RenderFormat;
  signing: DocumentSigning;
  /** SHA-256 of the canonical JSON of the template data (never the data). */
  dataSha256: string;
  renderedKey: string;
  renderedSha256: string;
  approvalId: string | null;
  reviewedBy: string | null;
  reviewedAt: Date | null;
  /** SHA-256 of the canonical signer list given at `issue` (never the signers' details). */
  signersSha256: string | null;
  envelopeId: string | null;
  signedKey: string | null;
  signedSha256: string | null;
  archivedKey: string | null;
  archivedSha256: string | null;
  /** The unsigned rendered copy, archived beside the signed one (R1-D-318 (2)). */
  renderedArchivedKey: string | null;
  renderedArchivedSha256: string | null;
  /** PR-UDF-095: the filed template and the approval of its text, from the policy in force. */
  templateCode: string | null;
  templateSourceVersion: string | null;
  templateApprovalId: string | null;
  retainUntil: Date;
  state: DocumentIssueState;
  failureReason: string | null;
  createdBy: string;
  createdAt: Date;
  updatedAt: Date;
}

/** What `deliver` sends (PR-FBX-69): a NOTIFY message whose deep link opens the document. */
export interface DeliverDocumentInput {
  /** The NOTIFY class of the message, from the product's catalogue. */
  classId: string;
  /**
   * The principals the message goes to (`usr_…` or a product `party_ref`; never an address), at
   * most 50. Only they, or whoever the product's `deliveryAccess` admits, can open the document.
   */
  to: readonly string[];
  /**
   * The product's signed-in route that opens the document, holding `:deliveryId` exactly once, for
   * example `/documents/deliveries/:deliveryId`. It never carries a file link.
   */
  deepLink: string;
  /** INTERNAL template variables only (NOTIFY's rule); content above INTERNAL is behind the link. */
  vars?: Record<string, string | number | boolean>;
  locale?: string;
  /** The caller's key: a repeat with the same key and the same message sends nothing new. */
  idempotencyKey: string;
}

/** One delivery of an archived document (PR-FBX-69): never the URL of the file. */
export interface DocumentDelivery {
  id: string;
  issueId: string;
  classId: string;
  recipients: string[];
  /** The archived copy's SHA-256, as recorded on the issue. */
  documentSha256: string;
  state: "pending" | "sent";
  /** NOTIFY's message id (`ntf_…`), once sent. */
  notifyMessageId: string | null;
  channels: NotifyChannel[] | null;
  createdBy: string;
  createdAt: Date;
  sentAt: Date | null;
  /** Each presign made at a click: its expiry and who asked, never the URL. */
  presigns: { expiresAt: Date; ttlSeconds: number; presignedBy: string; createdAt: Date }[];
}

/** What `openDelivery` returns at the click: a presigned GET of the archived copy. */
export interface DeliveryLink {
  deliveryId: string;
  issueId: string;
  /** A presigned GET, at most 300 seconds, an attachment with no-cache (IPB-02-15, IPB-02-44). */
  url: string;
  expiresAt: Date;
  sha256: string;
}

export interface IssueDocumentInput {
  templateId: string;
  data: Record<string, unknown>;
  format: RenderFormat;
  /** Where DOCGEN writes the render: `tenant/<tenant id>/<module>`. */
  outputPrefix: string;
  /** Required for a `signing: "required"` template, refused for an unsigned one. */
  signers?: readonly Signer[];
  /** Maker-checker, where the product's rules ask: a request on `DOCUMENT_ISSUE_ACTION`. */
  approval?: { riskClass: "R2" | "R3" | "R4" | "R5"; summary?: string };
  /** The archive's retention; the product's input, at least later than now (IPB-01-29). */
  retainUntil: Date;
}

export interface SendForSignatureInput {
  /** The signers given at `issue`, again (only their SHA-256 was kept); any change is refused. */
  signers: readonly Signer[];
  order?: "sequential" | "parallel";
  fields?: Parameters<EsignPort["createEnvelope"]>[3];
}

export interface DocumentIssuerOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  docgen: DocgenPort;
  storage: StoragePort;
  /** Needed to send signing templates; an issuer without it refuses `esign_unavailable`. */
  esign?: EsignPort;
  /** Needed for `approval`; an issuer without it refuses `approval_unavailable`. */
  approvals?: ApprovalsEngine;
  /** Needed for `deliver` (PR-FBX-69); an issuer without it refuses `notify_unavailable`. */
  notify?: NotifyPort;
  /**
   * PR-FBX-69: who else may open a delivery at the click, besides a principal the delivery names
   * (for example a borrower signed in under a `party_ref` the delivery names, or staff holding a
   * role). Called in the opener's context; anything but `true` is refused as not found (IPB-02-14).
   */
  deliveryAccess?: (ctx: KernelContext, delivery: DocumentDelivery) => Promise<boolean>;
  /**
   * PR-UDF-095: reads the approval a template's `template` names (for example from the CMS template
   * library), in the caller's context. Needed to register a template with a `template` source.
   */
  templateApproval?: (
    ctx: KernelContext,
    approvalId: string,
  ) => Promise<TemplateApprovalRecord | null>;
  /**
   * The STORAGE module the archive goes under (`tenant/<tenant id>/<module>/<ULID>.<ext>`);
   * default `document_archive`.
   */
  archiveModule?: string;
  /**
   * Stores the hashes of the document's data and of its signers under the tenant's key (R1-D-656).
   * Without it both are plain: whoever knows a signer's name can find the number by trying all.
   * `dataSha256` and `signersSha256` are then no longer the SHA-256 of what you passed.
   */
  hasher?: ValueHasher;
  now?: () => Date;
}

const SIGNABLE: readonly RenderFormat[] = ["pdf", "pdfa"];
const EXTENSIONS: Record<RenderFormat, string> = {
  pdf: "pdf",
  pdfa: "pdf",
  docx: "docx",
  html: "html",
  odt: "odt",
};
const CONTENT_TYPES: Record<RenderFormat, string> = {
  pdf: "application/pdf",
  pdfa: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  html: "text/html; charset=utf-8",
  odt: "application/vnd.oasis.opendocument.text",
};
const ARCHIVE_CLASS: BucketClass = "REGULATED";

interface Row {
  id: string;
  template_id: string;
  template_version: string | null;
  format: RenderFormat;
  signing: DocumentSigning;
  data_sha256: string;
  rendered_key: string;
  rendered_sha256: string;
  approval_id: string | null;
  reviewed_by: string | null;
  reviewed_at: Date | null;
  signers_sha256: string | null;
  envelope_id: string | null;
  signed_key: string | null;
  signed_sha256: string | null;
  archived_key: string | null;
  archived_sha256: string | null;
  rendered_archived_key: string | null;
  rendered_archived_sha256: string | null;
  template_code: string | null;
  template_source_version: string | null;
  template_approval_id: string | null;
  retain_until: Date;
  state: DocumentIssueState;
  failure_reason: string | null;
  created_by: string;
  created_at: Date;
  updated_at: Date;
}

const toIssue = (r: Row): DocumentIssue => ({
  id: r.id,
  templateId: r.template_id,
  templateVersion: r.template_version,
  format: r.format,
  signing: r.signing,
  dataSha256: r.data_sha256,
  renderedKey: r.rendered_key,
  renderedSha256: r.rendered_sha256,
  approvalId: r.approval_id,
  reviewedBy: r.reviewed_by,
  reviewedAt: r.reviewed_at,
  signersSha256: r.signers_sha256,
  envelopeId: r.envelope_id,
  signedKey: r.signed_key,
  signedSha256: r.signed_sha256,
  archivedKey: r.archived_key,
  archivedSha256: r.archived_sha256,
  renderedArchivedKey: r.rendered_archived_key,
  renderedArchivedSha256: r.rendered_archived_sha256,
  templateCode: r.template_code,
  templateSourceVersion: r.template_source_version,
  templateApprovalId: r.template_approval_id,
  retainUntil: r.retain_until,
  state: r.state,
  failureReason: r.failure_reason,
  createdBy: r.created_by,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

/** What the approval request binds: the record, the template version and the exact render. */
function approvalPayload(r: {
  id: string;
  template_id: string;
  template_version: string | null;
  rendered_sha256: string;
  signers_sha256: string | null;
}): Record<string, unknown> {
  return {
    document_issue_id: r.id,
    template_id: r.template_id,
    template_version: r.template_version,
    rendered_sha256: r.rendered_sha256,
    signers_sha256: r.signers_sha256,
  };
}

/** The ledger's view of a record: its id, template and hashes, never data or signer details. */
function ledgerView(r: Row): Record<string, unknown> {
  return {
    state: r.state,
    template_id: r.template_id,
    template_version: r.template_version,
    rendered_sha256: r.rendered_sha256,
    ...(r.approval_id ? { approval_id: r.approval_id } : {}),
    ...(r.envelope_id ? { envelope_id: r.envelope_id } : {}),
    ...(r.archived_key ? { archived_key: r.archived_key } : {}),
    ...(r.rendered_archived_key ? { rendered_archived_key: r.rendered_archived_key } : {}),
    ...(r.signed_sha256 ? { signed_sha256: r.signed_sha256 } : {}),
    ...(r.archived_sha256 ? { archived_sha256: r.archived_sha256 } : {}),
    ...(r.rendered_archived_sha256 ? { rendered_archived_sha256: r.rendered_archived_sha256 } : {}),
    ...(r.template_approval_id
      ? {
          template_code: r.template_code,
          template_source_version: r.template_source_version,
          template_approval_id: r.template_approval_id,
        }
      : {}),
    ...(r.failure_reason ? { failure_reason: r.failure_reason } : {}),
  };
}

interface DeliveryRow {
  id: string;
  issue_id: string;
  idempotency_key: string;
  class_id: string;
  recipient_refs: string[];
  document_sha256: string;
  state: "pending" | "sent";
  notify_message_id: string | null;
  channels: string[] | null;
  created_by: string;
  created_at: Date;
  sent_at: Date | null;
}

interface PresignRow {
  id: string;
  delivery_id: string;
  ttl_seconds: number;
  expires_at: Date;
  presigned_by: string;
  created_at: Date;
}

const CLASS_ID = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)+$/;
/** `usr_…` or a product `party_ref`: never an address (no `@`, no `+`, no spaces). */
const RECIPIENT_REF = /^[A-Za-z0-9_.:-]{3,120}$/;
/** NOTIFY's deep-link shape (`NotificationRequest.deepLink`): a path of the product's own. */
const DEEP_LINK = /^\/[A-Za-z0-9/_:.?=&%-]*$/;
const VAR_NAME = /^[a-z][a-zA-Z0-9_]*$/;

/** The recipients, de-duplicated in order, once the input is checked (`delivery_invalid`). */
function checkDeliveryInput(input: DeliverDocumentInput): string[] {
  const bad = (detail: string) => new DocumentIssueError("delivery_invalid", detail);
  if (!CLASS_ID.test(input.classId)) throw bad("classId is not a NOTIFY class id");
  if (
    typeof input.idempotencyKey !== "string" ||
    input.idempotencyKey.length < 8 ||
    input.idempotencyKey.length > 200
  )
    throw bad("idempotencyKey must be 8 to 200 characters");
  if (!DEEP_LINK.test(input.deepLink) || input.deepLink.split(DELIVERY_ID_PLACEHOLDER).length !== 2)
    throw bad(`deepLink must be a path of the product's holding ${DELIVERY_ID_PLACEHOLDER} once`);
  const to = [...new Set(input.to)];
  if (to.length < 1 || to.length > DELIVERY_MAX_RECIPIENTS)
    throw bad(`a delivery names 1 to ${DELIVERY_MAX_RECIPIENTS} recipients`);
  if (!to.every((r) => RECIPIENT_REF.test(r)))
    throw bad("a recipient is a principal reference, never an address");
  for (const [k, v] of Object.entries(input.vars ?? {})) {
    if (!VAR_NAME.test(k)) throw bad(`variable ${k} is not a NOTIFY variable name`);
    if (typeof v === "string" ? v.length > 500 : typeof v !== "number" && typeof v !== "boolean")
      throw bad(`variable ${k} must be a string of at most 500 characters, a number or a boolean`);
  }
  return to;
}

const sameRefs = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && [...a].sort().join("\n") === [...b].sort().join("\n");

const isStorageExists = (e: unknown): boolean =>
  (e as { code?: unknown } | null)?.code === "IPB-STOR-003";

/**
 * `issueDocument`: render → review or approval → signing → archive. Construct one per product with
 * its ports, register each template's signing rule, then call the steps in order; each returns
 * the record as it now stands.
 */
export class DocumentIssuer {
  private readonly templates = new Map<string, DocumentTemplatePolicy>();
  private readonly now: () => Date;

  constructor(private readonly o: DocumentIssuerOptions) {
    this.now = o.now ?? (() => new Date());
  }

  /**
   * Register a template's signing rule. An unregistered template is refused. With `template`
   * (PR-UDF-095) the issuer needs a `templateApproval` reader, and each `issue` checks that the named
   * approval is `approved` and covers that code and version (`template_unapproved` otherwise).
   */
  registerTemplate(templateId: string, policy: DocumentTemplatePolicy): this {
    if (policy.signing !== "required" && policy.signing !== "none")
      throw new RangeError(`signing must be "required" or "none"`);
    const t = policy.template;
    if (t !== undefined) {
      if (
        !TEMPLATE_CODE.test(t.code) ||
        !TEMPLATE_VERSION.test(t.version) ||
        !APPROVAL_ID.test(t.approvalId)
      )
        throw new RangeError("template needs a code, a version and an approval id");
      if (!this.o.templateApproval)
        throw new RangeError("a template source needs the issuer's templateApproval reader");
    }
    const ttl = policy.deliveryTtlSeconds;
    if (ttl !== undefined && (!Number.isInteger(ttl) || ttl < 1 || ttl > DELIVERY_MAX_TTL_SECONDS))
      throw new RangeError(
        `deliveryTtlSeconds must be an integer from 1 to ${DELIVERY_MAX_TTL_SECONDS} (IPB-02-15)`,
      );
    this.templates.set(templateId, {
      signing: policy.signing,
      ...(t ? { template: { code: t.code, version: t.version, approvalId: t.approvalId } } : {}),
      ...(ttl !== undefined ? { deliveryTtlSeconds: ttl } : {}),
    });
    return this;
  }

  /** The registered rule, or undefined. */
  templatePolicy(templateId: string): DocumentTemplatePolicy | undefined {
    const p = this.templates.get(templateId);
    return p ? { ...p, ...(p.template ? { template: { ...p.template } } : {}) } : undefined;
  }

  /** PR-UDF-095: the approval of the template's text is approved and covers its code and version. */
  private async checkTemplateApproval(
    ctx: KernelContext,
    t: DocumentTemplateSource,
  ): Promise<void> {
    const rec = await this.o.templateApproval!(ctx, t.approvalId);
    if (!rec || rec.state !== "approved" || rec.code !== t.code || rec.version !== t.version)
      throw new DocumentIssueError(
        "template_unapproved",
        `approval ${t.approvalId} does not pass ${t.code} ${t.version}${rec ? ` (${rec.state})` : ""}`,
      );
  }

  /**
   * The policy to register on the approvals engine for `DOCUMENT_ISSUE_ACTION`:
   * `approvals.register(DOCUMENT_ISSUE_ACTION, issuer.approvalPolicy({ checkerRoles }))`. Its
   * executor moves the document to `approved` in the approval's executing transaction, once the
   * request's payload is checked against the record's render. The maker is never the checker
   * (PL3-D-07, the engine's rule); a delay, where the risk class has one, runs first.
   */
  approvalPolicy(base: Omit<ActionPolicy, "execute" | "autoExecute"> = {}): ActionPolicy {
    return {
      ...base,
      autoExecute: true,
      execute: async (tx, payload, request) => {
        const id = payload["document_issue_id"];
        if (typeof id !== "string") throw new ConflictError("not a document issue approval");
        const cur = await this.lock(tx, id);
        if (
          cur.approval_id !== request.id ||
          canonicalDigest(payload) !== canonicalDigest(approvalPayload(cur))
        )
          throw new DocumentIssueError(
            "approval_mismatch",
            "the approval request does not cover this render",
          );
        if (cur.state !== "approval_pending") return;
        const row = await this.update(tx, id, "state = 'approved'", [], ["approval_pending"]);
        await this.ledger(tx, "approve", row);
      },
    };
  }

  /**
   * Render the template and record it (`rendered`); with `approval`, raise the maker-checker
   * request in the same transaction (`approval_pending`). The render is read back from STORAGE and
   * its SHA-256 checked before anything is recorded.
   */
  async issue(ctx: KernelContext, input: IssueDocumentInput): Promise<DocumentIssue> {
    const policy = this.templates.get(input.templateId);
    if (!policy)
      throw new DocumentIssueError(
        "template_unregistered",
        `template ${input.templateId} has no registered signing rule`,
      );
    const signers = input.signers ?? [];
    if (policy.signing === "required") {
      if (!signers.length)
        throw new DocumentIssueError(
          "signers_required",
          `template ${input.templateId} is registered as needing signatures`,
        );
      if (!SIGNABLE.includes(input.format))
        throw new DocumentIssueError(
          "format_not_signable",
          `a signed document is rendered as pdf or pdfa, not ${input.format}`,
        );
      if (!this.o.esign)
        throw new DocumentIssueError("esign_unavailable", "this issuer has no ESIGN port");
    } else if (signers.length) {
      throw new DocumentIssueError(
        "signers_not_expected",
        `template ${input.templateId} is registered as unsigned`,
      );
    }
    if (!(input.retainUntil instanceof Date) || !(input.retainUntil > this.now()))
      throw new DocumentIssueError("retention_invalid", "retainUntil must be later than now");
    if (input.approval && !this.o.approvals)
      throw new DocumentIssueError("approval_unavailable", "this issuer has no approvals engine");
    if (policy.template) await this.checkTemplateApproval(ctx, policy.template);

    const rendered = await this.o.docgen.render(
      {
        templateId: input.templateId,
        data: input.data,
        format: input.format,
        outputPrefix: input.outputPrefix,
      },
      { dataClass: "CONFIDENTIAL" },
    );
    const stored = await this.o.storage.get(rendered.file.storageKey);
    if (sha256Hex(stored.body) !== rendered.file.sha256)
      throw new DocumentIssueError(
        "render_unverified",
        "the stored render's SHA-256 is not the one DOCGEN returned",
      );

    const id = newId("dis");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const inserted = await tx.query<Row>(
          `insert into workflow.document_issue
             (id, tenant_id, template_id, template_version, format, signing, data_sha256,
              rendered_key, rendered_sha256, signers_sha256, retain_until, state, created_by,
              template_code, template_source_version, template_approval_id)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'rendered', $12, $13, $14, $15)
           returning *`,
          [
            id,
            ctx.tenantId,
            input.templateId,
            rendered.templateVersion,
            input.format,
            policy.signing,
            keptHash(this.o.hasher, ctx.tenantId, canonicalDigest(input.data)),
            rendered.file.storageKey,
            rendered.file.sha256,
            signers.length ? keptHash(this.o.hasher, ctx.tenantId, canonicalDigest(signers)) : null,
            input.retainUntil,
            ctx.principal.id,
            policy.template?.code ?? null,
            policy.template?.version ?? null,
            policy.template?.approvalId ?? null,
          ],
        );
        let row = inserted.rows[0]!;
        await this.ledger(tx, "issue", row);
        if (input.approval) {
          const { id: approvalId } = await this.o.approvals!.request(tx, {
            action: DOCUMENT_ISSUE_ACTION,
            riskClass: input.approval.riskClass,
            payload: approvalPayload(row),
            payloadDataClass: "CONFIDENTIAL",
            summary:
              input.approval.summary ??
              `Issue ${input.templateId}${rendered.templateVersion ? ` v${rendered.templateVersion}` : ""}`,
          });
          row = await this.update(
            tx,
            id,
            "approval_id = $2, state = 'approval_pending'",
            [approvalId],
            ["rendered"],
          );
          await this.ledger(tx, "approval_requested", row);
        }
        return toIssue(row);
      },
      { action: "workflow.document_issue.issue" },
    );
  }

  /**
   * A person reviewed the render of an unsigned document with no approval (R1-D-318 (1)): it may
   * now be archived. Never an agent (IPB-02-10), and never the person who issued it (IPB-SEC-007;
   * plan §8, 2b). A signing template, or one under approval, has no
   * review step and is refused `review_not_applicable`.
   */
  async review(ctx: KernelContext, id: string): Promise<DocumentIssue> {
    if (isAgentPrincipal(ctx))
      throw new IpbError("IPB-SEC-004", {
        detail: "a person reviews a document before it is archived",
        meta: { action: "workflow.document_issue.review" },
      });
    const seen = await this.loadRow(ctx, id);
    if (seen.state === "reviewed") return toIssue(seen);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const cur = await this.lock(tx, id);
        if (cur.created_by === ctx.principal.id)
          throw new IpbError("IPB-SEC-007", {
            detail: "the person who issued a document does not review it",
            meta: { action: "workflow.document_issue.review" },
          });
        if (cur.signing !== "none" || cur.approval_id || cur.state !== "rendered")
          throw new DocumentIssueError(
            "review_not_applicable",
            "only an unsigned document with no approval is reviewed, once, after its render",
          );
        const row = await this.update(
          tx,
          id,
          "reviewed_by = $2, reviewed_at = now(), state = 'reviewed'",
          [ctx.principal.id],
          ["rendered"],
        );
        await this.ledger(tx, "review", row);
        return toIssue(row);
      },
      { action: "workflow.document_issue.review" },
    );
  }

  /**
   * Bring the record in line with its approval request: `rejected` when rejected or cancelled,
   * `expired` when expired. Approval itself arrives through `approvalPolicy`'s executor; this also
   * catches an executed request whose record is still pending (`approved`). The
   * payload of an executed request must still be this record's render; anything else is refused.
   */
  async refreshApproval(ctx: KernelContext, id: string): Promise<DocumentIssue> {
    const cur = await this.get(ctx, id);
    if (cur.state !== "approval_pending" || !cur.approvalId) return cur;
    if (!this.o.approvals)
      throw new DocumentIssueError("approval_unavailable", "this issuer has no approvals engine");
    const apr = await this.o.approvals.get(ctx, cur.approvalId);
    const next: { state: DocumentIssueState; reason: string | null } | null =
      apr.state === "executed"
        ? { state: "approved", reason: null }
        : apr.state === "rejected"
          ? { state: "rejected", reason: "approval_rejected" }
          : apr.state === "cancelled"
            ? { state: "rejected", reason: "approval_cancelled" }
            : apr.state === "expired"
              ? { state: "expired", reason: "approval_expired" }
              : null;
    if (!next) return cur;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row0 = await this.lock(tx, id);
        if (row0.state !== "approval_pending")
          return toIssue(await this.stale(tx, "approval", row0));
        if (
          apr.action !== DOCUMENT_ISSUE_ACTION ||
          // Only a yes needs the payload: one that cannot be opened can still be refused.
          (next.state === "approved" &&
            !(await this.o.approvals!.covers(ctx, apr.id, approvalPayload(row0))))
        )
          throw new DocumentIssueError(
            "approval_mismatch",
            "the approval request does not cover this render",
          );
        const row = await this.update(
          tx,
          id,
          "state = $2, failure_reason = $3",
          [next.state, next.reason],
          ["approval_pending"],
        );
        await this.ledger(tx, next.state === "approved" ? "approve" : next.state, row);
        return toIssue(row);
      },
      { action: "workflow.document_issue.approval" },
    );
  }

  /**
   * Send a signing template's render for signature: from `rendered` (no approval) or `approved`.
   * The signers must be exactly those given at `issue`. Without an approval an agent may not send
   * (signing is R3; an agent is only ever the maker). A second call returns the record unchanged.
   */
  async sendForSignature(
    ctx: KernelContext,
    id: string,
    input: SendForSignatureInput,
  ): Promise<DocumentIssue> {
    const esign = this.o.esign;
    if (!esign) throw new DocumentIssueError("esign_unavailable", "this issuer has no ESIGN port");
    const cur = await this.loadRow(ctx, id);
    if (cur.envelope_id) return toIssue(cur);
    if (cur.signing !== "required")
      throw new DocumentIssueError(
        "not_signable",
        "an unsigned template is never sent for signature",
      );
    const ready = cur.approval_id ? cur.state === "approved" : cur.state === "rendered";
    if (!ready)
      throw new DocumentIssueError(
        "not_signable",
        cur.approval_id
          ? `the approval must be executed first (state ${cur.state})`
          : `state ${cur.state}`,
      );
    if (!cur.approval_id && isAgentPrincipal(ctx))
      throw new IpbError("IPB-SEC-004", {
        detail: "an agent may not send a document for signature without an approval",
        meta: { action: "workflow.document_issue.send" },
      });
    if (
      !input.signers.length ||
      !keptHashes(this.o.hasher, ctx.tenantId, canonicalDigest(input.signers)).includes(
        cur.signers_sha256 ?? "",
      )
    )
      throw new DocumentIssueError(
        "signers_changed",
        "the signers are not the ones given when the document was issued",
      );

    const { envelopeId } = await esign.createEnvelope(
      { documentId: cur.id, sha256: cur.rendered_sha256, storageKey: cur.rendered_key },
      [...input.signers],
      input.order ?? "sequential",
      input.fields ?? [],
      { idempotencyKey: `${cur.id}:envelope`, dataClass: "CONFIDENTIAL" },
    );
    await esign.sendForSignature(envelopeId, { idempotencyKey: `${cur.id}:send` });
    const out = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<Row>(
          `update workflow.document_issue
              set envelope_id = $2, state = 'signing', updated_at = now()
            where id = $1 and envelope_id is null and state in ('rendered', 'approved')
            returning *`,
          [id, envelopeId],
        );
        const row = r.rows[0];
        if (!row)
          return { row: await this.stale(tx, "send", await this.lock(tx, id)), duplicate: true };
        await this.ledger(tx, "send", row);
        return { row, duplicate: false };
      },
      { action: "workflow.document_issue.send" },
    );
    // Another call won the race: withdraw this envelope rather than leave two in flight.
    if (out.duplicate && out.row.envelope_id !== envelopeId)
      await esign.cancel(envelopeId, "duplicate envelope for one document issue");
    return toIssue(out.row);
  }

  /**
   * Read the envelope back from ESIGN (after its webhook, or on a product timer). Completed: the
   * signed file is downloaded, read back and its SHA-256 checked (`signed`). Declined: `rejected`;
   * expired: `expired`; cancelled or failed: `failed`. Still in progress: unchanged.
   */
  async completeSigning(ctx: KernelContext, id: string): Promise<DocumentIssue> {
    const esign = this.o.esign;
    if (!esign) throw new DocumentIssueError("esign_unavailable", "this issuer has no ESIGN port");
    const cur = await this.loadRow(ctx, id);
    if (cur.state !== "signing" || !cur.envelope_id) return toIssue(cur);
    const status = await esign.getStatus(cur.envelope_id);
    let set: { state: DocumentIssueState; reason: string | null; key?: string; sha?: string };
    if (status.state === "completed") {
      const signed = await esign.downloadSigned(cur.envelope_id);
      const body = (await this.o.storage.get(signed.storageKey)).body;
      set =
        sha256Hex(body) === signed.sha256
          ? { state: "signed", reason: null, key: signed.storageKey, sha: signed.sha256 }
          : { state: "failed", reason: "signed_hash_mismatch" };
    } else if (status.state === "declined") set = { state: "rejected", reason: "signer_declined" };
    else if (status.state === "expired") set = { state: "expired", reason: "envelope_expired" };
    else if (status.state === "cancelled" || status.state === "failed")
      set = { state: "failed", reason: `envelope_${status.state}` };
    else return toIssue(cur);
    const row = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row0 = await this.lock(tx, id);
        if (row0.state !== "signing") return this.stale(tx, "sign", row0);
        const row = await this.update(
          tx,
          id,
          "state = $2, failure_reason = $3, signed_key = $4, signed_sha256 = $5",
          [set.state, set.reason, set.key ?? null, set.sha ?? null],
          ["signing"],
        );
        await this.ledger(tx, set.state === "signed" ? "sign" : set.state, row);
        return row;
      },
      { action: "workflow.document_issue.sign" },
    );
    return toIssue(row);
  }

  /**
   * Archive write-once in REGULATED with the record's retention: a signed document's signed file
   * and, beside it, its unsigned render (R1-D-318 (2)); an unsigned document's render once it is
   * `reviewed` or `approved`. Each source is read back and must hash to the recorded SHA-256, and
   * each archived copy is read back again and proved immutable. A changed source is recorded
   * `failed` (`hash_mismatch`) and refused. A signing template is never archived unsigned.
   */
  async archive(ctx: KernelContext, id: string): Promise<DocumentIssue> {
    const cur = await this.loadRow(ctx, id);
    if (cur.state === "archived") return toIssue(cur);
    const ok =
      cur.signing === "required"
        ? cur.state === "signed"
        : cur.state === "reviewed" || cur.state === "approved";
    if (!ok)
      throw new DocumentIssueError(
        "not_archivable",
        cur.signing === "required"
          ? `a signing template is archived only once signed (state ${cur.state})`
          : `an unsigned document is archived only once reviewed or approved (state ${cur.state})`,
      );
    if (!(cur.retain_until > this.now()))
      throw new DocumentIssueError("retention_invalid", "the retention date has passed");

    // The archive keys are recorded before anything is written, so a retry writes to the same
    // write-once keys and can never leave a second retained copy.
    const keyed = cur.archived_key ? cur : await this.archiveKeys(ctx, id);
    const copies: { key: string; from: string; sha: string; contentType: string }[] =
      cur.signing === "required"
        ? [
            {
              key: keyed.archived_key!,
              from: cur.signed_key!,
              sha: cur.signed_sha256!,
              contentType: "application/pdf",
            },
            {
              key: keyed.rendered_archived_key!,
              from: cur.rendered_key,
              sha: cur.rendered_sha256,
              contentType: CONTENT_TYPES[cur.format],
            },
          ]
        : [
            {
              key: keyed.archived_key!,
              from: cur.rendered_key,
              sha: cur.rendered_sha256,
              contentType: CONTENT_TYPES[cur.format],
            },
          ];
    for (const c of copies) {
      const src = await this.o.storage.get(c.from);
      if (sha256Hex(src.body) !== c.sha) {
        await this.fail(ctx, id, "hash_mismatch");
        throw new DocumentIssueError(
          "hash_mismatch",
          "a file to archive no longer has its recorded SHA-256",
        );
      }
      try {
        await this.o.storage.putWithRetention(c.key, src.body, cur.retain_until, {
          bucketClass: ARCHIVE_CLASS,
          contentType: c.contentType,
          sha256: c.sha,
        });
      } catch (e) {
        // A retry after a write that landed: the write-once copy is there already; it is checked
        // below like a fresh one.
        if (!isStorageExists(e)) throw e;
      }
      const back = await this.o.storage.get(c.key);
      if (sha256Hex(back.body) !== c.sha) {
        await this.fail(ctx, id, "hash_mismatch");
        throw new DocumentIssueError(
          "hash_mismatch",
          "the archived copy does not have the recorded SHA-256",
        );
      }
      await this.o.storage.assertImmutable(c.key);
    }
    const [main, renderedCopy] = copies;
    const row = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row0 = await this.lock(tx, id);
        if (row0.state === "archived") return this.stale(tx, "archive", row0);
        const row = await this.update(
          tx,
          id,
          "archived_sha256 = $2, rendered_archived_sha256 = $3, state = 'archived'",
          [main!.sha, renderedCopy?.sha ?? null],
          [cur.state],
        );
        await this.ledger(tx, "archive", row);
        return row;
      },
      { action: "workflow.document_issue.archive" },
    );
    return toIssue(row);
  }

  /**
   * Deliver an archived document through NOTIFY (Finbyx PR-FBX-69; owner answer #280, option (i)).
   * The message carries `deepLink` with the delivery id in place of `:deliveryId`: a route of the
   * product's that asks the person to sign in and then calls `openDelivery`. No link to the file is
   * made here or sent. The delivery is recorded (`pending`) before NOTIFY is called and marked
   * `sent` with NOTIFY's message id and channels after; NOTIFY's own idempotency key is the
   * delivery's id, so a retry with the same `idempotencyKey` completes the same delivery and never
   * sends twice. NOTIFY applies its own rules (classes, preferences, an agent's policy); nothing here
   * widens them.
   */
  async deliver(
    ctx: KernelContext,
    issueId: string,
    input: DeliverDocumentInput,
  ): Promise<DocumentDelivery> {
    const notify = this.o.notify;
    if (!notify)
      throw new DocumentIssueError("notify_unavailable", "the issuer has no NOTIFY port");
    const recipients = checkDeliveryInput(input);
    const row = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const issue = await this.lock(tx, issueId);
        if (issue.state !== "archived" || !issue.archived_key || !issue.archived_sha256)
          throw new DocumentIssueError(
            "not_deliverable",
            `only an archived document is delivered (state ${issue.state})`,
          );
        const prior = await tx.query<DeliveryRow>(
          `select * from workflow.document_delivery
            where tenant_id = $1 and issue_id = $2 and idempotency_key = $3 for update`,
          [ctx.tenantId, issueId, input.idempotencyKey],
        );
        const p = prior.rows[0];
        if (p) {
          if (p.class_id !== input.classId || !sameRefs(p.recipient_refs, recipients))
            throw new DocumentIssueError(
              "delivery_key_reused",
              "the idempotency key was used for another message",
            );
          await this.deliveryLedger(tx, "deliver", p, { stale: true });
          return p;
        }
        const r = await tx.query<DeliveryRow>(
          `insert into workflow.document_delivery
             (id, tenant_id, issue_id, idempotency_key, class_id, recipient_refs, document_sha256,
              state, created_by)
           values ($1, $2, $3, $4, $5, $6, $7, 'pending', $8) returning *`,
          [
            newId("ddl"),
            ctx.tenantId,
            issueId,
            input.idempotencyKey,
            input.classId,
            recipients,
            issue.archived_sha256,
            ctx.principal.id,
          ],
        );
        await this.deliveryLedger(tx, "deliver", r.rows[0]!);
        return r.rows[0]!;
      },
      { action: "workflow.document_delivery.deliver" },
    );
    if (row.state === "sent") return this.toDelivery(ctx, row);
    const sent = await notify.send(ctx, {
      class: input.classId,
      to: recipients.map((ref) => ({ ref })),
      vars: { ...(input.vars ?? {}) },
      deepLink: input.deepLink.replace(DELIVERY_ID_PLACEHOLDER, row.id),
      ...(input.locale ? { locale: input.locale } : {}),
      idempotencyKey: `workflow.delivery:${row.id}`,
    });
    const channels = [...new Set(sent.deliveries.map((d) => d.channel))].sort();
    const done = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const cur = await tx.query<DeliveryRow>(
          "select * from workflow.document_delivery where id = $1 for update",
          [row.id],
        );
        const c = cur.rows[0];
        if (!c) throw new NotFoundError("document delivery");
        if (c.state === "sent") {
          await this.deliveryLedger(tx, "sent", c, { stale: true });
          return c;
        }
        const r = await tx.query<DeliveryRow>(
          `update workflow.document_delivery
              set state = 'sent', notify_message_id = $2, channels = $3, sent_at = now()
            where id = $1 and state = 'pending' returning *`,
          [row.id, sent.notificationId, channels],
        );
        await this.deliveryLedger(tx, "sent", r.rows[0]!);
        return r.rows[0]!;
      },
      { action: "workflow.document_delivery.sent" },
    );
    return this.toDelivery(ctx, done);
  }

  /**
   * At the click (PR-FBX-69; owner answer #280, option (i)): the product's signed-in route calls this
   * in the person's context. The person must be one of the delivery's recipients, or the product's
   * `deliveryAccess` must admit them; anyone else is answered as if the delivery did not exist
   * (IPB-02-14). An agent never opens a delivery. The archived copy is proved immutable (attributes
   * only), then presigned for the template's `deliveryTtlSeconds` (at most 300, IPB-02-15) as an
   * attachment with no-cache (IPB-02-44, PR-UDF-060). The presign's expiry is recorded with its
   * ledger entry in one transaction; the URL is returned once and never stored.
   */
  async openDelivery(ctx: KernelContext, deliveryId: string): Promise<DeliveryLink> {
    if (isAgentPrincipal(ctx))
      throw new DocumentIssueError(
        "delivery_person_only",
        "a delivered document is opened by a signed-in person, never an agent",
      );
    const found = await this.o.kernel.read(ctx, async (tx) => {
      const d = await tx.query<DeliveryRow>(
        "select * from workflow.document_delivery where id = $1",
        [deliveryId],
      );
      if (!d.rows[0]) return undefined;
      const i = await tx.query<Row>("select * from workflow.document_issue where id = $1", [
        d.rows[0].issue_id,
      ]);
      return { d: d.rows[0], i: i.rows[0] };
    });
    if (!found?.i) throw new NotFoundError("document delivery");
    const { d, i } = found;
    const named = d.recipient_refs.includes(ctx.principal.id);
    if (!named) {
      const admit = this.o.deliveryAccess
        ? await this.o.deliveryAccess(ctx, await this.toDelivery(ctx, d))
        : false;
      if (admit !== true) throw new NotFoundError("document delivery");
    }
    if (i.state !== "archived" || !i.archived_key || i.archived_sha256 !== d.document_sha256)
      throw new DocumentIssueError(
        "not_deliverable",
        "the delivered document is no longer the archived copy",
      );
    await this.o.storage.assertImmutable(i.archived_key);
    const ttl = this.templates.get(i.template_id)?.deliveryTtlSeconds ?? DELIVERY_MAX_TTL_SECONDS;
    const archivedKey = i.archived_key;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const expiresAt = new Date(this.now().getTime() + ttl * 1000);
        const r = await tx.query<PresignRow>(
          `insert into workflow.document_delivery_presign
             (id, tenant_id, delivery_id, ttl_seconds, expires_at, presigned_by)
           values ($1, $2, $3, $4, $5, $6) returning *`,
          [newId("dlp"), ctx.tenantId, d.id, ttl, expiresAt, ctx.principal.id],
        );
        await this.o.audit.record(tx, {
          action: "workflow.document_delivery.presign",
          resourceType: "document_delivery",
          resourceId: d.id,
          after: {
            issue_id: d.issue_id,
            document_sha256: d.document_sha256,
            ttl_seconds: ttl,
            expires_at: expiresAt.toISOString(),
            access: named ? "recipient" : "product",
          },
          businessIds: [d.id, d.issue_id],
        });
        // The URL is made last, inside the transaction: a failed record leaves no URL behind.
        const url = await this.o.storage.presign(archivedKey, "get", ttl);
        return {
          deliveryId: d.id,
          issueId: d.issue_id,
          url,
          expiresAt: r.rows[0]!.expires_at,
          sha256: d.document_sha256,
        };
      },
      { action: "workflow.document_delivery.presign" },
    );
  }

  /** The deliveries of an issue, oldest first, each with its presigns' expiries (never a URL). */
  async deliveries(ctx: KernelContext, issueId: string): Promise<DocumentDelivery[]> {
    const rows = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<DeliveryRow>(
        `select * from workflow.document_delivery where issue_id = $1 order by created_at, id`,
        [issueId],
      );
      return r.rows;
    });
    const out: DocumentDelivery[] = [];
    for (const r of rows) out.push(await this.toDelivery(ctx, r));
    return out;
  }

  async get(ctx: KernelContext, id: string): Promise<DocumentIssue> {
    return toIssue(await this.loadRow(ctx, id));
  }

  // ------------------------------------------------------------------ helpers

  private async toDelivery(ctx: KernelContext, r: DeliveryRow): Promise<DocumentDelivery> {
    const presigns = await this.o.kernel.read(ctx, async (tx) => {
      const p = await tx.query<PresignRow>(
        `select * from workflow.document_delivery_presign where delivery_id = $1
          order by created_at, id`,
        [r.id],
      );
      return p.rows;
    });
    return {
      id: r.id,
      issueId: r.issue_id,
      classId: r.class_id,
      recipients: [...r.recipient_refs],
      documentSha256: r.document_sha256,
      state: r.state,
      notifyMessageId: r.notify_message_id,
      channels: r.channels ? ([...r.channels] as NotifyChannel[]) : null,
      createdBy: r.created_by,
      createdAt: r.created_at,
      sentAt: r.sent_at,
      presigns: presigns.map((p) => ({
        expiresAt: p.expires_at,
        ttlSeconds: p.ttl_seconds,
        presignedBy: p.presigned_by,
        createdAt: p.created_at,
      })),
    };
  }

  /** A delivery's ledger entry: references and hashes, never an address or a URL. */
  private async deliveryLedger(
    tx: Tx,
    step: string,
    r: DeliveryRow,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await this.o.audit.record(tx, {
      action: `workflow.document_delivery.${step}`,
      resourceType: "document_delivery",
      resourceId: r.id,
      after: {
        state: r.state,
        issue_id: r.issue_id,
        class_id: r.class_id,
        recipient_count: r.recipient_refs.length,
        document_sha256: r.document_sha256,
        ...(r.notify_message_id ? { notify_message_id: r.notify_message_id } : {}),
        ...(r.channels ? { channels: r.channels } : {}),
        ...extra,
      },
      businessIds: [r.id, r.issue_id],
    });
  }

  private async loadRow(ctx: KernelContext, id: string): Promise<Row> {
    const row = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<Row>("select * from workflow.document_issue where id = $1", [id]);
      return r.rows[0];
    });
    if (!row) throw new NotFoundError("document issue");
    return row;
  }

  private async lock(tx: Tx, id: string): Promise<Row> {
    const r = await tx.query<Row>(
      "select * from workflow.document_issue where id = $1 for update",
      [id],
    );
    if (!r.rows[0]) throw new NotFoundError("document issue");
    return r.rows[0];
  }

  /** One state move, guarded by the states it may come from. */
  private async update(
    tx: Tx,
    id: string,
    set: string,
    params: unknown[],
    from: readonly DocumentIssueState[],
  ): Promise<Row> {
    const r = await tx.query<Row>(
      `update workflow.document_issue set ${set}, updated_at = now()
        where id = $1 and state = any($${params.length + 2}::text[]) returning *`,
      [id, ...params, [...from]],
    );
    if (!r.rows[0]) throw new ConflictError("document issue changed meanwhile");
    return r.rows[0];
  }

  /** Record the archive keys once (a fresh ULID each, under the archive module). */
  private async archiveKeys(ctx: KernelContext, id: string): Promise<Row> {
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const cur = await this.lock(tx, id);
        if (cur.archived_key) return this.stale(tx, "archive_keyed", cur);
        const module = this.o.archiveModule ?? "document_archive";
        const ext = EXTENSIONS[cur.format];
        const keyOf = (e: string) => `tenant/${ctx.tenantId}/${module}/${ulid()}.${e}`;
        const archived = keyOf(cur.signing === "required" ? "pdf" : ext);
        const renderedCopy = cur.signing === "required" ? keyOf(ext) : null;
        const r = await tx.query<Row>(
          `update workflow.document_issue
              set archived_key = $2, rendered_archived_key = $3, updated_at = now()
            where id = $1 and archived_key is null returning *`,
          [id, archived, renderedCopy],
        );
        await this.ledger(tx, "archive_keyed", r.rows[0]!);
        return r.rows[0]!;
      },
      { action: "workflow.document_issue.archive" },
    );
  }

  private async fail(ctx: KernelContext, id: string, reason: string): Promise<void> {
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const cur = await this.lock(tx, id);
        if (cur.state === "archived" || cur.state === "failed") {
          await this.stale(tx, "failed", cur);
          return;
        }
        const row = await this.update(
          tx,
          id,
          "state = 'failed', failure_reason = $2",
          [reason],
          [cur.state],
        );
        await this.ledger(tx, "failed", row);
      },
      { action: "workflow.document_issue.failed" },
    );
  }

  /** A step another call completed first: recorded as stale (every mutation is ledgered). */
  private async stale(tx: Tx, step: string, row: Row): Promise<Row> {
    await this.o.audit.record(tx, {
      action: `workflow.document_issue.${step}`,
      resourceType: "document_issue",
      resourceId: row.id,
      after: { stale: true, state: row.state },
      businessIds: [row.id],
    });
    return row;
  }

  private async ledger(tx: Tx, step: string, row: Row): Promise<void> {
    await this.o.audit.record(tx, {
      action: `workflow.document_issue.${step}`,
      resourceType: "document_issue",
      resourceId: row.id,
      after: ledgerView(row),
      businessIds: [row.id],
    });
  }
}
