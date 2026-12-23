// Finbyx PR-FBX-73 (owner, 30 Nov 2026; R1-D-355; tenancy/0034), with RLS on: (a) a reason on a
// refused support request, kept on the grant and covered by the `security.support_access.refuse`
// entry, as a break-glass refusal; (b) the tenant's decided scoped break-glass grants (approved,
// refused, revoked, expired), newest decision first, for its managers only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { BreakGlass, type BreakGlassScope } from "./breakglass.js";
import { BreakGlassTenantApproval } from "./breakglass-tenant.js";
import { PgKernel } from "./kernel.js";
import { PgOutbox } from "./outbox.js";
import { lintRls } from "./rls-lint/index.js";
import { SUPPORT_ACCESS_REFUSAL_MAX, SupportAccess, supportContext } from "./support.js";
import { freshDb, passkeyClaims, type TestDb } from "./__tests__/pg.js";

interface Entry extends AuditEntryInput {
  tenantId: string;
  actorId: string;
}
class RecordingAudit implements AuditSink {
  readonly entries: Entry[] = [];
  async record(tx: Tx, e: AuditEntryInput): Promise<{ id: string }> {
    this.entries.push({ ...e, tenantId: tx.ctx.tenantId, actorId: tx.ctx.principal.id });
    tx.markAudited();
    return { id: "led_x" };
  }
  of(action: string, id: string): Entry[] {
    return this.entries.filter((e) => e.action === action && e.resourceId === id);
  }
}

let db: TestDb;
let kernel: PgKernel;
const audit = new RecordingAudit();
const outbox = new PgOutbox();
const platform = (id: string, roles: string[]): KernelContext => ({
  tenantId: "tnt_platform",
  scope: "platform",
  principal: { id, type: "user", roles },
});
const member = (tenantId: string, id: string, roles = ["ORG_OWNER"]): KernelContext => ({
  tenantId,
  principal: { id, type: "user", roles },
});
const ownerA = member("tnt_a", "usr_owner_a");
const adminA = member("tnt_a", "usr_admin_a", ["ORG_ADMIN"]);
const ownerB = member("tnt_b", "usr_owner_b");
const bg = () => new BreakGlass({ kernel, audit, outbox, product: "FBX" });
const tenant = () => new BreakGlassTenantApproval({ kernel, audit, outbox, product: "FBX" });

async function request(scope?: BreakGlassScope, minutes = 60): Promise<string> {
  const g = await bg().request(
    platform("usr_sa1", ["PLT_SUPER_ADMIN"]),
    passkeyClaims(platform("usr_sa1", ["PLT_SUPER_ADMIN"])),
    "incident INC-55 on a lender tenant",
    minutes,
    scope,
  );
  return g.id;
}
async function grant(scope?: BreakGlassScope, minutes = 60): Promise<string> {
  const id = await request(scope, minutes);
  await bg().approve(
    platform("usr_so", ["PLT_SECURITY_OFFICER"]),
    passkeyClaims(platform("usr_so", ["PLT_SECURITY_OFFICER"])),
    id,
  );
  return id;
}

/** Runs `sql` as `role` with the given settings; resolves to its rows or rejects with its error. */
async function asRole<R extends Record<string, unknown>>(
  role: string,
  settings: Record<string, string>,
  sql: string,
  params: unknown[] = [],
): Promise<R[]> {
  const c = await db.pool.connect();
  try {
    await c.query("begin");
    await c.query(`set local role ${role}`);
    for (const [k, v] of Object.entries(settings))
      await c.query("select set_config($1, $2, true)", [k, v]);
    return (await c.query<R>(sql, params)).rows;
  } finally {
    await c.query("rollback").catch(() => undefined);
    c.release();
  }
}

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool, audit });
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name) values ('tnt_platform', 'PLATFORM', 'Infrabyx'),
       ('tnt_a', 'FBX', 'A'), ('tnt_b', 'FBX', 'B')`,
  );
  await db.admin.query(`
    create schema docs;
    grant usage on schema docs to app_rw, app_ro;
    create table docs.file (tenant_id text not null, id text primary key, name text);
    alter table docs.file enable row level security;
    alter table docs.file force row level security;
    create policy t on docs.file for all
      using (tenant_id = current_setting('app.tenant_id', true))
      with check (tenant_id = current_setting('app.tenant_id', true));
    grant select, insert, update on docs.file to app_rw, app_ro;
    insert into docs.file values ('tnt_a', 'f1', 'a'), ('tnt_b', 'f2', 'b');
  `);
});
afterAll(async () => db?.end());

const support = () => new SupportAccess({ kernel, audit, outbox, product: "FBX" });
const sup = (tenantId = "tnt_a", id = "usr_sup1") => supportContext(tenantId, id);

describe("@IPB-02-06 a reason on a refused support request (PR-FBX-73 (a), R1-D-355)", () => {
  it("the reason is kept on the grant and in the refuse entry; without one, as before", async () => {
    const g = await support().request(sup(), {
      reason: "customer ticket: refuse with a reason",
      modules: ["docs"],
    });
    expect(g.refusalReason).toBeNull();
    const r = await support().refuse(ownerA, g.id, "we will fix it ourselves");
    expect(r).toMatchObject({
      state: "refused",
      refusalReason: "we will fix it ourselves",
      endedBy: "usr_owner_a",
      tenantApproved: false,
    });
    expect(audit.of("security.support_access.refuse", g.id)).toMatchObject([
      {
        tenantId: "tnt_a",
        before: { state: "awaiting_tenant_consent" },
        after: { state: "refused", reason: "we will fix it ourselves" },
      },
    ]);
    const listed = (await support().list(ownerA)).find((x) => x.id === g.id);
    expect(listed?.refusalReason).toBe("we will fix it ourselves");

    const plain = await support().request(sup("tnt_a", "usr_sup2"), {
      reason: "customer ticket: refuse without one",
      modules: ["docs"],
    });
    expect(await support().refuse(adminA, plain.id)).toMatchObject({
      state: "refused",
      refusalReason: null,
    });
    expect(audit.of("security.support_access.refuse", plain.id)).toMatchObject([
      { after: { state: "refused" } },
    ]);
    expect(audit.of("security.support_access.refuse", plain.id)[0]?.after).toEqual({
      state: "refused",
    });
  });

  it("a blank, multi-line or over-long reason is refused before anything changes", async () => {
    const g = await support().request(sup("tnt_a", "usr_sup3"), {
      reason: "customer ticket: bad refusal reasons",
      modules: ["docs"],
    });
    for (const bad of ["", "no\nthanks", "tab\there", "x".repeat(SUPPORT_ACCESS_REFUSAL_MAX + 1)])
      await expect(support().refuse(ownerA, g.id, bad)).rejects.toThrow(RangeError);
    await expect(support().refuse(ownerA, g.id, 42 as unknown as string)).rejects.toThrow(
      RangeError,
    );
    expect((await support().list(ownerA)).find((x) => x.id === g.id)?.state).toBe(
      "awaiting_tenant_consent",
    );
    expect(
      await support().refuse(ownerA, g.id, "y".repeat(SUPPORT_ACCESS_REFUSAL_MAX)),
    ).toMatchObject({ state: "refused" });
  });

  it("revocation carries no reason; the database keeps a reason to refused rows only", async () => {
    const g = await support().request(sup("tnt_a", "usr_sup4"), {
      reason: "customer ticket: consent then revoke",
      modules: ["docs"],
    });
    await support().consent(ownerA, g.id);
    expect(await support().revoke(ownerA, g.id)).toMatchObject({
      state: "revoked",
      refusalReason: null,
    });
    await expect(
      db.admin.query("update tenancy.support_grant set refusal_reason = 'late' where id = $1", [
        g.id,
      ]),
    ).rejects.toThrow(/support_grant_refusal_reason_refused/);
    const open = await support().request(sup("tnt_a", "usr_sup5"), {
      reason: "customer ticket: still open here",
      modules: ["docs"],
    });
    await expect(
      db.admin.query("update tenancy.support_grant set refusal_reason = 'early' where id = $1", [
        open.id,
      ]),
    ).rejects.toThrow(/support_grant_refusal_reason_refused/);
    await expect(
      db.admin.query(
        "update tenancy.support_grant set state = 'refused', ended_by = 'x', ended_at = now(), refusal_reason = $2 where id = $1",
        [open.id, "two\nlines"],
      ),
    ).rejects.toThrow(/check constraint/);
  });
});

describe("@IPB-02-06 the tenant's decided break-glass grants (PR-FBX-73 (b), R1-D-355)", () => {
  it("lists approved, expired, refused and revoked decisions, newest first, with the same fields", async () => {
    const approved = await grant({ tenantId: "tnt_a", modules: ["docs"] }, 90);
    await tenant().approve(ownerA, approved);
    const refused = await grant({ tenantId: "tnt_a" });
    await tenant().refuse(adminA, refused, "no incident on our side");
    const revoked = await grant({ tenantId: "tnt_a", access: "read_write" });
    await tenant().approve(ownerA, revoked);
    await tenant().approve(adminA, revoked);
    await tenant().revoke(ownerA, revoked);
    const expired = await grant({ tenantId: "tnt_a" });
    await tenant().approve(ownerA, expired);
    await db.admin.query(
      `update tenancy.breakglass_grant set expires_at = now() - interval '1 minute' where id = $1`,
      [expired],
    );
    // Platform-side revocation after the tenant's refusal: still listed, the platform state shown.
    await bg().revoke(platform("usr_so", ["PLT_SECURITY_OFFICER"]), refused);
    // Undecided, awaiting a second approver, another tenant's and unscoped: not listed.
    const undecided = await grant({ tenantId: "tnt_a" });
    const awaiting = await grant({ tenantId: "tnt_a", access: "read_write" });
    await tenant().approve(ownerA, awaiting);
    const other = await grant({ tenantId: "tnt_b" });
    await tenant().approve(ownerB, other);
    const unscoped = await grant();

    const d = await tenant().decided(ownerA);
    const ids = d.map((x) => x.grantId);
    for (const id of [approved, refused, revoked, expired]) expect(ids).toContain(id);
    for (const id of [undecided, awaiting, other, unscoped]) expect(ids).not.toContain(id);
    const times = d.map((x) => x.decidedAt.getTime());
    expect([...times].sort((a, b) => b - a)).toEqual(times);
    expect(ids.indexOf(revoked)).toBeLessThan(ids.indexOf(approved));

    expect(d.find((x) => x.grantId === approved)).toMatchObject({
      requesterId: "usr_sa1",
      approverId: "usr_so",
      reason: "incident INC-55 on a lender tenant",
      durationMinutes: 90,
      modules: ["docs"],
      access: "read",
      grantState: "active",
      tenantState: "approved",
      approval: { state: "approved", firstApproverId: "usr_owner_a" },
    });
    expect(d.find((x) => x.grantId === refused)).toMatchObject({
      grantState: "revoked",
      tenantState: "refused",
      approval: { state: "refused", reason: "no incident on our side", endedBy: "usr_admin_a" },
    });
    expect(d.find((x) => x.grantId === revoked)).toMatchObject({
      access: "read_write",
      tenantState: "revoked",
      approval: { state: "revoked", secondApproverId: "usr_admin_a", endedBy: "usr_owner_a" },
    });
    // The platform grant has expired; the tenant's own approval keeps its own expiry.
    expect(d.find((x) => x.grantId === expired)).toMatchObject({
      grantState: "expired",
      tenantState: "approved",
      approval: { state: "approved" },
    });
    const r = d.find((x) => x.grantId === refused);
    expect(r?.decidedAt.getTime()).toBe(r?.approval.endedAt?.getTime());

    // Once the tenant's approval is past its own expiry, it reads as expired.
    const c = await db.pool.connect();
    try {
      await c.query("set session_replication_role = replica");
      await c.query(
        `update tenancy.breakglass_tenant_approval set expires_at = now() - interval '1 minute'
          where grant_id = $1`,
        [expired],
      );
    } finally {
      await c.query("reset session_replication_role");
      c.release();
    }
    expect((await tenant().decided(ownerA)).find((x) => x.grantId === expired)).toMatchObject({
      grantState: "expired",
      tenantState: "expired",
    });

    const b = (await tenant().decided(ownerB)).map((x) => x.grantId);
    expect(b).toEqual([other]);
    expect(await tenant().decided(ownerA, { limit: 1 })).toHaveLength(1);
    for (const limit of [0, 5001, 1.5])
      await expect(tenant().decided(ownerA, { limit })).rejects.toThrow(RangeError);
  });

  it("only the tenant's own managers read it; the function shows nothing to another tenant or the platform", async () => {
    await expect(tenant().decided(member("tnt_a", "usr_m", ["ORG_MEMBER"]))).rejects.toMatchObject({
      code: "IPB-UX-011",
    });
    await expect(tenant().decided(platform("usr_sa1", ["PLT_SUPER_ADMIN"]))).rejects.toMatchObject({
      code: "IPB-SEC-005",
    });
    await expect(tenant().decided(supportContext("tnt_a", "usr_sup1"))).rejects.toMatchObject({
      code: "IPB-SEC-005",
    });
    for (const role of ["app_ro", "app_rw"]) {
      const a = await asRole<{ id: string }>(
        role,
        { "app.tenant_id": "tnt_a" },
        "select id from tenancy.breakglass_tenant_decided()",
      );
      expect(a.length).toBeGreaterThan(0);
      const b = await asRole<{ id: string }>(
        role,
        { "app.tenant_id": "tnt_b" },
        "select id from tenancy.breakglass_tenant_decided()",
      );
      for (const x of a) expect(b.map((y) => y.id)).not.toContain(x.id);
      expect(await asRole(role, {}, "select id from tenancy.breakglass_tenant_decided()")).toEqual(
        [],
      );
      expect(
        await asRole(
          role,
          { "app.tenant_id": "tnt_a", "app.scope": "platform" },
          "select id from tenancy.breakglass_tenant_decided()",
        ),
      ).toEqual([]);
    }
  });

  it("rls-lint passes with the new definer function", async () => {
    expect(await lintRls(db.admin, { schemas: ["tenancy"] })).toEqual([]);
  });
});
