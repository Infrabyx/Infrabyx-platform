// Tenant entitlements (Finbyx PR-FBX-43; OWNER-QUESTIONS #123; R1-D-107; tenancy/0020): the licence
// of a SKU for a tenant, with its dates, until the Operations Hub issues entitlements (OH8, Phase
// 16e). A change is a request and an approval by two different people, both ledgered:
//   * requested (`request`) by a PLT_SUPER_ADMIN or PLT_FINANCE (a commercial change);
//   * approved (`decide`) by a different PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER, never the
//     requester; never a tenant user, a support role or anyone impersonating;
//   * and by the product's own people where the product names them (`productPeople`, PR-UDF-177): roles
//     in the product's own organisation, two different people, each with a fresh sign-in;
//   * R3 for a tenant of a non-production deployment, R4 (a 60-minute delay) in production (as the
//     sandbox flag, #118); then applied once (`apply`), which writes the new version.
// The tenant is told of every grant, revocation and lapse (`tenancy.entitlement_notice`, and the
// `onNotice` hook in the same transaction) and sees them (`forTenant`). A lapsed or revoked licence
// refuses writes (`assertWritableIn`) and keeps every record readable until the product's detach
// workflow.
import { IpbError } from "@infrabyx/contracts/errors";
import type { AppEnv } from "@infrabyx/contracts/env";
import { isTenantId, PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import {
  EntitlementChangeInput,
  type EntitlementNoticeKind,
  type EntitlementStatus,
  type EntitlementVersion,
  entitlementInForceOn,
  LicenceSku,
} from "@infrabyx/contracts/module-lifecycle";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import type { ApprovalRecord, ApprovalsEngine } from "./approvals/engine.js";
import { inApprovedRun } from "./approved-run.js";
import { NotFoundError } from "./errors.js";
import { assertFreshSignIn, proofRefused } from "./fresh-proof.js";
import { sandboxChangeRisk } from "./sandbox.js";

export const ENTITLEMENT_CHANGE_ACTION = "tenancy.entitlement.change";
export const ENTITLEMENT_REQUEST_ACTION = "tenancy.entitlement.request";
export const ENTITLEMENT_LAPSE_ACTION = "tenancy.entitlement.lapse";
/** Who raises a licence change (#123). */
export const ENTITLEMENT_REQUESTER_ROLES: readonly string[] = ["PLT_SUPER_ADMIN", "PLT_FINANCE"];
/** Who approves it: a different person from the requester (#123). */
export const ENTITLEMENT_APPROVER_ROLES: readonly string[] = [
  "PLT_SUPER_ADMIN",
  "PLT_SECURITY_OFFICER",
];

/**
 * People of the product that may change licences beside the platform's own (PR-UDF-177). Nobody until a
 * product names them.
 */
export interface EntitlementPeople {
  /**
   * The product's own organisation, where these people are signed in. Never a customer's: whoever holds
   * the role there could license themselves.
   */
  tenantId: string;
  /** Roles in that organisation that may ask. */
  asks: readonly string[];
  /** Roles there that may approve what somebody else has asked for. */
  approves: readonly string[];
}

/** A change that waits: for its approval, or to be written (`apply`). */
export interface EntitlementRequest {
  requestId: string;
  state: "pending" | "approved";
  change: EntitlementChangeInput;
  requestedBy: string;
  requestedAt: string;
}

export interface EntitlementNotice {
  id: string;
  entitlementId: string;
  sku: string;
  kind: EntitlementNoticeKind;
  version: number;
  validFrom: string;
  validUntil: string | null;
  noticedAt: string;
}

/** A write refused because the tenant's licence is not active (403; reads are never refused). */
export class EntitlementRefusal extends Error {
  readonly status = 403;
  readonly code = "not_entitled" as const;
  constructor(
    readonly sku: string,
    readonly entitlementStatus: EntitlementStatus,
  ) {
    super(
      `the tenant's ${sku} licence is ${entitlementStatus}: records stay readable, writes are refused`,
    );
    this.name = "EntitlementRefusal";
  }
}

export interface TenantEntitlementsOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** The approvals engine every change goes through; without it nothing can change. */
  approvals?: ApprovalsEngine;
  /** This deployment's APP_ENV: R4 in production (`prod`, `dr`, `pre-prod`) or when not given, else R3. */
  appEnv?: AppEnv;
  /** Tell the tenant (NOTIFY, an outbox event): runs in the transaction that records the notice. */
  onNotice?: (tx: Tx, notice: EntitlementNotice) => Promise<void>;
  /** The product's own people who may change licences too. Default: nobody. */
  productPeople?: EntitlementPeople;
}

/** What marks an approver of the product for the engine. No sign-in can carry it: it is no role's name. */
const PRODUCT_APPROVER = "product:licence_approver";
const PEOPLE_ROLE = /^(?!(?:PLT|OPS|SVC|AGT|EXT)_)[A-Z]{2,5}_[A-Z][A-Z0-9_]*$/;

const VERSION_COLUMNS = `id, sku, version, kind, valid_from::text as valid_from,
  valid_until::text as valid_until, reason, requested_by, approved_by, approval_id,
  recorded_at::text as recorded_at, from_its_day`;
const NOTICE_COLUMNS = `id, entitlement_id, sku, kind, version, valid_from::text as valid_from,
  valid_until::text as valid_until, noticed_at::text as noticed_at`;

const toVersion = (x: Record<string, unknown>): EntitlementVersion => ({
  id: String(x.id),
  sku: String(x.sku),
  version: Number(x.version),
  kind: x.kind as "GRANT" | "REVOKE",
  validFrom: String(x.valid_from),
  validUntil: (x.valid_until as string | null) ?? null,
  reason: String(x.reason),
  requestedBy: String(x.requested_by),
  approvedBy: String(x.approved_by),
  approvalId: String(x.approval_id),
  recordedAt: String(x.recorded_at),
  ...(x.from_its_day === true ? { fromItsDay: true } : {}),
});
const toNotice = (x: Record<string, unknown>): EntitlementNotice => ({
  id: String(x.id),
  entitlementId: String(x.entitlement_id),
  sku: String(x.sku),
  kind: x.kind as EntitlementNoticeKind,
  version: Number(x.version),
  validFrom: String(x.valid_from),
  validUntil: (x.valid_until as string | null) ?? null,
  noticedAt: String(x.noticed_at),
});

const refuse = (detail: string) => new IpbError("IPB-SEC-005", { detail });

export class TenantEntitlements {
  constructor(private readonly o: TenantEntitlementsOptions) {
    const p = o.productPeople;
    if (
      p &&
      (!isTenantId(p.tenantId) ||
        p.tenantId === PLATFORM_TENANT_ID ||
        !p.asks.length ||
        !p.approves.length ||
        ![...p.asks, ...p.approves].every((r) => PEOPLE_ROLE.test(r)))
    )
      throw new RangeError(
        "productPeople names the product's own organisation, and roles there that ask and that approve",
      );
    o.approvals?.register(ENTITLEMENT_CHANGE_ACTION, {
      checkerRoles: ENTITLEMENT_APPROVER_ROLES,
      // Only in platform scope, which the product's people have for a step of this class alone.
      platformCheckerRoles: [...ENTITLEMENT_APPROVER_ROLES, ...(p ? [PRODUCT_APPROVER] : [])],
      autoExecute: false,
    });
  }

  /**
   * Raise a grant or a revocation of a SKU for a tenant (PLT_SUPER_ADMIN or PLT_FINANCE, or the
   * product's people who may ask, with the `claims` of a sign-in of the last five minutes).
   */
  async request(
    caller: KernelContext,
    tenantId: string,
    input: unknown,
    claims?: VerifiedClaims,
  ): Promise<{ requestId: string }> {
    return this.as(caller, tenantId, "asks", "raised", claims, (ctx) =>
      this.requestAs(ctx, tenantId, input),
    );
  }

  private async requestAs(
    ctx: KernelContext,
    tenantId: string,
    input: unknown,
  ): Promise<{ requestId: string }> {
    const change = EntitlementChangeInput.parse(input);
    const approvals = this.engine();
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const t = await tx.query("select 1 from tenancy.tenant where id = $1", [tenantId]);
        if (!t.rowCount) throw new NotFoundError("tenant");
        const last = await this.latestIn(tx, change.sku);
        const { id } = await approvals.request(tx, {
          action: ENTITLEMENT_CHANGE_ACTION,
          riskClass: sandboxChangeRisk(this.o.appEnv),
          payload: {
            tenant_id: tenantId,
            change,
            requested_by: ctx.principal.id,
            ...(ctx.principal.subject ? { requested_subject: ctx.principal.subject } : {}),
          },
          summary: `${change.kind === "GRANT" ? "Grant" : "Revoke"} the ${change.sku} licence of ${tenantId} from ${change.validFrom}${change.validUntil ? ` to ${change.validUntil}` : ""}`,
          diff: {
            before: last
              ? {
                  version: last.version,
                  kind: last.kind,
                  valid_from: last.validFrom,
                  valid_until: last.validUntil,
                }
              : null,
            after: {
              kind: change.kind,
              valid_from: change.validFrom,
              valid_until: change.validUntil ?? null,
            },
          },
        });
        await this.o.audit.record(tx, {
          action: ENTITLEMENT_REQUEST_ACTION,
          resourceType: "entitlement_request",
          resourceId: id,
          after: { sku: change.sku, kind: change.kind, requested_by: ctx.principal.id },
        });
        return { requestId: id };
      },
      { action: ENTITLEMENT_REQUEST_ACTION, reason: change.reason },
    );
  }

  /**
   * Approve or reject: a PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER other than the requester, or one of the
   * product's people who may approve, with the `claims` of a sign-in of the last five minutes.
   */
  async decide(
    caller: KernelContext,
    tenantId: string,
    requestId: string,
    decision: "approve" | "reject",
    reason?: string,
    claims?: VerifiedClaims,
  ): Promise<ApprovalRecord> {
    return this.as(caller, tenantId, "approves", "approved", claims, async (ctx) => {
      if (await this.askedBySame(ctx, requestId))
        throw new IpbError("IPB-SEC-007", { meta: { request_id: requestId } });
      return this.engine().decide(ctx, requestId, decision, reason);
    });
  }

  /** The changes of a tenant's licences that wait, oldest first, for the page of those who decide. */
  async waiting(caller: KernelContext, tenantId: string): Promise<EntitlementRequest[]> {
    return this.as(caller, tenantId, "either", "read", "not_needed", (ctx) =>
      this.o.kernel.read(ctx, async (tx) =>
        (
          await tx.query<{
            id: string;
            state: "pending" | "approved";
            change: unknown;
            maker_id: string;
            created_at: Date;
          }>(
            `select id, state, payload->'change' as change, maker_id, created_at
               from tenancy.approval_request
              where tenant_id = $1 and action = $2 and state in ('pending', 'approved')
                and expired_at is null
                -- An approved change does not lapse: it can still be applied.
                and (state = 'approved' or coalesce(expires_at, now()) >= now())
              order by created_at, id limit 200`,
            [tenantId, ENTITLEMENT_CHANGE_ACTION],
          )
        ).rows.map((r) => ({
          requestId: r.id,
          state: r.state,
          change: EntitlementChangeInput.parse(r.change),
          requestedBy: r.maker_id,
          requestedAt: new Date(r.created_at).toISOString(),
        })),
      ),
    );
  }

  /**
   * Apply an approved change once (after the R4 delay in production): the new version, the
   * tenant's notice and the ledger entry in one `tenancy.entitlement.change` transaction.
   */
  async apply(
    caller: KernelContext,
    tenantId: string,
    requestId: string,
    claims?: VerifiedClaims,
  ): Promise<EntitlementVersion> {
    return this.as(caller, tenantId, "either", "applied", claims, (ctx) =>
      this.applyAs(ctx, tenantId, requestId),
    );
  }

  private async applyAs(
    ctx: KernelContext,
    tenantId: string,
    requestId: string,
  ): Promise<EntitlementVersion> {
    const approvals = this.engine();
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const { payload, record } = await approvals.consumeIn(
          tx,
          requestId,
          ENTITLEMENT_CHANGE_ACTION,
        );
        if (payload.tenant_id !== tenantId) throw refuse("the approval is for another tenant");
        const change = EntitlementChangeInput.parse(payload.change);
        const approver = await tx.query<{ checker_id: string }>(
          `select checker_id from tenancy.approval_decision
            where request_id = $1 and decision = 'approve' order by decided_at desc limit 1`,
          [requestId],
        );
        const approvedBy = approver.rows[0]?.checker_id;
        if (!approvedBy || approvedBy === record.makerId)
          throw new IpbError("IPB-SEC-007", { meta: { request_id: requestId } });
        const last = await this.latestIn(tx, change.sku);
        const id = newId("lic");
        await tx.query(
          `insert into tenancy.entitlement (id, tenant_id, sku, version, kind, valid_from, valid_until,
             reason, requested_by, approved_by, approval_id, from_its_day)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
          [
            id,
            tenantId,
            change.sku,
            (last?.version ?? 0) + 1,
            change.kind,
            change.validFrom,
            change.validUntil ?? null,
            change.reason,
            record.makerId,
            approvedBy,
            requestId,
            change.kind === "REVOKE",
          ],
        );
        const v = (await this.latestIn(tx, change.sku))!;
        await this.o.audit.record(tx, {
          action: ENTITLEMENT_CHANGE_ACTION,
          resourceType: "entitlement",
          resourceId: id,
          before: last ? { version: last.version, kind: last.kind } : undefined,
          after: {
            sku: v.sku,
            version: v.version,
            kind: v.kind,
            valid_from: v.validFrom,
            valid_until: v.validUntil,
            requested_by: v.requestedBy,
            approved_by: v.approvedBy,
            approval_request_id: requestId,
          },
        });
        await this.notice(tx, v, v.kind);
        return v;
      },
      { action: ENTITLEMENT_CHANGE_ACTION },
    );
  }

  /** Every version of a tenant's licences, newest first (a platform person, or the product's own). */
  async history(caller: KernelContext, tenantId: string): Promise<EntitlementVersion[]> {
    return this.as(caller, tenantId, "either", "read", "not_needed", (ctx) =>
      this.o.kernel.read(ctx, async (tx) =>
        (
          await tx.query(
            `select ${VERSION_COLUMNS} from tenancy.entitlement order by sku, version desc limit 500`,
          )
        ).rows.map(toVersion),
      ),
    );
  }

  /**
   * The tenant's own view, for its admin page: of each SKU the version that decides today with its
   * status, and the day of a withdrawal that is still to come (`revokedFrom`); and every notice.
   */
  async forTenant(ctx: KernelContext): Promise<{
    licences: Array<EntitlementVersion & { status: EntitlementStatus; revokedFrom?: string }>;
    notices: EntitlementNotice[];
  }> {
    return this.o.kernel.read(ctx, async (tx) => {
      const all = await tx.query<Record<string, unknown> & { today: string }>(
        `select ${VERSION_COLUMNS}, tenancy.entitlement_today()::text as today
           from tenancy.entitlement order by sku, version desc`,
      );
      const bySku = new Map<string, EntitlementVersion[]>();
      for (const row of all.rows) {
        const v = toVersion(row);
        bySku.set(v.sku, [...(bySku.get(v.sku) ?? []), v]);
      }
      const licences = [];
      for (const [sku, versions] of bySku) {
        const v = entitlementInForceOn(versions, all.rows[0]!.today) ?? versions[0]!;
        // Everything newer than the version in force is a withdrawal still to come: the first one ends it.
        const ends = versions
          .slice(0, versions.indexOf(v))
          .map((x) => x.validFrom)
          .sort()[0];
        licences.push({
          ...v,
          status: await this.statusIn(tx, sku),
          ...(ends && v.kind === "GRANT" ? { revokedFrom: ends } : {}),
        });
      }
      const notices = (
        await tx.query(
          `select ${NOTICE_COLUMNS} from tenancy.entitlement_notice order by noticed_at desc, id desc limit 500`,
        )
      ).rows.map(toNotice);
      return { licences, notices };
    });
  }

  /** The transaction's tenant's status of a SKU today (India time). */
  async statusIn(tx: Tx, sku: string): Promise<EntitlementStatus> {
    const r = await tx.query<{ s: EntitlementStatus }>(
      "select tenancy.entitlement_status($1) as s",
      [LicenceSku.parse(sku)],
    );
    return r.rows[0]!.s;
  }

  /** Refuse a write unless the licence is ACTIVE; reads never ask this. */
  async assertWritableIn(tx: Tx, sku: string): Promise<void> {
    const s = await this.statusIn(tx, sku);
    if (s !== "ACTIVE") throw new EntitlementRefusal(sku, s);
  }

  /** The transaction's tenant's latest version of a SKU, or null. */
  async latestIn(tx: Tx, sku: string): Promise<EntitlementVersion | null> {
    const r = await tx.query(
      `select ${VERSION_COLUMNS} from tenancy.entitlement where sku = $1 order by version desc limit 1`,
      [sku],
    );
    return r.rows[0] ? toVersion(r.rows[0]) : null;
  }

  /**
   * The lapse sweep (a platform context, e.g. the product's scheduled service principal): one LAPSE
   * notice per grant that has ended, each in its tenant's own ledgered transaction. Returns how many.
   */
  async recordLapses(caller: KernelContext): Promise<number> {
    if (caller.scope !== "platform" || caller.act)
      throw refuse("the lapse sweep runs in a platform context");
    const due = await this.o.kernel.read(
      caller,
      async (tx) =>
        (
          await tx.query<{ tenant_id: string; entitlement_id: string }>(
            "select tenant_id, entitlement_id from tenancy.entitlement_lapses_now()",
          )
        ).rows,
    );
    let n = 0;
    for (const d of due)
      n += await this.o.kernel
        .mutate(
          this.contextFor(caller, d.tenant_id),
          async (tx) => {
            const r = await tx.query(
              `select ${VERSION_COLUMNS} from tenancy.entitlement where id = $1`,
              [d.entitlement_id],
            );
            if (!r.rows[0]) return 0;
            const v = toVersion(r.rows[0]);
            const added = await this.notice(tx, v, "LAPSE");
            if (added)
              await this.o.audit.record(tx, {
                action: ENTITLEMENT_LAPSE_ACTION,
                resourceType: "entitlement",
                resourceId: v.id,
                after: { sku: v.sku, version: v.version, valid_until: v.validUntil },
              });
            return added ? 1 : 0;
          },
          { action: ENTITLEMENT_LAPSE_ACTION },
        )
        .catch((e: unknown) => {
          // An erasure closed the workspace: it is told nothing, unless it opens again.
          if ((e as { meta?: { reason?: unknown } }).meta?.reason === "workspace_closed") return 0;
          throw e;
        });
    return n;
  }

  private async notice(
    tx: Tx,
    v: EntitlementVersion,
    kind: EntitlementNoticeKind,
  ): Promise<boolean> {
    const r = await tx.query(
      `insert into tenancy.entitlement_notice (id, tenant_id, entitlement_id, sku, kind, version, valid_from, valid_until)
       values ($1, $2, $3, $4, $5, $6, $7, $8)
       on conflict (entitlement_id, kind) do nothing
       returning ${NOTICE_COLUMNS}`,
      [newId("lcn"), tx.ctx.tenantId, v.id, v.sku, kind, v.version, v.validFrom, v.validUntil],
    );
    if (!r.rows[0]) return false;
    await this.o.onNotice?.(tx, toNotice(r.rows[0]));
    return true;
  }

  private engine(): ApprovalsEngine {
    if (!this.o.approvals)
      throw refuse("a licence changes only under two-person approval (no approvals engine)");
    return this.o.approvals;
  }

  /**
   * Run one step as the person who asks for it: in the tenant concerned, in platform scope. The
   * platform's people have that scope; the product's own get it here, for this step alone, and keep
   * their id and roles in the ledger.
   */
  private async as<T>(
    caller: KernelContext,
    tenantId: string,
    may: "asks" | "approves" | "either",
    what: string,
    claims: VerifiedClaims | undefined | "not_needed",
    fn: (ctx: KernelContext) => Promise<T>,
  ): Promise<T> {
    const people = this.o.productPeople;
    if (
      !people ||
      caller.scope === "platform" ||
      caller.tenantId !== people.tenantId ||
      caller.principal.type !== "user" ||
      caller.act ||
      caller.breakGlassGrantId ||
      caller.elevationGrantId ||
      caller.externalGrantId
    ) {
      this.assertPerson(
        caller,
        may === "asks"
          ? ENTITLEMENT_REQUESTER_ROLES
          : may === "approves"
            ? ENTITLEMENT_APPROVER_ROLES
            : [...new Set([...ENTITLEMENT_REQUESTER_ROLES, ...ENTITLEMENT_APPROVER_ROLES])],
        what,
      );
      return fn(this.contextFor(caller, tenantId));
    }
    const holds = (roles: readonly string[]) =>
      caller.principal.roles.some((r) => roles.includes(r));
    const asks = holds(people.asks);
    const approves = holds(people.approves);
    if (may === "asks" ? !asks : may === "approves" ? !approves : !asks && !approves)
      throw refuse(`a licence change is ${what} only by the people the product has named for it`);
    if (claims !== "not_needed") {
      if (!claims) throw proofRefused("sign in again to go on", "fresh_sign_in");
      assertFreshSignIn(caller, claims);
    }
    const ctx = this.contextFor(caller, tenantId);
    return inApprovedRun(
      {
        ...ctx,
        principal: {
          ...ctx.principal,
          roles: [...ctx.principal.roles, ...(approves ? [PRODUCT_APPROVER] : [])],
        },
      },
      fn,
    );
  }

  /** Whether this person asked for the change: by either id, or by both in the user table. */
  private async askedBySame(ctx: KernelContext, requestId: string): Promise<boolean> {
    const { id, subject } = ctx.principal;
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query(
        `with asked as (
           select array_remove(array[maker_id, payload->>'requested_subject'], null) as ids
             from tenancy.approval_request where id = $1)
         select 1 from asked a where a.ids && $2::text[]
         union all
         select 1 from asked a join tenancy."user" u on u.id = any(a.ids) or u.idp_subject = any(a.ids)
          where u.id = any($2::text[]) or u.idp_subject = any($2::text[])`,
        [requestId, [id, ...(subject ? [subject] : [])]],
      );
      return r.rows.length > 0;
    });
  }

  /** A person (never a service, an agent or an impersonation) of the platform holding one of `roles`. */
  private assertPerson(caller: KernelContext, roles: readonly string[], what: string): void {
    if (
      caller.scope !== "platform" ||
      caller.tenantId !== PLATFORM_TENANT_ID ||
      caller.principal.type !== "user" ||
      caller.act ||
      !caller.principal.roles.some((r) => roles.includes(r))
    )
      throw refuse(
        `a licence change is ${what} only by ${roles.join(" or ")}, in person, from the platform (#123)`,
      );
  }

  /** The tenant's own context, platform-scoped, so the request and ledger entries land there. */
  private contextFor(caller: KernelContext, tenantId: string): KernelContext {
    if (!isTenantId(tenantId))
      throw new RangeError("a tenant id is tnt_ followed by letters and digits");
    const ctx: KernelContext = { ...caller, tenantId, scope: "platform" };
    delete ctx.entityId;
    delete ctx.branchId;
    delete ctx.branchIds;
    delete ctx.allBranches;
    return ctx;
  }
}
