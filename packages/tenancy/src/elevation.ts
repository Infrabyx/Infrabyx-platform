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
import { assertHardwarePasskey } from "./hardware-passkey.js";
import { scopeModules } from "./scope-guard.js";
import type { StaffKeys } from "./staff-keys.js";

export const ELEVATION_MAX_MINUTES = 240;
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
  /**
   * The hardware keys and passkeys on the account of the person who asked, newest first, for the
   * approver to look at (owner answer #343). Null: never read (`StaffKeys` is not in use).
   */
  requesterKeys: StaffKeyDates[] | null;
}

export interface StaffKeyDates {
  /** When it was added to the account, by the identity provider's clock. */
  addedAt: Date;
  /** `passkey` signs in alone and can prove `aal3`; `second_factor` follows a password. */
  kind: "passkey" | "second_factor";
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
  /**
   * Reads the asker's keys from the identity provider before a request is kept, so that a key added a
   * minute ago is announced and shown to the approver. While it cannot be read, nobody can ask.
   */
  keys?: Pick<StaffKeys, "syncPerson">;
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
  requester_keys: Array<{ added_at: string; kind: StaffKeyDates["kind"] }> | null;
}
const COLUMNS = `id, requester_id, approver_id, reason, minutes, scope_tenant_id, scope_modules,
  scope_access, state, (state = 'active' and expires_at > clock_timestamp()) as live,
  requested_at, expires_at, opened_at, ended_at,
  case when exists (select 1 from tenancy.staff_key_read r where r.user_id = requester_user_id) then
    (select coalesce(jsonb_agg(jsonb_build_object('added_at', k.added_at, 'kind', k.kind)
                               order by k.added_at desc, k.key_id), '[]'::jsonb)
       from tenancy.staff_key k where k.user_id = requester_user_id and k.removed_at is null)
  end as requester_keys`;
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
  requesterKeys:
    r.requester_keys?.map((k) => ({ addedAt: new Date(k.added_at), kind: k.kind })) ?? null,
});
const scopeData = (g: StaffElevationGrant) => ({
  tenant_id: g.scope.tenantId,
  modules: g.scope.modules,
  access: g.scope.access,
});

const refuse = (detail: string, refusal: string) =>
  new IpbError("IPB-SEC-005", { detail: `staff elevation: ${detail}`, meta: { refusal } });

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
    await this.o.keys?.syncPerson(ctx, ctx.principal.id);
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
