// Time-limited elevation of platform staff (Equator PR-EQ-028; owner, 23 Dec 2026; R1-D-560;
// tenancy/0043). A named member of staff asks, with a reason, one customer tenant, its modules, read or
// read-write and at most 240 minutes; a second platform administrator approves; both show a hardware
// passkey used in the last five minutes; the data protection officer is told; and it ends by itself.
// There is no emergency path here. The database holds the rules again, for SQL that goes round this.
import { internalEvent } from "@infrabyx/config/events";
import { IpbError } from "@infrabyx/contracts/errors";
import type {
  AuditSink,
  KernelContext,
  MutationKernel,
  OutboxWriter,
  Tx,
} from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { SUPPORT_ROLE, isPlatformRole } from "@infrabyx/contracts/roles";
import { newId, type SecretKey } from "@infrabyx/crypto";
import { PLATFORM_TENANT_ID } from "./context.js";
import { elevationRecord } from "./elevation-gate.js";
import { ConflictError, NotFoundError } from "./errors.js";
import { scopeModules } from "./scope-guard.js";

export const ELEVATION_MAX_MINUTES = 240;
/** The `acr` an identity provider issues only for a hardware-bound passkey it has checked. */
export const HARDWARE_PASSKEY_ACR = "aal3";
/** How recently the passkey was used, in seconds. */
export const HARDWARE_PASSKEY_MAX_AGE_S = 300;
/** Modules a read-write grant never covers: what is written there would outlast it. */
export const ELEVATION_NEVER_WRITES = ["tenancy", "audit", "config", "connectors"] as const;

// C0 controls and DEL: a reason is one line of text.
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u001f\u007f]/;

export interface StaffElevationScope {
  /** The one customer tenant. */
  tenantId: string;
  /** The modules (PostgreSQL schemas), 1 to 50. */
  modules: readonly string[];
  /** Default `read`. */
  access?: "read" | "read_write";
}

export interface StaffElevationRequest {
  /** 10 to 500 characters, one line. No personal data of a customer. */
  reason: string;
  /** 1 to 240. */
  minutes: number;
  scope: StaffElevationScope;
}

export type StaffElevationState = "requested" | "active" | "declined" | "ended";

export interface StaffElevationGrant {
  id: string;
  requesterId: string;
  approverId: string | null;
  reason: string;
  minutes: number;
  scope: { tenantId: string; modules: string[]; access: "read" | "read_write" };
  state: StaffElevationState;
  /** Whether it can be used now, by the database's clock: a passed end needs nobody to act on it. */
  live: boolean;
  requestedAt: Date;
  expiresAt: Date | null;
  openedAt: Date | null;
  endedAt: Date | null;
}

export interface StaffElevationOptions {
  /** The kernel that also serves the products' calls, with its audit sink. */
  kernel: MutationKernel;
  audit: AuditSink;
  /** Required: `StaffElevationGranted` is the notice to the data protection officer. */
  outbox: OutboxWriter;
  product: string;
  pseudonymKey?: SecretKey;
  /** A product may lower 240, never raise it. */
  maxMinutes?: number;
  now?: () => number;
}

interface Row {
  id: string;
  requester_id: string;
  approver_id: string | null;
  reason: string;
  minutes: number;
  scope_tenant_id: string;
  scope_modules: string[];
  scope_access: "read" | "read_write";
  state: StaffElevationState;
  live: boolean;
  requested_at: Date;
  expires_at: Date | null;
  opened_at: Date | null;
  ended_at: Date | null;
}
const COLUMNS = `id, requester_id, approver_id, reason, minutes, scope_tenant_id, scope_modules,
  scope_access, state, (state = 'active' and expires_at > clock_timestamp()) as live,
  requested_at, expires_at, opened_at, ended_at`;
const toGrant = (r: Row): StaffElevationGrant => ({
  id: r.id,
  requesterId: r.requester_id,
  approverId: r.approver_id,
  reason: r.reason,
  minutes: r.minutes,
  scope: { tenantId: r.scope_tenant_id, modules: r.scope_modules, access: r.scope_access },
  state: r.state,
  live: r.live,
  requestedAt: r.requested_at,
  expiresAt: r.expires_at,
  openedAt: r.opened_at,
  endedAt: r.ended_at,
});
const scopeData = (g: StaffElevationGrant) => ({
  tenant_id: g.scope.tenantId,
  modules: g.scope.modules,
  access: g.scope.access,
});

const refuse = (detail: string, refusal: string) =>
  new IpbError("IPB-SEC-005", { detail: `staff elevation: ${detail}`, meta: { refusal } });

/**
 * Refuses unless the verified claims show that this very person used a hardware passkey in the last
 * five minutes: `acr` is `aal3`, `amr` has `hwk`, and `auth_time` is there, recent and not ahead of the
 * clock. All three are needed. `amr` alone cannot tell a hardware key from one that syncs between
 * devices; and Keycloak moves `auth_time` for a whole session when another client signs in with a
 * password, while the first client's `acr` stays, so only the missing `hwk` shows it. The claims come from the IDENTITY adapter's `verifyToken`, never from a request's body.
 */
export function assertHardwarePasskey(
  ctx: KernelContext,
  claims: VerifiedClaims,
  nowMs = Date.now(),
): void {
  const p = ctx.principal;
  if (
    (claims.uid ?? claims.sub) !== p.id ||
    (p.subject !== undefined && p.subject !== claims.sub) ||
    claims.tid !== ctx.tenantId ||
    claims.typ !== "user" ||
    claims.act ||
    claims.bg
  )
    throw refuse("the passkey was shown by somebody else", "passkey_person");
  const age = claims.auth_time === undefined ? NaN : nowMs / 1000 - claims.auth_time;
  if (
    claims.acr !== HARDWARE_PASSKEY_ACR ||
    !claims.amr?.includes("hwk") ||
    !(age >= -5 && age <= HARDWARE_PASSKEY_MAX_AGE_S)
  )
    throw refuse("use your hardware passkey again", "passkey");
}

function assertStaff(ctx: KernelContext): void {
  if (
    ctx.scope !== "platform" ||
    ctx.tenantId !== PLATFORM_TENANT_ID ||
    ctx.principal.type !== "user" ||
    ctx.act ||
    ctx.breakGlassGrantId ||
    ctx.elevationGrantId ||
    !ctx.principal.roles.some((r) => isPlatformRole(r) && r !== SUPPORT_ROLE)
  )
    throw refuse("only named platform staff, in the platform tenant, as themselves", "principal");
}

function assertAdministrator(ctx: KernelContext): void {
  assertStaff(ctx);
  if (!ctx.principal.roles.includes("PLT_SUPER_ADMIN"))
    throw new IpbError("IPB-UX-011", { detail: "needs PLT_SUPER_ADMIN" });
}

export class StaffElevation {
  private readonly max: number;

  constructor(private readonly o: StaffElevationOptions) {
    if (!o.outbox) throw new Error("staff elevation needs an outbox: the DPO is told through it");
    this.max = o.maxMinutes ?? ELEVATION_MAX_MINUTES;
    if (!Number.isInteger(this.max) || this.max < 1 || this.max > ELEVATION_MAX_MINUTES)
      throw new RangeError(`maxMinutes is 1 to ${ELEVATION_MAX_MINUTES}`);
  }

  /** Ask for it, for oneself. Lapses if nobody approves within 24 hours. */
  async request(
    ctx: KernelContext,
    claims: VerifiedClaims,
    q: StaffElevationRequest,
  ): Promise<StaffElevationGrant> {
    assertStaff(ctx);
    assertHardwarePasskey(ctx, claims, this.now());
    if (!Number.isInteger(q.minutes) || q.minutes < 1 || q.minutes > this.max)
      throw new RangeError(`an elevation lasts 1 to ${this.max} minutes`);
    if (q.reason.trim().length < 10 || q.reason.length > 500 || CONTROL.test(q.reason))
      throw new RangeError("a reason is one line of 10 to 500 characters");
    const modules = scopeModules(q.scope.modules);
    const access = q.scope.access ?? "read";
    if (access !== "read" && access !== "read_write")
      throw new RangeError("an elevation is read or read_write");
    if (q.scope.tenantId === PLATFORM_TENANT_ID)
      throw new RangeError("an elevation is for one customer tenant");
    const never = modules.filter((m) => (ELEVATION_NEVER_WRITES as readonly string[]).includes(m));
    if (access === "read_write" && never.length)
      throw refuse(`read-write never covers ${never.join(", ")}`, "module");
    return this.step(ctx, "request", async (tx) => {
      const t = await tx.query("select 1 from tenancy.tenant where id = $1", [q.scope.tenantId]);
      if (!t.rows[0]) throw new NotFoundError("tenant");
      return this.one(
        tx,
        `insert into tenancy.elevation_grant
           (id, tenant_id, requester_id, reason, minutes, scope_tenant_id, scope_modules, scope_access)
         values ($1, $2, $3, $4, $5, $6, $7, $8) returning ${COLUMNS}`,
        [
          newId("elv"),
          PLATFORM_TENANT_ID,
          ctx.principal.id,
          q.reason,
          q.minutes,
          q.scope.tenantId,
          modules,
          access,
        ],
      );
    });
  }

  /** Another platform administrator approves; the time runs from here, and the DPO is told. */
  async approve(
    ctx: KernelContext,
    claims: VerifiedClaims,
    id: string,
  ): Promise<StaffElevationGrant> {
    assertAdministrator(ctx);
    assertHardwarePasskey(ctx, claims, this.now());
    return this.step(ctx, "approve", async (tx) => {
      const g = await this.load(tx, id, ["requested"]);
      if (g.requesterId === ctx.principal.id)
        throw refuse("another platform administrator approves", "approver");
      const out = await this.one(
        tx,
        `update tenancy.elevation_grant set state = 'active' where id = $1 returning ${COLUMNS}`,
        [id],
      );
      await this.o.outbox.publish(tx, "tenancy", {
        envelope: internalEvent({
          product: this.o.product,
          event: "StaffElevationGranted",
          tenantId: tx.ctx.tenantId,
          data: {
            grant_id: id,
            requester_id: out.requesterId,
            approver_id: out.approverId,
            reason: out.reason,
            expires_at: out.expiresAt?.toISOString(),
            scope: scopeData(out),
          },
          actorId: ctx.principal.id,
          ...(this.o.pseudonymKey ? { pseudonymKey: this.o.pseudonymKey } : {}),
        }),
      });
      return out;
    });
  }

  /** Refuse or withdraw a request: an administrator, or the person who asked. */
  async decline(ctx: KernelContext, id: string): Promise<StaffElevationGrant> {
    return this.close(ctx, id, "requested", "declined");
  }

  /** End it before its time: an administrator, or the person elevated. Works at once. */
  async end(ctx: KernelContext, id: string): Promise<StaffElevationGrant> {
    return this.close(ctx, id, "active", "ended");
  }

  /**
   * The context the person elevated works in, after showing the passkey again: the grant's tenant,
   * with `elevationGrantId`. The kernel checks the grant on every transaction, so the context stops
   * working by itself. Keep it on the server, for this session only. The tenant's ledger is written
   * first, then the grant is opened.
   */
  async open(
    ctx: KernelContext,
    claims: VerifiedClaims,
    id: string,
  ): Promise<{ context: KernelContext; grant: StaffElevationGrant }> {
    assertStaff(ctx);
    assertHardwarePasskey(ctx, claims, this.now());
    const g = await this.o.kernel.read(ctx, (tx) => this.find(tx, id));
    if (g.requesterId !== ctx.principal.id)
      throw refuse("only the person elevated opens it", "open");
    if (!g.live) throw new ConflictError(`elevation ${id} is not active`);
    const context: KernelContext = {
      tenantId: g.scope.tenantId,
      principal: ctx.principal,
      elevationGrantId: id,
      ...(ctx.traceId ? { traceId: ctx.traceId } : {}),
      ...(ctx.ip ? { ip: ctx.ip } : {}),
      ...(ctx.userAgent ? { userAgent: ctx.userAgent } : {}),
    };
    const action = "security.staff_elevation.open";
    await this.o.kernel.mutate(
      context,
      elevationRecord((tx: Tx) => this.record(tx, action, g)),
      { action },
    );
    const grant = await this.step(ctx, "open", async (tx) => {
      const now = await this.load(tx, id, ["active"]);
      if (now.openedAt) return now;
      return this.one(
        tx,
        `update tenancy.elevation_grant set opened_at = now() where id = $1 returning ${COLUMNS}`,
        [id],
      );
    });
    return { context, grant };
  }

  /** The newest first, at most 200, for platform staff. */
  async list(
    ctx: KernelContext,
    q: { before?: string; limit?: number } = {},
  ): Promise<StaffElevationGrant[]> {
    assertStaff(ctx);
    const limit = q.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200)
      throw new RangeError("limit is 1 to 200");
    return this.o.kernel.read(ctx, async (tx) =>
      (
        await tx.query<Row>(
          `select ${COLUMNS} from tenancy.elevation_grant
            where $1::text is null or id < $1 order by id desc limit ${limit}`,
          [q.before ?? null],
        )
      ).rows.map(toGrant),
    );
  }

  private close(
    ctx: KernelContext,
    id: string,
    from: "requested" | "active",
    to: "declined" | "ended",
  ): Promise<StaffElevationGrant> {
    assertStaff(ctx);
    return this.step(ctx, to === "ended" ? "end" : "decline", async (tx) => {
      const g = await this.load(tx, id, [from]);
      if (g.requesterId !== ctx.principal.id) assertAdministrator(ctx);
      return this.one(
        tx,
        `update tenancy.elevation_grant set state = $2 where id = $1 returning ${COLUMNS}`,
        [id, to],
      );
    });
  }

  private async step(
    ctx: KernelContext,
    verb: string,
    fn: (tx: Tx) => Promise<StaffElevationGrant>,
  ): Promise<StaffElevationGrant> {
    const action = `security.staff_elevation.${verb}`;
    try {
      return await this.o.kernel.mutate(
        ctx,
        async (tx) => {
          const g = await fn(tx);
          await this.record(tx, action, g);
          return g;
        },
        { action },
      );
    } catch (e) {
      // The database's own refusal, in the platform's words.
      const pg = e as { code?: string; message?: string; detail?: string };
      if (pg.code === "42501" && pg.message) throw refuse(pg.message, pg.detail ?? "rule");
      throw e;
    }
  }

  private async record(tx: Tx, action: string, g: StaffElevationGrant): Promise<void> {
    await this.o.audit.record(tx, {
      action,
      resourceType: "elevation_grant",
      resourceId: g.id,
      after: {
        state: g.state,
        minutes: g.minutes,
        expires_at: g.expiresAt?.toISOString() ?? null,
        scope: scopeData(g),
      },
    });
  }

  private async load(
    tx: Tx,
    id: string,
    states: readonly StaffElevationState[],
  ): Promise<StaffElevationGrant> {
    const g = await this.find(tx, id, " for update");
    if (!states.includes(g.state) || (g.state === "active" && !g.live))
      throw new ConflictError(`elevation ${id} is ${g.live ? g.state : "over"}`);
    return g;
  }

  private find(tx: Tx, id: string, lock = ""): Promise<StaffElevationGrant> {
    return this.one(tx, `select ${COLUMNS} from tenancy.elevation_grant where id = $1${lock}`, [
      id,
    ]);
  }

  private async one(tx: Tx, sql: string, params: readonly unknown[]): Promise<StaffElevationGrant> {
    const r = await tx.query<Row>(sql, params);
    if (!r.rows[0]) throw new NotFoundError("elevation grant");
    return toGrant(r.rows[0]);
  }

  private now(): number {
    return (this.o.now ?? Date.now)();
  }
}
