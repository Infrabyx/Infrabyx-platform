// Break-glass (IPB-02-06, §02.4.2): a PLT_SUPER_ADMIN emergency grant approved by a second
// PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER, ≤ 4 h, with a reason, an alert event and a mandatory
// post-use review ticket. Its own table rather than an approval request: R4's 60-minute delay
// would defeat an emergency grant (PL1-D-13).
//
// Both people show a hardware passkey used in the last five minutes, as for staff elevation, and the
// data protection officer is told when it is approved, through `BreakGlassGranted` (owner answer #342;
// R1-D-578). `staffAccessReadiness` warns beforehand when nobody could use it.
//
// A grant may carry a scope that only narrows it (LawDocsComply PR-LDC-08 (c); R1-D-75; tenancy/0016):
// one tenant, optionally a list of modules (schemas), and read or read-write. The kernel enforces it
// on every transaction: another tenant, a write under `read`, or a statement naming a module outside
// the list is refused (IPB-SEC-005) and ledgered in the tenant touched. No scope keeps IPB-02-06's
// behaviour.
import { IpbError } from "@infrabyx/contracts/errors";
import type {
  AuditSink,
  KernelContext,
  MutationKernel,
  OutboxWriter,
  Tx,
} from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { internalEvent } from "@infrabyx/config/events";
import { newId, type SecretKey } from "@infrabyx/crypto";
import { PLATFORM_TENANT_ID } from "./context.js";
import { ConflictError, NotFoundError } from "./errors.js";
import { assertHardwarePasskey } from "./hardware-passkey.js";
import { scopeModules } from "./scope-guard.js";
import type { StaffKeys } from "./staff-keys.js";

export const BREAKGLASS_MAX_MINUTES = 240;
const REQUESTER_ROLE = "PLT_SUPER_ADMIN";
const APPROVER_ROLES = ["PLT_SUPER_ADMIN", "PLT_SECURITY_OFFICER"];

/** What a scoped break-glass grant may touch (R1-D-75). */
export interface BreakGlassScope {
  /** The one tenant. */
  tenantId: string;
  /** The modules (PostgreSQL schemas) it may touch, 1 to 50; omitted, every module. */
  modules?: readonly string[];
  /** Default `read`. */
  access?: "read" | "read_write";
}

export interface BreakGlassGrant {
  id: string;
  requesterId: string;
  approverId: string | null;
  state: "requested" | "active" | "revoked";
  durationMinutes: number;
  expiresAt: Date | null;
  reviewTicketRef: string | null;
  /** When it was ended early, if it was. */
  revokedAt: Date | null;
  /** The mandatory review (IPB-02-06), once `review` recorded it. */
  reviewedAt: Date | null;
  reviewedBy: string | null;
  /** Null: unscoped (IPB-02-06 as before). */
  scope: { tenantId: string; modules: string[] | null; access: "read" | "read_write" } | null;
}

export interface BreakGlassOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  product: string;
  /** Required: `BreakGlassGranted` is the notice to the data protection officer. */
  outbox: OutboxWriter;
  pseudonymKey?: SecretKey;
  /** Ceiling from the settings registry (trust.breakglass.max_minutes); never above 240. */
  maxMinutes?: number;
  /**
   * Reads the keys of whoever asks or approves at that moment, so that a key added a minute ago is
   * announced. An emergency does not wait for it: a failed read is left to the hourly job.
   */
  keys?: Pick<StaffKeys, "syncPerson">;
  now?: () => number;
}

interface Row {
  id: string;
  requester_id: string;
  approver_id: string | null;
  state: BreakGlassGrant["state"];
  duration_minutes: number;
  expires_at: Date | null;
  review_ticket_ref: string | null;
  revoked_at: Date | null;
  reviewed_at: Date | null;
  reviewed_by: string | null;
  scope_tenant_id: string | null;
  scope_modules: string[] | null;
  scope_access: "read" | "read_write" | null;
}
const toGrant = (r: Row): BreakGlassGrant => ({
  id: r.id,
  requesterId: r.requester_id,
  approverId: r.approver_id,
  state: r.state,
  durationMinutes: r.duration_minutes,
  expiresAt: r.expires_at,
  reviewTicketRef: r.review_ticket_ref,
  revokedAt: r.revoked_at,
  reviewedAt: r.reviewed_at,
  reviewedBy: r.reviewed_by,
  scope:
    r.scope_tenant_id && r.scope_access
      ? { tenantId: r.scope_tenant_id, modules: r.scope_modules, access: r.scope_access }
      : null,
});
const scopeData = (g: BreakGlassGrant) =>
  g.scope
    ? { tenant_id: g.scope.tenantId, modules: g.scope.modules, access: g.scope.access }
    : null;

function assertPlatform(ctx: KernelContext, roles: readonly string[]): void {
  if (
    ctx.scope !== "platform" ||
    ctx.tenantId !== PLATFORM_TENANT_ID ||
    ctx.principal.type !== "user"
  ) {
    throw new IpbError("IPB-SEC-005", {
      detail: "break-glass is managed in the platform tenant by named staff",
    });
  }
  if (!ctx.principal.roles.some((r) => roles.includes(r)))
    throw new IpbError("IPB-UX-011", { detail: `needs one of ${roles.join(", ")}` });
}

export class BreakGlass {
  constructor(private readonly o: BreakGlassOptions) {
    if (!o.outbox) throw new Error("break-glass needs an outbox: the DPO is told through it");
  }

  /**
   * `claims` are the caller's own, from the IDENTITY adapter's `verifyToken` after a sign-in with
   * `acr_values=aal3`. `scope` narrows the grant to one tenant, its modules and read or read-write
   * (R1-D-75).
   */
  async request(
    ctx: KernelContext,
    claims: VerifiedClaims,
    reason: string,
    durationMinutes: number,
    scope?: BreakGlassScope,
  ): Promise<BreakGlassGrant> {
    assertPlatform(ctx, [REQUESTER_ROLE]);
    assertHardwarePasskey(ctx, claims, (this.o.now ?? Date.now)());
    await this.readKeys(ctx);
    const max = Math.min(this.o.maxMinutes ?? BREAKGLASS_MAX_MINUTES, BREAKGLASS_MAX_MINUTES);
    if (!(durationMinutes >= 1 && durationMinutes <= max))
      throw new RangeError(`break-glass lasts 1–${max} minutes`);
    const modules = scope?.modules ? scopeModules(scope.modules) : null;
    const access = scope ? (scope.access ?? "read") : null;
    if (access !== null && access !== "read" && access !== "read_write")
      throw new RangeError("a break-glass scope is read or read_write");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        if (scope) {
          const t = await tx.query("select 1 from tenancy.tenant where id = $1", [scope.tenantId]);
          if (!t.rows[0]) throw new NotFoundError("tenant");
        }
        const id = newId("bgr");
        const r = await tx.query<Row>(
          `insert into tenancy.breakglass_grant
             (id, tenant_id, requester_id, reason, duration_minutes, scope_tenant_id, scope_modules, scope_access)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning *`,
          [
            id,
            PLATFORM_TENANT_ID,
            ctx.principal.id,
            reason,
            durationMinutes,
            scope?.tenantId ?? null,
            modules,
            access,
          ],
        );
        const g = toGrant(r.rows[0] as Row);
        await this.o.audit.record(tx, {
          action: "security.breakglass.request",
          resourceType: "breakglass_grant",
          resourceId: id,
          after: { duration_minutes: durationMinutes, scope: scopeData(g) },
        });
        return g;
      },
      { action: "security.breakglass.request" },
    );
  }

  /**
   * Second-person approval, with the approver's own passkey; self-approval is refused with
   * IPB-SEC-009 (@IPB-02-AT-10). The DPO is told in the same transaction.
   */
  async approve(ctx: KernelContext, claims: VerifiedClaims, id: string): Promise<BreakGlassGrant> {
    assertPlatform(ctx, APPROVER_ROLES);
    assertHardwarePasskey(ctx, claims, (this.o.now ?? Date.now)());
    await this.readKeys(ctx);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id);
        if (row.requester_id === ctx.principal.id)
          throw new IpbError("IPB-SEC-009", { meta: { grant_id: id } });
        if (row.state !== "requested") throw new ConflictError(`grant ${id} is ${row.state}`);
        const ticket = newId("rvw");
        const r = await tx.query<Row>(
          `update tenancy.breakglass_grant
            set state = 'active', approver_id = $2, approved_at = now(),
                expires_at = now() + make_interval(mins => duration_minutes), review_ticket_ref = $3
          where id = $1 returning *`,
          [id, ctx.principal.id, ticket],
        );
        const g = toGrant(r.rows[0] as Row);
        await this.o.audit.record(tx, {
          action: "security.breakglass.approve",
          resourceType: "breakglass_grant",
          resourceId: id,
          after: {
            expires_at: g.expiresAt?.toISOString(),
            review_ticket_ref: ticket,
            scope: scopeData(g),
          },
        });
        await this.emit(tx, "BreakGlassGranted", {
          grant_id: id,
          requester_id: g.requesterId,
          approver_id: ctx.principal.id,
          expires_at: g.expiresAt?.toISOString(),
          review_ticket_ref: ticket,
          scope: scopeData(g),
        });
        return g;
      },
      { action: "security.breakglass.approve" },
    );
  }

  async revoke(ctx: KernelContext, id: string): Promise<BreakGlassGrant> {
    assertPlatform(ctx, APPROVER_ROLES);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id);
        if (row.state === "revoked") throw new ConflictError(`grant ${id} is revoked`);
        const r = await tx.query<Row>(
          "update tenancy.breakglass_grant set state = 'revoked', revoked_at = now() where id = $1 returning *",
          [id],
        );
        await this.o.audit.record(tx, {
          action: "security.breakglass.revoke",
          resourceType: "breakglass_grant",
          resourceId: id,
          before: { state: row.state },
          after: { state: "revoked" },
        });
        await this.emit(tx, "BreakGlassRevoked", { grant_id: id });
        return toGrant(r.rows[0] as Row);
      },
      { action: "security.breakglass.revoke" },
    );
  }

  /**
   * Record that the mandatory review is done (IPB-02-06; OperationsHub PR-OH-23): once, after the
   * grant has expired or was revoked, by a PLT_SUPER_ADMIN or PLT_SECURITY_OFFICER who did not ask
   * for it. The tenants it touched see the time and the reviewer; the findings stay in the ticket.
   */
  async review(ctx: KernelContext, id: string): Promise<BreakGlassGrant> {
    assertPlatform(ctx, APPROVER_ROLES);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.load(tx, id);
        if (row.requester_id === ctx.principal.id)
          throw new IpbError("IPB-SEC-009", { meta: { grant_id: id } });
        if (!row.approver_id) throw new ConflictError(`grant ${id} was never approved`);
        if (row.reviewed_at) throw new ConflictError(`grant ${id} is already reviewed`);
        const r = await tx.query<Row>(
          `update tenancy.breakglass_grant set reviewed_at = now(), reviewed_by = $2
            where id = $1 and (state = 'revoked' or expires_at <= now()) returning *`,
          [id, ctx.principal.id],
        );
        if (!r.rows[0]) throw new ConflictError(`grant ${id} has not ended`);
        await this.o.audit.record(tx, {
          action: "security.breakglass.review",
          resourceType: "breakglass_grant",
          resourceId: id,
          after: { review_ticket_ref: row.review_ticket_ref },
        });
        return toGrant(r.rows[0]);
      },
      { action: "security.breakglass.review" },
    );
  }

  private async readKeys(ctx: KernelContext): Promise<void> {
    await this.o.keys?.syncPerson(ctx, ctx.principal.id).catch(() => undefined);
  }

  private async load(tx: Tx, id: string): Promise<Row> {
    const r = await tx.query<Row>(
      "select * from tenancy.breakglass_grant where id = $1 for update",
      [id],
    );
    if (!r.rows[0]) throw new NotFoundError("break-glass grant");
    return r.rows[0];
  }

  private async emit(
    tx: Tx,
    event: "BreakGlassGranted" | "BreakGlassRevoked",
    data: Record<string, unknown>,
  ): Promise<void> {
    const envelope = internalEvent({
      product: this.o.product,
      event,
      tenantId: tx.ctx.tenantId,
      data,
      actorId: tx.ctx.principal.id,
      ...(this.o.pseudonymKey ? { pseudonymKey: this.o.pseudonymKey } : {}),
    });
    await this.o.outbox.publish(tx, "tenancy", { envelope });
  }
}

/** A break-glass grant used in the context tenant, as the tenant sees it (tenancy/0009, R1-D-28). */
export interface BreakGlassUse {
  grantId: string;
  requesterId: string;
  approverId: string | null;
  reason: string;
  expiresAt: Date | null;
  reviewTicketRef: string | null;
  firstUsedAt: Date;
  lastUsedAt: Date;
  uses: number;
  notifiedAt: Date | null;
  /** When the grant was ended early, if it was (PR-OH-23; tenancy/0044). */
  revokedAt: Date | null;
  /** When its mandatory review was recorded, and by whom. */
  reviewedAt: Date | null;
  reviewedBy: string | null;
  /** The grant's scope in this tenant (R1-D-75); null when unscoped. */
  scope: { modules: string[] | null; access: "read" | "read_write" } | null;
}

interface UseRow {
  grant_id: string;
  requester_id: string;
  approver_id: string | null;
  reason: string;
  expires_at: Date | null;
  review_ticket_ref: string | null;
  first_used_at: Date;
  last_used_at: Date;
  uses: number;
  notified_at: Date | null;
  revoked_at: Date | null;
  reviewed_at: Date | null;
  reviewed_by: string | null;
  scope_modules: string[] | null;
  scope_access: "read" | "read_write" | null;
}
const toUse = (r: UseRow): BreakGlassUse => ({
  grantId: r.grant_id,
  requesterId: r.requester_id,
  approverId: r.approver_id,
  reason: r.reason,
  expiresAt: r.expires_at,
  reviewTicketRef: r.review_ticket_ref,
  firstUsedAt: r.first_used_at,
  lastUsedAt: r.last_used_at,
  uses: r.uses,
  notifiedAt: r.notified_at,
  revokedAt: r.revoked_at,
  reviewedAt: r.reviewed_at,
  reviewedBy: r.reviewed_by,
  scope: r.scope_access ? { modules: r.scope_modules, access: r.scope_access } : null,
});

const NOTHING_NEW = Symbol("nothing new");

/**
 * Break-glass visible to the tenant (Finbyx PR-FBX-10 item 3; OUT 24, 70; R1-D-28). The kernel
 * records each grant's first and later uses in the tenant; `list` is the tenant's page, and
 * `notify` (per tenant, through `TenantSweep`, every few minutes) raises BreakGlassUsed in the
 * tenant once per grant, for the product to notify the tenant's administrators.
 */
export class BreakGlassTenantNotices {
  constructor(
    private readonly o: Omit<BreakGlassOptions, "maxMinutes" | "keys" | "now" | "outbox"> & {
      outbox?: OutboxWriter;
    },
  ) {}

  list(ctx: KernelContext): Promise<BreakGlassUse[]> {
    return this.o.kernel.read(ctx, async (tx) =>
      (
        await tx.query<UseRow>(
          `select * from tenancy.breakglass_tenant_log()
            where first_used_at is not null order by first_used_at desc`,
        )
      ).rows.map(toUse),
    );
  }

  /** Raise BreakGlassUsed for each new use in the context tenant; returns how many. */
  async notify(ctx: KernelContext): Promise<number> {
    try {
      return await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const rows = (
            await tx.query<UseRow>("select * from tenancy.breakglass_claim_notices(100)")
          ).rows;
          if (!rows.length) throw NOTHING_NEW;
          for (const r of rows) {
            await this.o.audit.record(tx, {
              action: "security.breakglass.use_notified",
              resourceType: "breakglass_grant",
              resourceId: r.grant_id,
              after: { first_used_at: r.first_used_at, uses: r.uses },
            });
            if (this.o.outbox)
              await this.o.outbox.publish(tx, "tenancy", {
                envelope: internalEvent({
                  product: this.o.product,
                  event: "BreakGlassUsed",
                  tenantId: tx.ctx.tenantId,
                  data: {
                    grant_id: r.grant_id,
                    requester_id: r.requester_id,
                    approver_id: r.approver_id,
                    expires_at: r.expires_at?.toISOString() ?? null,
                    review_ticket_ref: r.review_ticket_ref,
                    first_used_at: r.first_used_at.toISOString(),
                  },
                  actorId: tx.ctx.principal.id,
                  ...(this.o.pseudonymKey ? { pseudonymKey: this.o.pseudonymKey } : {}),
                }),
              });
          }
          return rows.length;
        },
        { action: "security.breakglass.use_notified" },
      );
    } catch (e) {
      if (e === NOTHING_NEW) return 0;
      throw e;
    }
  }

  sweep(sweep: { run<T>(job: (ctx: KernelContext) => Promise<T>): Promise<unknown> }) {
    return sweep.run((ctx) => this.notify(ctx));
  }
}
