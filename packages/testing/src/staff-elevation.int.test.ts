// Time-limited elevation of platform staff on PostgreSQL (Equator PR-EQ-028; R1-D-560; tenancy/0043):
// a second administrator, a hardware passkey, one tenant and its modules, at most four hours, an end by
// itself, the ledger and the DPO's notice; and the database's own rules under the service.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { newId } from "@infrabyx/crypto";
import {
  ELEVATION_REFUSED_ACTION,
  PgKernel,
  PgOutbox,
  StaffElevation,
  assertHardwarePasskey,
  type StaffElevationGrant,
  type StaffElevationRequest,
} from "@infrabyx/tenancy";
import { lintRls } from "@infrabyx/tenancy/rls-lint";
import { platformContext, withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const P = "tnt_platform";
const A = newId("tnt");
const B = newId("tnt");
const [ANA, BEN, DEV, OPS, SUP] = [1, 2, 3, 4, 5].map(() => newId("usr")) as [
  string,
  string,
  string,
  string,
  string,
];
const ROLES: Record<string, string[]> = {
  [ANA]: ["PLT_SUPER_ADMIN"],
  [BEN]: ["PLT_SUPER_ADMIN"],
  [DEV]: ["PLT_DPO"],
  [OPS]: ["PLT_RELEASE_MANAGER"],
  [SUP]: ["PLT_SUPPORT"],
};
let db: TestDatabase;
let kernel: PgKernel;
let staff: StaffElevation;

const at = (id: string): KernelContext => platformContext(ROLES[id], P, id);
const claims = (id: string, over: Partial<VerifiedClaims> = {}): VerifiedClaims => ({
  sub: `sub-${id}`,
  uid: id,
  tid: P,
  typ: "user",
  roles: ROLES[id] as never,
  acr: "aal3",
  amr: ["pwd", "hwk"],
  auth_time: Math.floor(Date.now() / 1000),
  iat: 1,
  exp: 9_999_999_999,
  ...over,
});
const ask = (over: Partial<StaffElevationRequest> = {}): StaffElevationRequest => ({
  reason: "Repair the failed import of ticket 42",
  minutes: 60,
  scope: { tenantId: A, modules: ["docs"] },
  ...over,
});
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; meta?: { refusal?: string; reason?: string }; message?: string }) =>
      e.meta?.refusal ?? e.meta?.reason ?? e.code ?? e.message,
  );
const live = async (
  over: Partial<StaffElevationRequest> = {},
): Promise<{ context: KernelContext; grant: StaffElevationGrant }> => {
  const g = await staff.request(at(OPS), claims(OPS), ask(over));
  await staff.approve(at(ANA), claims(ANA), g.id);
  return staff.open(at(OPS), claims(OPS), g.id);
};
const names = (tx: Tx) => tx.query<{ name: string }>("select name from docs.file order by id");
const write = async (tx: Tx) => {
  await tx.query("insert into docs.file (tenant_id, id, name) values ($1, $2, 'w')", [
    tx.ctx.tenantId,
    newId("doc"),
  ]);
  await db.audit.record(tx, {
    action: "docs.file.create",
    resourceType: "file",
    resourceId: "f",
  });
};
/** Move a grant into the past, round its trigger, as the passing of time would. */
const age = (id: string, minutes: number) =>
  db.admin.query(
    `alter table tenancy.elevation_grant disable trigger elevation_grant_rules;
     update tenancy.elevation_grant set requested_at = requested_at - make_interval(mins => ${minutes}),
       approved_at = approved_at - make_interval(mins => ${minutes}),
       expires_at = expires_at - make_interval(mins => ${minutes}) where id = '${id}';
     alter table tenancy.elevation_grant enable trigger elevation_grant_rules;`,
  );
const ledger = async (tenant: string, action: string) =>
  (
    await db.admin.query<{ actor_id: string; resource_id: string }>(
      "select * from audit.ledger where tenant_id = $1 and action = $2 order by seq",
      [tenant, action],
    )
  ).rows;

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ($1, 'EQ', 'A'), ($2, 'EQ', 'B'), ($3, 'PLATFORM', 'P')",
    [A, B, P],
  );
  for (const [id, roles] of Object.entries(ROLES)) {
    await db.admin.query('insert into tenancy."user" (id, idp_subject) values ($1, $2)', [
      id,
      `sub-${id}`,
    ]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, $3)",
      [P, id, roles],
    );
  }
  await db.admin.query(`
    create schema docs; create schema pay;
    create table docs.file (tenant_id text not null, id text primary key, name text not null);
    create table pay.run (tenant_id text not null, id text primary key);
    alter table docs.file enable row level security; alter table docs.file force row level security;
    alter table pay.run enable row level security; alter table pay.run force row level security;
    create policy t on docs.file using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
    create policy t on pay.run using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
    grant usage on schema docs, pay to app_rw, app_ro;
    grant select, insert on docs.file, pay.run to app_rw; grant select on docs.file, pay.run to app_ro;
    insert into docs.file values ('${A}', 'a1', 'of A'), ('${B}', 'b1', 'of B');`);
  kernel = new PgKernel({
    pool: db.pool,
    audit: db.audit,
    requireStaffElevation: true,
    elevatedActions: ["pay.run.repair"],
  });
  staff = new StaffElevation({ kernel, audit: db.audit, outbox: new PgOutbox(), product: "EQ" });
});
afterAll(() => db?.end());
beforeEach(async () => {
  await db.admin.query(`update tenancy."user" set status = 'active' where status = 'disabled'`);
});

describe("PR-EQ-028: asking and approving", () => {
  it("one person asks, another administrator approves, the DPO is told and each step is ledgered", async () => {
    const g = await staff.request(at(OPS), claims(OPS), ask({ minutes: 240 }));
    expect(g).toMatchObject({ state: "requested", live: false, expiresAt: null, approverId: null });
    const ok = await staff.approve(at(ANA), claims(ANA), g.id);
    expect(ok).toMatchObject({ state: "active", live: true, approverId: ANA });
    const row = (
      await db.admin.query<{ m: number }>(
        "select extract(epoch from expires_at - approved_at)::int / 60 as m from tenancy.elevation_grant where id = $1",
        [g.id],
      )
    ).rows[0];
    expect(row?.m).toBe(240);
    const event = (
      await db.admin.query<{ envelope: { data: Record<string, unknown> } }>(
        "select envelope from tenancy.outbox where envelope->'data'->>'grant_id' = $1",
        [g.id],
      )
    ).rows;
    expect(event).toHaveLength(1);
    expect(event[0]?.envelope.data).toMatchObject({
      requester_id: OPS,
      approver_id: ANA,
      scope: { tenant_id: A, modules: ["docs"], access: "read" },
    });
    for (const verb of ["request", "approve"])
      expect(
        (await ledger(P, `security.staff_elevation.${verb}`)).filter((e) => e.resource_id === g.id),
      ).toHaveLength(1);
    expect((await staff.list(at(DEV))).map((x) => x.id)).toContain(g.id);
  });

  it("refuses the person who asked, and anyone who is no administrator, even past the service", async () => {
    const g = await staff.request(at(BEN), claims(BEN), ask());
    expect(await refusal(staff.approve(at(BEN), claims(BEN), g.id))).toBe("approver");
    expect(await refusal(staff.approve(at(DEV), claims(DEV), g.id))).toBe("IPB-UX-011");
    const raw = (id: string) =>
      refusal(
        kernel.mutate(at(id), async (tx) => {
          await tx.query("update tenancy.elevation_grant set state = 'active' where id = $1", [
            g.id,
          ]);
        }),
      );
    expect(await raw(BEN)).toBe("42501");
    expect(await raw(DEV)).toBe("42501");
    // A token that still says administrator, for a person whose membership no longer does.
    const stale = platformContext(["PLT_SUPER_ADMIN"], P, OPS);
    expect(await refusal(staff.approve(stale, claims(OPS), g.id))).toBe("approver");
    await staff.decline(at(BEN), g.id);
    expect(await refusal(staff.approve(at(ANA), claims(ANA), g.id))).toMatch(/declined|over|IPB/);
  });

  it("elevates nobody until there is a second administrator and a DPO", async () => {
    const off = (id: string) =>
      db.admin.query(`update tenancy."user" set status = 'disabled' where id = $1`, [id]);
    const g = await staff.request(at(OPS), claims(OPS), ask());
    await off(BEN);
    expect(await refusal(staff.request(at(OPS), claims(OPS), ask()))).toBe("second_administrator");
    expect(await refusal(staff.approve(at(ANA), claims(ANA), g.id))).toBe("second_administrator");
    await db.admin.query(`update tenancy."user" set status = 'active' where id = $1`, [BEN]);
    await off(DEV);
    expect(await refusal(staff.approve(at(ANA), claims(ANA), g.id))).toBe("dpo");
  });

  it("holds the limits: four hours, one tenant, no lasting writes, a request that lapses", async () => {
    const q = (over: Partial<StaffElevationRequest>) =>
      staff.request(at(OPS), claims(OPS), ask(over)).then(
        () => null,
        (e: Error & { meta?: { refusal?: string } }) => e.meta?.refusal ?? e.name,
      );
    expect(await q({ minutes: 241 })).toBe("RangeError");
    expect(await q({ minutes: 1.5 })).toBe("RangeError");
    expect(await q({ reason: "short" })).toBe("RangeError");
    expect(await q({ scope: { tenantId: P, modules: ["docs"] } })).toBe("RangeError");
    for (const m of ["tenancy", "audit", "config", "connectors"])
      expect(await q({ scope: { tenantId: A, modules: ["docs", m], access: "read_write" } })).toBe(
        "module",
      );
    expect(await refusal(staff.request(at(SUP), claims(SUP), ask()))).toBe("principal");
    const limits = { kernel, audit: db.audit, outbox: new PgOutbox(), product: "EQ" };
    expect(() => new StaffElevation({ ...limits, maxMinutes: 241 })).toThrow(RangeError);
    const g = await staff.request(at(OPS), claims(OPS), ask());
    await age(g.id, 24 * 60);
    expect(await refusal(staff.approve(at(ANA), claims(ANA), g.id))).toBe("lapsed");
  });

  it("asks for a hardware passkey used in the last five minutes, by this person", async () => {
    const s = Math.floor(Date.now() / 1000);
    for (const [over, why] of [
      [{ acr: "aal2" }, "passkey"],
      [{ acr: undefined }, "passkey"],
      // Another client's password sign-in renewed the session (PR-EQ-031, live contract test).
      [{ amr: ["pwd"] }, "passkey"],
      [{ amr: undefined }, "passkey"],
      [{ auth_time: undefined }, "passkey"],
      [{ auth_time: s - 310 }, "passkey"],
      [{ auth_time: s + 60 }, "passkey"],
      [{ acr: "aal2", mfa: true, amr: ["hwk"] }, "passkey"],
      [{ uid: ANA }, "passkey_person"],
      [{ tid: A }, "passkey_person"],
      [{ act: { sub: "x", sid: "y" } }, "passkey_person"],
    ] as Array<[Partial<VerifiedClaims>, string]>)
      expect(await refusal(staff.request(at(OPS), claims(OPS, over), ask()))).toBe(why);
    expect(() => assertHardwarePasskey(at(OPS), claims(OPS))).not.toThrow();
  });

  it("lets SQL change nothing that was asked or approved, delete nothing, and extend nothing", async () => {
    const { grant } = await live();
    for (const set of [
      "minutes = 240",
      "reason = 'another reason altogether'",
      "scope_modules = '{docs,pay}'",
      "scope_access = 'read_write'",
      "expires_at = expires_at + interval '1 hour', approved_at = approved_at + interval '1 hour'",
      "state = 'requested', approver_id = null, approver_user_id = null, approved_at = null, expires_at = null, opened_at = null",
    ])
      for (const who of [OPS, ANA])
        expect(
          await refusal(
            kernel.mutate(at(who), async (tx) => {
              await tx.query(`update tenancy.elevation_grant set ${set} where id = $1`, [grant.id]);
            }),
          ),
          set,
        ).toBe("42501");
    await expect(
      db.admin.query("delete from tenancy.elevation_grant where id = $1", [grant.id]),
    ).rejects.toThrow(/never deleted/);
  });
});

describe("PR-EQ-028: working under it", () => {
  it("staff without one neither read nor write in a customer's tenant, and it is ledgered", async () => {
    const bare = withTenant(A, ROLES[OPS], { principal: { id: OPS } });
    expect(await refusal(kernel.read(bare, names))).toBe("elevation_required");
    expect(await refusal(kernel.mutate(bare, write))).toBe("elevation_required");
    expect((await ledger(A, ELEVATION_REFUSED_ACTION)).length).toBeGreaterThanOrEqual(2);
    const member = withTenant(A, ["ORG_ADMIN"]);
    expect((await kernel.read(member, names)).rows).toHaveLength(1);
    expect(await refusal(kernel.mutate(member, write, { action: "pay.run.repair" }))).toBe(
      "elevation_required",
    );
    const plain = new PgKernel({ pool: db.pool, audit: db.audit });
    expect((await plain.read(bare, names)).rows).toHaveLength(1);
  });

  it("reads its tenant's named modules and nothing else", async () => {
    const { context, grant } = await live();
    expect(context).toMatchObject({ tenantId: A, elevationGrantId: grant.id });
    expect((await kernel.read(context, names)).rows.map((r) => r.name)).toEqual(["of A"]);
    expect(await refusal(kernel.read(context, (tx) => tx.query("select * from pay.run")))).toBe(
      "module",
    );
    expect(await refusal(kernel.mutate(context, write))).toBe("write");
    expect(await refusal(kernel.read({ ...context, tenantId: B }, names))).toBe("inactive");
    const other = { ...context, principal: at(ANA).principal };
    expect(await refusal(kernel.read(other, names))).toBe("inactive");
    expect(await ledger(A, "security.staff_elevation.open")).toContainEqual(
      expect.objectContaining({ resource_id: grant.id, actor_id: OPS }),
    );
    expect(await refusal(kernel.read({ ...context, scope: "platform" }, names))).toBe(
      "IPB-SEC-005",
    );
    expect(await refusal(kernel.read({ ...context, breakGlassGrantId: "bgr_x" }, names))).toBe(
      "IPB-SEC-005",
    );
  });

  it("writes only when read-write was asked for and approved", async () => {
    const { context } = await live({
      scope: { tenantId: A, modules: ["docs", "pay"], access: "read_write" },
    });
    await kernel.mutate(context, write);
    await kernel.mutate(context, write, { action: "pay.run.repair" });
    expect((await kernel.read(context, names)).rows.length).toBeGreaterThanOrEqual(3);
  });

  it("does not work before it is opened, and only its own person opens it, with the passkey", async () => {
    const g = await staff.request(at(OPS), claims(OPS), ask());
    expect(await refusal(staff.open(at(OPS), claims(OPS), g.id))).not.toBeNull();
    await staff.approve(at(ANA), claims(ANA), g.id);
    const made = {
      ...withTenant(A, ROLES[OPS], { principal: { id: OPS } }),
      elevationGrantId: g.id,
    };
    expect(await refusal(kernel.read(made, names))).toBe("inactive");
    expect(await refusal(staff.open(at(ANA), claims(ANA), g.id))).toBe("open");
    expect(await refusal(staff.open(at(OPS), claims(OPS, { acr: "aal2" }), g.id))).toBe("passkey");
    expect((await staff.open(at(OPS), claims(OPS), g.id)).grant.openedAt).not.toBeNull();
    expect((await kernel.read(made, names)).rows).not.toHaveLength(0);
  });

  it("ends by itself, or at once when ended, and for a person who is disabled", async () => {
    const one = await live();
    await age(one.grant.id, 61);
    expect(await refusal(kernel.read(one.context, names))).toBe("inactive");
    expect(await refusal(staff.open(at(OPS), claims(OPS), one.grant.id))).not.toBeNull();
    const two = await live();
    await staff.end(at(ANA), two.grant.id);
    expect(await refusal(kernel.read(two.context, names))).toBe("inactive");
    const three = await live();
    await db.admin.query(`update tenancy."user" set status = 'disabled' where id = $1`, [OPS]);
    expect(await refusal(kernel.read(three.context, names))).toBe("inactive");
  });

  it("does not commit or answer when the end comes while a transaction is open", async () => {
    const { context, grant } = await live({
      scope: { tenantId: A, modules: ["docs"], access: "read_write" },
    });
    const count = async () =>
      (await db.admin.query<{ n: number }>("select count(*)::int n from docs.file")).rows[0]?.n;
    const before = await count();
    expect(
      await refusal(
        kernel.mutate(context, async (tx) => {
          await write(tx);
          await staff.end(at(ANA), grant.id);
        }),
      ),
    ).toBe("inactive");
    expect(await count()).toBe(before);
  });

  it("passes the row security lint", async () => {
    const r = await lintRls(db.admin);
    expect(JSON.stringify(r)).not.toMatch(/elevation/);
  });
});
