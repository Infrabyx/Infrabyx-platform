// Consent to a product's own purposes (Finbyx PR-FBX-26; IPB-04-78; DPDP Act 2023 s.5–6; R1-D-38).
// The public-site ledger (`PgConsentLedger`) keeps its closed list of site purposes. Here a product
// registers its purposes in code (KYC processing, a CKYC download, a DigiLocker pull, a V-CIP
// recording, a bureau pull), and each tenant keeps its own notice text per purpose and language
// under maker-checker: a maker drafts, a different person approves, and an approved text never
// changes. A grant names the exact notice version shown and its SHA-256 (computed by the database
// over the stored body); a withdrawal is a new row; `consentState` reads the latest. Every change is
// ledgered in the same transaction and, with an outbox, emits the internal `PurposeConsentChanged`.
// A purpose may instead be platform-tier (PR-LDC-14; R1-plan M41; R1-D-72): its notices are
// `tnt_platform` rows drafted by a PLT_DPO and approved by a different PLT_LEGAL_REVIEWER in the
// platform context; every tenant reads the approved ones and cites them when recording consent, and
// PostgreSQL refuses any tenant-scope write to them (`consent/0004`). Records and notice versions
// are purged under #95 by `ConsentPurge.sweepPurposes` (purge.ts).
import { IpbError } from "@infrabyx/contracts/errors";
import type {
  AuditSink,
  KernelContext,
  MutationKernel,
  OutboxWriter,
  Tx,
} from "@infrabyx/contracts/kernel";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import { AGENT_ROLE_REGEX, RoleSchema } from "@infrabyx/contracts/roles";
import { CONSENT_EVENTS, PurposeConsentChangedData } from "@infrabyx/contracts";
import { internalEvent } from "@infrabyx/config/events";
import { canonicalize, newId } from "@infrabyx/crypto";
import {
  evidenceColumns,
  LAWFUL_BASES,
  NOTICE_SET_GENERAL_KEYS,
  noticeList,
  noticeText,
  type ConsentActor,
  type LawfulBasis,
  type NoticeSet,
  type NoticeSetGeneral,
  type NoticeSetItem,
  type NoticeSetItemInput,
  type PurposeEvidence,
} from "./evidence.js";

/** `<product>.<area>[.<detail>…]`, e.g. `fbx.kyc.ckyc_download`. */
const PURPOSE = /^[a-z]{2,5}\.[a-z0-9_]+(\.[a-z0-9_]+){0,3}$/;
const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const SUBJECT = /^.{3,120}$/s;

export interface PurposeDefinition {
  code: string;
  /** What the person is asked to agree to, for staff screens (not the notice itself). */
  description: string;
  /**
   * Who keeps the notice (PR-LDC-14; R1-plan M41; R1-D-72). `tenant` (the default): each tenant
   * drafts and approves its own. `platform`: one platform notice per language, drafted by a
   * PLT_DPO and approved by a PLT_LEGAL_REVIEWER in the platform context, read-only in every tenant
   * and cited there when consent is recorded.
   */
  tier?: "tenant" | "platform";
  /**
   * The lawful basis (PR-EQ-008). A purpose on another basis than `consent` is explained in a
   * notice set, and a grant for it is refused.
   */
  basis?: LawfulBasis;
  /** What the person cannot do without it, as your own code (`account`, `kyc`); optional without. */
  requiredFor?: string;
  /** Data that needs extra care, such as health data; your screens decide what follows. */
  sealed?: boolean;
}

/** Two approvals for a notice set: by the data protection officer and by a legal reviewer. */
export interface NoticeSetLegalApproval {
  /** The tenant roles that approve as data protection officer. */
  dpoRoles: readonly string[];
  /** The tenant roles that approve as legal reviewer. */
  legalRoles: readonly string[];
}

export type PurposeConsentMethod = "SELF_SERVICE" | "ASSISTED" | "API" | "IMPORT";

/** Who may draft and who may approve a tenant's notice (approver ≠ maker). */
export const PURPOSE_NOTICE_MAKER_ROLES = ["ORG_OWNER", "ORG_ADMIN", "ORG_MAKER"] as const;
export const PURPOSE_NOTICE_CHECKER_ROLES = ["ORG_OWNER", "ORG_ADMIN", "ORG_CHECKER"] as const;
/** Who drafts and who approves a platform notice (IPB-04 §04.3.12 section 12; PR-LDC-14). */
export const PLATFORM_NOTICE_MAKER_ROLE = "PLT_DPO";
export const PLATFORM_NOTICE_CHECKER_ROLE = "PLT_LEGAL_REVIEWER";

export interface PurposeNotice {
  id: string;
  purpose: string;
  version: number;
  language: string;
  body: string;
  sha256: string;
  state: "draft" | "approved" | "retired";
  makerId: string;
  checkerId: string | null;
  approvedAt: string | null;
  /** `platform` for a platform notice (PR-LDC-14), `tenant` for a tenant's own. */
  tier: "tenant" | "platform";
}

export interface PurposeConsentState {
  receiptId: string;
  granted: boolean;
  noticeId: string | null;
  noticeVersion: number | null;
  language: string | null;
  noticeSha256: string | null;
  recordedAt: string;
  /** The notice set the grant was given on (PR-EQ-008); absent without one. */
  noticeSetId?: string;
  /** When the grant ends by itself; absent when it does not. `granted` is false from then on. */
  expiresAt?: string;
}

/** Everything one purpose record holds (`record`), for a receipt or an auditor's screen. */
export interface PurposeConsentRecord extends PurposeConsentState {
  subjectRef: string;
  purpose: string;
  action: "granted" | "withdrawn";
  method: PurposeConsentMethod;
  actorId: string;
  basis: LawfulBasis | null;
  noticeSetSha256: string | null;
  channel: string | null;
  surfaceId: string | null;
  copySha256: string | null;
  /** The words the screen showed. */
  copy: string | null;
  actor: ConsentActor | null;
  details: Record<string, unknown> | null;
  consentManagerRef: string | null;
}

interface RecordRow {
  id: string;
  action: "granted" | "withdrawn";
  notice_id: string | null;
  notice_version: number | null;
  language: string | null;
  notice_sha256: string | null;
  recorded_at: Date;
  notice_set_id: string | null;
  expires_at: Date | null;
  expired: boolean;
}
const STATE_COLUMNS = `id, action, notice_id, notice_version, language, notice_sha256, recorded_at,
  notice_set_id, expires_at, coalesce(expires_at <= now(), false) as expired`;

const toState = (x: RecordRow): PurposeConsentState => ({
  receiptId: x.id,
  granted: x.action === "granted" && !x.expired,
  noticeId: x.notice_id,
  noticeVersion: x.notice_version,
  language: x.language,
  noticeSha256: x.notice_sha256,
  recordedAt: x.recorded_at.toISOString(),
  ...(x.notice_set_id ? { noticeSetId: x.notice_set_id } : {}),
  ...(x.expires_at ? { expiresAt: x.expires_at.toISOString() } : {}),
});

interface SetRow {
  id: string;
  code: string;
  language: string;
  version: number;
  content: string;
  sha256: string;
  state: NoticeSet["state"];
  maker_id: string;
  legal_required: boolean;
  approved_by: string | null;
  legal_approved_by: string | null;
  published_at: Date | null;
}
const SET_COLUMNS =
  "id, code, language, version, content, sha256, state, maker_id, legal_required, approved_by, legal_approved_by, published_at";

const toSet = (r: SetRow): NoticeSet => ({
  id: r.id,
  code: r.code,
  language: r.language,
  version: r.version,
  ...(JSON.parse(r.content) as { items: NoticeSetItem[]; general: NoticeSetGeneral }),
  sha256: r.sha256,
  content: r.content,
  state: r.state,
  makerId: r.maker_id,
  legalRequired: r.legal_required,
  approvedBy: r.approved_by,
  legalApprovedBy: r.legal_approved_by,
  publishedAt: r.published_at?.toISOString() ?? null,
});

interface NoticeRow {
  id: string;
  tenant_id: string;
  purpose: string;
  version: number;
  language: string;
  body: string;
  sha256: string;
  state: PurposeNotice["state"];
  maker_id: string;
  checker_id: string | null;
  approved_at: Date | null;
}

const NOTICE_COLUMNS =
  "id, tenant_id, purpose, version, language, body, sha256, state, maker_id, checker_id, approved_at";

const toNotice = (r: NoticeRow): PurposeNotice => ({
  id: r.id,
  purpose: r.purpose,
  version: r.version,
  language: r.language,
  body: r.body,
  sha256: r.sha256,
  state: r.state,
  makerId: r.maker_id,
  checkerId: r.checker_id,
  approvedAt: r.approved_at ? r.approved_at.toISOString() : null,
  tier: r.tenant_id === PLATFORM_TENANT_ID ? "platform" : "tenant",
});

function assertPerson(ctx: KernelContext, roles: readonly string[], what: string): void {
  if (ctx.principal.type !== "user")
    throw new IpbError("IPB-SEC-004", { detail: `only a named person may ${what}` });
  if (ctx.scope === "platform")
    throw new IpbError("IPB-SEC-005", { detail: "purpose notices belong to the tenant" });
  if (!ctx.principal.roles.some((r) => roles.includes(r)))
    throw new IpbError("IPB-UX-011", { detail: `needs one of ${roles.join(", ")}` });
}

/** A platform notice is written only by a named PLT_* person in the platform context (PR-LDC-14). */
function assertPlatformPerson(ctx: KernelContext, role: string, what: string): void {
  if (ctx.principal.type !== "user")
    throw new IpbError("IPB-SEC-004", { detail: `only a named person may ${what}` });
  if (ctx.scope !== "platform" || ctx.tenantId !== PLATFORM_TENANT_ID)
    throw new IpbError("IPB-SEC-005", {
      detail: "platform notices are written in the platform context only",
    });
  if (!ctx.principal.roles.includes(role))
    throw new IpbError("IPB-UX-011", { detail: `needs ${role}` });
}

/** Platform scope means platform notices; anything else is the tenant's own. */
const platformScoped = (ctx: KernelContext): boolean => ctx.scope === "platform";

export class PurposeConsents {
  private readonly purposes: Map<string, PurposeDefinition>;
  private readonly makerRoles: readonly string[];

  constructor(
    private readonly o: {
      kernel: MutationKernel;
      audit: AuditSink;
      product: string;
      /** The product's purposes; codes start with the product code in lower case. */
      purposes: readonly PurposeDefinition[];
      outbox?: OutboxWriter;
      /**
       * Notice sets need a second, legal approval (PR-EQ-008). Without it one person approves, as
       * for a notice. With it, both approvers are different people and neither drafted the set, and
       * every grant must name a published set. It only tightens the rule: a set drafted while it was
       * on needs both approvals whatever is configured later.
       */
      legalApproval?: NoticeSetLegalApproval;
      /**
       * Roles of the tenant that may draft its notices and notice sets beside
       * `PURPOSE_NOTICE_MAKER_ROLES` (PR-OH-30), such as a data protection officer's. They only
       * draft: who approves does not change, and it is never the person who drafted.
       */
      noticeMakerRoles?: readonly string[];
    },
  ) {
    if (o.legalApproval && !(o.legalApproval.dpoRoles.length && o.legalApproval.legalRoles.length))
      throw new RangeError("legalApproval names the roles of both approvers");
    for (const r of o.noticeMakerRoles ?? [])
      if (!RoleSchema.safeParse(r).success || AGENT_ROLE_REGEX.test(r))
        throw new RangeError(`noticeMakerRoles: ${JSON.stringify(r)} is not a person's role`);
    this.makerRoles = [...PURPOSE_NOTICE_MAKER_ROLES, ...(o.noticeMakerRoles ?? [])];
    const prefix = `${o.product.toLowerCase()}.`;
    this.purposes = new Map();
    for (const p of o.purposes) {
      if (!PURPOSE.test(p.code) || !p.code.startsWith(prefix))
        throw new RangeError(`purpose ${p.code} must match ${PURPOSE} and start with ${prefix}`);
      if (p.basis !== undefined && !LAWFUL_BASES.includes(p.basis))
        throw new RangeError(`purpose ${p.code}: unknown basis ${String(p.basis)}`);
      if (this.purposes.has(p.code)) throw new RangeError(`purpose ${p.code} registered twice`);
      this.purposes.set(p.code, p);
    }
  }

  /** The registered purposes, in registration order. */
  list(): PurposeDefinition[] {
    return [...this.purposes.values()];
  }

  private purpose(code: string): PurposeDefinition {
    const p = this.purposes.get(code);
    if (!p) throw new RangeError(`unknown purpose ${code}`);
    return p;
  }

  /** The tenant whose notices a purpose uses in `ctx`: the platform's for a platform purpose. */
  private noticeTenant(ctx: KernelContext, purpose: string): string {
    return this.purpose(purpose).tier === "platform" ? PLATFORM_TENANT_ID : ctx.tenantId;
  }

  /**
   * A maker drafts the next version of a notice for a purpose and language: a tenant's maker for a
   * tenant purpose, a PLT_DPO in the platform context for a platform purpose (PR-LDC-14).
   */
  async draftNotice(
    ctx: KernelContext,
    d: { purpose: string; language: string; body: string },
  ): Promise<PurposeNotice> {
    const def = this.purpose(d.purpose);
    if (def.tier === "platform")
      assertPlatformPerson(ctx, PLATFORM_NOTICE_MAKER_ROLE, "draft a platform consent notice");
    else assertPerson(ctx, this.makerRoles, "draft a consent notice");
    if (!LANGUAGE.test(d.language)) throw new RangeError(`invalid language ${d.language}`);
    if (d.body.length < 1 || d.body.length > 20000)
      throw new RangeError("a notice is 1 to 20,000 characters");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const id = newId("cpn");
        const r = await tx.query<NoticeRow>(
          `insert into consent.purpose_notice (id, tenant_id, purpose, version, language, body, sha256, maker_id)
           select $1, $2, $3, coalesce(max(version), 0) + 1, $4, $5, repeat('0', 64), $6
             from consent.purpose_notice where tenant_id = $2 and purpose = $3 and language = $4
           returning ${NOTICE_COLUMNS}`,
          [id, ctx.tenantId, d.purpose, d.language, d.body, ctx.principal.id],
        );
        const n = toNotice(r.rows[0] as NoticeRow);
        await this.o.audit.record(tx, {
          action: "consent.purpose_notice.draft",
          resourceType: "purpose_notice",
          resourceId: id,
          after: { purpose: n.purpose, language: n.language, version: n.version, sha256: n.sha256 },
        });
        return n;
      },
      { action: "consent.purpose_notice.draft" },
    );
  }

  /**
   * A different person approves a draft; from then on it can be shown and consented to. A platform
   * notice is approved by a PLT_LEGAL_REVIEWER in the platform context (PR-LDC-14).
   */
  async approveNotice(ctx: KernelContext, noticeId: string): Promise<PurposeNotice> {
    if (platformScoped(ctx))
      assertPlatformPerson(ctx, PLATFORM_NOTICE_CHECKER_ROLE, "approve a platform consent notice");
    else assertPerson(ctx, PURPOSE_NOTICE_CHECKER_ROLES, "approve a consent notice");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        // Only the context's own notices: a tenant never approves a platform notice.
        const cur = await tx.query<NoticeRow>(
          `select ${NOTICE_COLUMNS} from consent.purpose_notice where id = $1 and tenant_id = $2 for update`,
          [noticeId, ctx.tenantId],
        );
        const n = cur.rows[0];
        if (!n || n.state !== "draft")
          throw new IpbError("IPB-WEB-002", { detail: "no draft notice with that id" });
        if (n.maker_id === ctx.principal.id)
          throw new IpbError("IPB-SEC-006", { detail: "the maker of a notice cannot approve it" });
        const r = await tx.query<NoticeRow>(
          `update consent.purpose_notice set state = 'approved', checker_id = $2, approved_at = now()
            where id = $1 returning ${NOTICE_COLUMNS}`,
          [noticeId, ctx.principal.id],
        );
        const out = toNotice(r.rows[0] as NoticeRow);
        await this.o.audit.record(tx, {
          action: "consent.purpose_notice.approve",
          resourceType: "purpose_notice",
          resourceId: noticeId,
          before: { state: "draft" },
          after: { state: "approved", version: out.version, sha256: out.sha256 },
        });
        return out;
      },
      { action: "consent.purpose_notice.approve" },
    );
  }

  /** Retire an approved version so it is no longer offered; past grants keep pointing at it. */
  async retireNotice(ctx: KernelContext, noticeId: string): Promise<void> {
    if (platformScoped(ctx))
      assertPlatformPerson(ctx, PLATFORM_NOTICE_CHECKER_ROLE, "retire a platform consent notice");
    else assertPerson(ctx, PURPOSE_NOTICE_CHECKER_ROLES, "retire a consent notice");
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query(
          `update consent.purpose_notice set state = 'retired', retired_at = now()
            where id = $1 and tenant_id = $2 and state = 'approved'`,
          [noticeId, ctx.tenantId],
        );
        if (r.rowCount !== 1)
          throw new IpbError("IPB-WEB-002", { detail: "no approved notice with that id" });
        await this.o.audit.record(tx, {
          action: "consent.purpose_notice.retire",
          resourceType: "purpose_notice",
          resourceId: noticeId,
          before: { state: "approved" },
          after: { state: "retired" },
        });
      },
      { action: "consent.purpose_notice.retire" },
    );
  }

  /**
   * The notice to show: the newest approved, unretired version for the purpose and language, the
   * platform's for a platform purpose (read-only in every tenant, PR-LDC-14).
   */
  async currentNotice(
    ctx: KernelContext,
    purpose: string,
    language: string,
  ): Promise<PurposeNotice | null> {
    const tenant = this.noticeTenant(ctx, purpose);
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<NoticeRow>(
        `select ${NOTICE_COLUMNS} from consent.purpose_notice
          where tenant_id = $1 and purpose = $2 and language = $3 and state = 'approved'
          order by version desc limit 1`,
        [tenant, purpose, language],
      );
      return r.rows[0] ? toNotice(r.rows[0]) : null;
    });
  }

  /**
   * A maker drafts the next version of an itemised notice over several purposes (PR-EQ-008). Each
   * item cites an approved notice and copies its text, so the set's one hash covers every word.
   */
  async draftNoticeSet(
    ctx: KernelContext,
    d: {
      /** Whom the notice is for, as your own code (`party`, `staff`). */
      code: string;
      language: string;
      items: readonly NoticeSetItemInput[];
      general: NoticeSetGeneral;
    },
  ): Promise<NoticeSet> {
    assertPerson(ctx, this.makerRoles, "draft a notice set");
    if (!/^[a-z][a-z0-9_]{0,39}$/.test(d.code)) throw new RangeError(`invalid code ${d.code}`);
    if (!LANGUAGE.test(d.language)) throw new RangeError(`invalid language ${d.language}`);
    if (d.items.length < 1 || d.items.length > 40)
      throw new RangeError("a notice set has 1 to 40 items");
    const general = Object.fromEntries(
      NOTICE_SET_GENERAL_KEYS.map((k) => [k, noticeText(d.general[k], `general.${k}`, 4000)]),
    );
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const items: NoticeSetItem[] = [];
        for (const i of d.items) {
          const n = await this.approvedNotice(tx, ctx.tenantId, i.noticeId);
          const def = this.purpose(n.purpose);
          if (n.language !== d.language)
            throw new RangeError(`notice ${n.id} is in ${n.language}, the set in ${d.language}`);
          if (items.some((x) => x.purpose === n.purpose))
            throw new RangeError(`${n.purpose} is in the set twice`);
          if (i.basis !== undefined && (i.basis as string) === "consent")
            throw new RangeError("an item's own basis is another than consent");
          const basis = i.basis ?? def.basis ?? "consent";
          if (!LAWFUL_BASES.includes(basis)) throw new RangeError(`unknown basis ${basis}`);
          items.push({
            purpose: n.purpose,
            noticeId: n.id,
            noticeVersion: n.version,
            noticeSha256: n.sha256,
            body: n.body,
            basis,
            requiredFor:
              i.requiredFor === undefined
                ? (def.requiredFor ?? null)
                : i.requiredFor === null
                  ? null
                  : noticeText(i.requiredFor, "requiredFor", 60),
            sealed: def.sealed ?? false,
            dataCategories: noticeList(i.dataCategories, "dataCategories"),
            retention: noticeText(i.retention, "retention", 2000),
            recipients: noticeList(i.recipients, "recipients"),
            transfer: i.transfer === null ? null : noticeText(i.transfer, "transfer", 2000),
          });
        }
        const r = await tx.query<SetRow>(
          `insert into consent.notice_set (id, tenant_id, code, language, version, content, sha256, maker_id, legal_required)
           select $1, $2, $3, $4, coalesce(max(version), 0) + 1, $5, repeat('0', 64), $6, $7
             from consent.notice_set where tenant_id = $2 and code = $3 and language = $4
           returning ${SET_COLUMNS}`,
          [
            newId("cst"),
            ctx.tenantId,
            d.code,
            d.language,
            canonicalize({ items, general }),
            ctx.principal.id,
            this.o.legalApproval !== undefined,
          ],
        );
        const s = toSet(r.rows[0]!);
        await this.o.audit.record(tx, {
          action: "consent.notice_set.draft",
          resourceType: "notice_set",
          resourceId: s.id,
          after: {
            code: s.code,
            language: s.language,
            version: s.version,
            sha256: s.sha256,
            legal_required: s.legalRequired,
          },
        });
        return s;
      },
      { action: "consent.notice_set.draft" },
    );
  }

  /** An approved notice this tenant may cite: its own, or the platform's for a platform purpose. */
  private async approvedNotice(tx: Tx, tenantId: string, id: string): Promise<NoticeRow> {
    const r = await tx.query<NoticeRow>(
      `select ${NOTICE_COLUMNS} from consent.purpose_notice
        where id = $1 and tenant_id = any($2::text[]) and state = 'approved'`,
      [id, [tenantId, PLATFORM_TENANT_ID]],
    );
    const n = r.rows[0];
    const def = n && this.purposes.get(n.purpose);
    if (!n || !def || (def.tier === "platform") !== (n.tenant_id === PLATFORM_TENANT_ID))
      throw new IpbError("IPB-WEB-002", { detail: `no approved notice ${id} to cite` });
    return n;
  }

  /**
   * Approves a draft set; the last approval it needs publishes it and retires the version before.
   * Without `legalApproval` one checker approves. With it, call it once `as: "dpo"` and once `as:
   * "legal"`, in either order.
   */
  async approveNoticeSet(
    ctx: KernelContext,
    setId: string,
    o: { as?: "dpo" | "legal" } = {},
  ): Promise<NoticeSet> {
    const action = "consent.notice_set.approve";
    const two = this.o.legalApproval;
    if (o.as !== undefined && !two)
      throw new RangeError("`as` needs the option legalApproval, which names the roles");
    assertPerson(
      ctx,
      !two ? PURPOSE_NOTICE_CHECKER_ROLES : o.as === "legal" ? two.legalRoles : two.dpoRoles,
      "approve a notice set",
    );
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        // One approval at a time per tenant, so that two versions are never published at once.
        await tx.query(
          "select pg_advisory_xact_lock(hashtextextended('consent.notice_set:' || $1, 0))",
          [ctx.tenantId],
        );
        const s = (
          await tx.query<SetRow>(
            `select ${SET_COLUMNS} from consent.notice_set where id = $1 and tenant_id = $2 for update`,
            [setId, ctx.tenantId],
          )
        ).rows[0];
        if (!s || s.state !== "draft")
          throw new IpbError("IPB-WEB-002", { detail: "no draft notice set with that id" });
        if (s.legal_required && !two)
          throw new RangeError(
            "this set was drafted for two approvals, and legalApproval is off: draft it again",
          );
        if (s.legal_required && o.as === undefined)
          throw new RangeError("this set needs two approvals: say which one with `as`");
        // A draft from before the option was on would be published by one person.
        if (two && !s.legal_required)
          throw new RangeError("this set was drafted for one approval: draft it again");
        const me = ctx.principal.id;
        if (s.maker_id === me)
          throw new IpbError("IPB-SEC-006", {
            detail: "the maker of a notice set cannot approve it",
          });
        const legal = o.as === "legal";
        if ((legal ? s.approved_by : s.legal_approved_by) === me)
          throw new IpbError("IPB-SEC-006", {
            detail: "the data protection officer and the legal reviewer are two different people",
          });
        if ((legal ? s.legal_approved_by : s.approved_by) !== null)
          throw new IpbError("IPB-WEB-002", { detail: "this approval is recorded already" });
        const publish = legal
          ? s.approved_by !== null
          : !s.legal_required || s.legal_approved_by !== null;
        if (publish) {
          const newer = await tx.query(
            `select 1 from consent.notice_set where tenant_id = $1 and code = $2 and language = $3
                and version > $4 and published_at is not null limit 1`,
            [ctx.tenantId, s.code, s.language, s.version],
          );
          if (newer.rowCount)
            throw new IpbError("IPB-WEB-002", {
              detail: "a newer version of this notice set has been published",
            });
          // Every notice it cites still stands, and one version is offered at a time.
          for (const i of toSet(s).items) await this.approvedNotice(tx, ctx.tenantId, i.noticeId);
          await this.retireSets(tx, "code = $1 and language = $2 and state = 'published'", [
            s.code,
            s.language,
          ]);
        }
        const col = legal ? "legal_approved" : "approved";
        const out = toSet(
          (
            await tx.query<SetRow>(
              `update consent.notice_set set ${col}_by = $2, ${col}_at = now()
                 ${publish ? ", state = 'published', published_at = now()" : ""}
                where id = $1 returning ${SET_COLUMNS}`,
              [setId, me],
            )
          ).rows[0]!,
        );
        await this.o.audit.record(tx, {
          action,
          resourceType: "notice_set",
          resourceId: setId,
          before: { state: "draft" },
          after: {
            state: out.state,
            as: o.as ?? "checker",
            version: out.version,
            sha256: out.sha256,
          },
        });
        return out;
      },
      { action },
    );
  }

  private async retireSets(tx: Tx, where: string, params: unknown[]): Promise<number> {
    const r = await tx.query<{ id: string; was: string }>(
      `update consent.notice_set s set state = 'retired', retired_at = now()
         from (select id, state as was from consent.notice_set
                where tenant_id = current_setting('app.tenant_id', true) and ${where} for update) o
        where s.id = o.id returning s.id, o.was`,
      params,
    );
    for (const x of r.rows)
      await this.o.audit.record(tx, {
        action: "consent.notice_set.retire",
        resourceType: "notice_set",
        resourceId: x.id,
        before: { state: x.was },
        after: { state: "retired" },
      });
    return r.rows.length;
  }

  /** Retire a set, or drop a draft; consents already given keep citing it. */
  async retireNoticeSet(ctx: KernelContext, setId: string): Promise<void> {
    assertPerson(
      ctx,
      this.o.legalApproval?.dpoRoles ?? PURPOSE_NOTICE_CHECKER_ROLES,
      "retire a notice set",
    );
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        if (!(await this.retireSets(tx, "id = $1 and state <> 'retired'", [setId])))
          throw new IpbError("IPB-WEB-002", { detail: "no notice set in use with that id" });
      },
      { action: "consent.notice_set.retire" },
    );
  }

  /** The published set to show for a code and language, or null. */
  currentNoticeSet(ctx: KernelContext, code: string, language: string): Promise<NoticeSet | null> {
    return this.readSet(ctx, "code = $2 and language = $3 and state = 'published'", [
      code,
      language,
    ]);
  }

  /** One set by id in any state, such as the one a consent cites, or null. */
  noticeSet(ctx: KernelContext, setId: string): Promise<NoticeSet | null> {
    return this.readSet(ctx, "id = $2", [setId]);
  }

  private readSet(ctx: KernelContext, where: string, params: string[]): Promise<NoticeSet | null> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<SetRow>(
        `select ${SET_COLUMNS} from consent.notice_set where tenant_id = $1 and ${where}`,
        [ctx.tenantId, ...params],
      );
      return r.rows[0] ? toSet(r.rows[0]) : null;
    });
  }

  /** The published set a grant names; it must offer this purpose, on this notice, for consent. */
  private async offeredSet(
    tx: Tx,
    d: { noticeSetId?: string; purpose: string; noticeId?: string },
  ): Promise<SetRow | undefined> {
    if (d.noticeSetId === undefined) {
      if (this.o.legalApproval)
        throw new RangeError("with legalApproval, a grant names the notice set that was shown");
      return undefined;
    }
    const s = (
      await tx.query<SetRow>(
        `select ${SET_COLUMNS} from consent.notice_set
          where id = $1 and tenant_id = $2 and state = 'published'`,
        [d.noticeSetId, tx.ctx.tenantId],
      )
    ).rows[0];
    const item = s && toSet(s).items.find((x) => x.purpose === d.purpose);
    if (!item || item.noticeId !== d.noticeId)
      throw new IpbError("IPB-WEB-002", {
        detail: `no published notice set ${d.noticeSetId} offers ${d.purpose} on that notice`,
      });
    if (item.basis !== "consent")
      throw new RangeError(`${d.purpose} rests on ${item.basis} in this set: no consent is asked`);
    if (this.o.legalApproval && !s.legal_required)
      throw new IpbError("IPB-WEB-002", {
        detail: "that notice set was published without the legal approval; publish a new version",
      });
    return s;
  }

  private async write(
    ctx: KernelContext,
    d: {
      subjectRef: string;
      purpose: string;
      action: "granted" | "withdrawn";
      noticeId?: string;
      method: PurposeConsentMethod;
      noticeSetId?: string;
      evidence?: PurposeEvidence;
    },
  ): Promise<PurposeConsentState> {
    if (ctx.principal.type === "agent")
      throw new IpbError("IPB-SEC-004", { detail: "an agent cannot record consent" });
    if (ctx.principal.type === "external" || ctx.principal.type === "breakglass")
      throw new IpbError("IPB-SEC-004", { detail: "this principal cannot record consent" });
    const noticeTenant = this.noticeTenant(ctx, d.purpose);
    if (!SUBJECT.test(d.subjectRef)) throw new RangeError("subjectRef is 3 to 120 characters");
    const basis = this.purpose(d.purpose).basis;
    const granted = d.action === "granted";
    if (granted && basis !== undefined && basis !== "consent")
      throw new RangeError(`${d.purpose} rests on ${basis}: no consent is asked`);
    const e = evidenceColumns(d.evidence ?? {}, {
      subjectRef: d.subjectRef,
      granted,
      method: d.method,
      now: new Date(),
    });
    const action = `consent.purpose.${d.action === "granted" ? "grant" : "withdraw"}`;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        let notice: NoticeRow | undefined;
        if (d.action === "granted") {
          // The tenant's own notice, or the platform's for a platform purpose (PR-LDC-14).
          const r = await tx.query<NoticeRow>(
            `select ${NOTICE_COLUMNS} from consent.purpose_notice
              where id = $1 and tenant_id = $2 and purpose = $3 and state = 'approved'`,
            [d.noticeId ?? "", noticeTenant, d.purpose],
          );
          notice = r.rows[0];
          if (!notice)
            throw new IpbError("IPB-WEB-002", {
              detail: `no approved notice ${d.noticeId ?? "(none)"} for ${d.purpose}`,
            });
        }
        const set = granted ? await this.offeredSet(tx, d) : undefined;
        if (e.copy !== null)
          await tx.query(
            `insert into consent.surface_copy (tenant_id, sha256, body)
             values ($1, encode(sha256(convert_to($2, 'UTF8')), 'hex'), $2) on conflict do nothing`,
            [ctx.tenantId, e.copy],
          );
        const id = newId("cpr");
        const r = await tx.query<RecordRow & { copy_sha256: string | null }>(
          `insert into consent.purpose_record
             (id, tenant_id, subject_ref, purpose, action, notice_id, notice_version, language, notice_sha256, method, actor_id,
              basis, notice_set_id, notice_set_sha256, channel, surface_id, copy_sha256, actor_type, guardian_ref,
              guardian_link_id, guardian_verified_by, guardian_verified_ref, guardian_verified_at, evidence,
              consent_manager_ref, expires_at)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16,
              encode(sha256(convert_to($17::text, 'UTF8')), 'hex'), $18, $19, $20, $21, $22, $23, $24::jsonb, $25, $26)
           returning ${STATE_COLUMNS}, copy_sha256`,
          [
            id,
            ctx.tenantId,
            d.subjectRef,
            d.purpose,
            d.action,
            notice?.id ?? null,
            notice?.version ?? null,
            notice?.language ?? null,
            notice?.sha256 ?? null,
            d.method,
            ctx.principal.id,
            basis ?? (set ? "consent" : null),
            set?.id ?? null,
            set?.sha256 ?? null,
            e.channel,
            e.surfaceId,
            e.copy,
            e.actorType,
            e.guardianRef,
            e.guardianLinkId,
            e.verifiedBy,
            e.verifiedRef,
            e.verifiedAt,
            e.details,
            e.consentManagerRef,
            e.expiresAt,
          ],
        );
        const row = r.rows[0]!;
        await this.o.audit.record(tx, {
          action,
          resourceType: "purpose_consent",
          resourceId: id,
          after: {
            purpose: d.purpose,
            action: d.action,
            notice: notice ? `${notice.id}@${notice.version}` : null,
            method: d.method,
            ...(set ? { notice_set: `${set.id}@${set.version}` } : {}),
            ...(e.channel ? { channel: e.channel } : {}),
            ...(e.surfaceId ? { surface: e.surfaceId, copy_sha256: row.copy_sha256 } : {}),
            ...(e.actorType ? { actor_type: e.actorType } : {}),
            ...(e.verifiedBy ? { guardian_verified_by: e.verifiedBy } : {}),
            ...(e.expiresAt ? { expires_at: e.expiresAt } : {}),
          },
        });
        if (this.o.outbox) {
          await this.o.outbox.publish(tx, "consent", {
            envelope: internalEvent({
              product: this.o.product,
              event: CONSENT_EVENTS.PurposeConsentChanged,
              tenantId: tx.ctx.tenantId,
              dataclass: "CONFIDENTIAL",
              data: PurposeConsentChangedData.parse({
                receipt_id: id,
                purpose: d.purpose,
                granted: d.action === "granted",
                notice_version: notice?.version ?? null,
              }),
            }),
          });
        }
        return toState(row);
      },
      { action },
    );
  }

  /** Record consent to a purpose against the exact approved notice shown. */
  grant(
    ctx: KernelContext,
    d: {
      subjectRef: string;
      purpose: string;
      noticeId: string;
      method: PurposeConsentMethod;
      /** The published notice set that was shown (PR-EQ-008); its item cites `noticeId`. */
      noticeSetId?: string;
      evidence?: PurposeEvidence;
    },
  ): Promise<PurposeConsentState> {
    return this.write(ctx, { ...d, action: "granted" });
  }

  /** Record the withdrawal of consent to a purpose (as easy as giving it; DPDP s.6(4)). */
  withdraw(
    ctx: KernelContext,
    d: {
      subjectRef: string;
      purpose: string;
      method: PurposeConsentMethod;
      evidence?: PurposeEvidence;
    },
  ): Promise<PurposeConsentState> {
    return this.write(ctx, { ...d, action: "withdrawn" });
  }

  /** The latest record for a subject and purpose, or null when there is none. */
  async consentState(
    ctx: KernelContext,
    subjectRef: string,
    purpose: string,
  ): Promise<PurposeConsentState | null> {
    this.purpose(purpose);
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<RecordRow>(
        `select ${STATE_COLUMNS}
           from consent.purpose_record where tenant_id = $1 and subject_ref = $2 and purpose = $3
          order by recorded_at desc, id desc limit 1`,
        [ctx.tenantId, subjectRef, purpose],
      );
      return r.rows[0] ? toState(r.rows[0]) : null;
    });
  }

  /** One record with its evidence, by receipt id, or null (PR-EQ-008). CONFIDENTIAL. */
  async record(ctx: KernelContext, receiptId: string): Promise<PurposeConsentRecord | null> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<
        RecordRow & {
          subject_ref: string;
          purpose: string;
          method: PurposeConsentMethod;
          actor_id: string;
          basis: LawfulBasis | null;
          notice_set_sha256: string | null;
          channel: string | null;
          surface_id: string | null;
          copy_sha256: string | null;
          copy: string | null;
          actor_type: ConsentActor["type"] | null;
          guardian_ref: string | null;
          guardian_link_id: string | null;
          guardian_verified_by: string | null;
          guardian_verified_ref: string | null;
          guardian_verified_at: Date | null;
          evidence: Record<string, unknown> | null;
          consent_manager_ref: string | null;
        }
      >(
        `select ${STATE_COLUMNS}, subject_ref, purpose, method, actor_id, basis, notice_set_sha256, channel,
                surface_id, copy_sha256, actor_type, guardian_ref, guardian_link_id, guardian_verified_by,
                guardian_verified_ref, guardian_verified_at, evidence, consent_manager_ref,
                (select c.body from consent.surface_copy c
                  where c.tenant_id = r.tenant_id and c.sha256 = r.copy_sha256) as copy
           from consent.purpose_record r where tenant_id = $1 and id = $2`,
        [ctx.tenantId, receiptId],
      );
      const x = r.rows[0];
      if (!x) return null;
      return {
        ...toState(x),
        subjectRef: x.subject_ref,
        purpose: x.purpose,
        action: x.action,
        method: x.method,
        actorId: x.actor_id,
        basis: x.basis,
        noticeSetSha256: x.notice_set_sha256,
        channel: x.channel,
        surfaceId: x.surface_id,
        copySha256: x.copy_sha256,
        copy: x.copy,
        actor:
          x.actor_type === "guardian"
            ? {
                type: "guardian",
                ref: x.guardian_ref!,
                ...(x.guardian_link_id ? { linkId: x.guardian_link_id } : {}),
                ...(x.guardian_verified_by && x.guardian_verified_at
                  ? {
                      verification: {
                        method: x.guardian_verified_by,
                        at: x.guardian_verified_at,
                        ...(x.guardian_verified_ref ? { ref: x.guardian_verified_ref } : {}),
                      },
                    }
                  : {}),
              }
            : x.actor_type
              ? { type: x.actor_type }
              : null,
        details: x.evidence,
        consentManagerRef: x.consent_manager_ref,
      };
    });
  }
}
