// OperationsHub PR-OH-23 of 23 Dec 2026 (R1-D-565; tenancy/0044), with RLS on: when emergency access
// ended, who reviewed it, and every request that concerns a tenant.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { BreakGlass, BreakGlassTenantNotices, type BreakGlassScope } from "./breakglass.js";
import { BreakGlassTenantApproval } from "./breakglass-tenant.js";
import { PgKernel } from "./kernel.js";
import { PgOutbox } from "./outbox.js";
import { lintRls } from "./rls-lint/index.js";
import { freshDb, passkeyClaims, type TestDb } from "./__tests__/pg.js";

const actions: string[] = [];
const audit: AuditSink = {
  async record(tx: Tx, e: AuditEntryInput) {
    actions.push(e.action);
    tx.markAudited();
    return { id: "led_x" };
  },
};
const outbox = new PgOutbox();
let db: TestDb;
let kernel: PgKernel;
const platform = (id: string, role: string): KernelContext => ({
  tenantId: "tnt_platform",
  scope: "platform",
  principal: { id, type: "user", roles: [role] },
});
const asker = platform("usr_sa1", "PLT_SUPER_ADMIN");
const officer = platform("usr_so", "PLT_SECURITY_OFFICER");
const owner = (tenantId: string): KernelContext => ({
  tenantId,
  principal: { id: `usr_owner_${tenantId}`, type: "user", roles: ["ORG_OWNER"] },
});
const bg = () => new BreakGlass({ kernel, audit, outbox, product: "OH" });
const ask = async (scope?: BreakGlassScope) =>
  (await bg().request(asker, passkeyClaims(asker), "incident INC-23 on one tenant", 60, scope)).id;
const touch = (tenantId: string, id: string) =>
  kernel.read(
    {
      tenantId,
      breakGlassGrantId: id,
      principal: { id: "usr_sa1", type: "breakglass", roles: ["PLT_SUPER_ADMIN"] },
    },
    async () => 1,
  );
const tenant = () => new BreakGlassTenantApproval({ kernel, audit, product: "OH" });

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool, audit });
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name) values ('tnt_platform', 'PLATFORM', 'Infrabyx'),
       ('tnt_a', 'OH', 'A'), ('tnt_b', 'OH', 'B')`,
  );
});
afterAll(async () => db?.end());

describe("PR-OH-23: how emergency access ended", () => {
  it("is reviewed once, after it ended, by somebody who did not ask for it; the tenant sees it", async () => {
    const id = await ask({ tenantId: "tnt_a" });
    await expect(bg().review(officer, id)).rejects.toThrow(/never approved/);
    await bg().approve(officer, passkeyClaims(officer), id);
    await touch("tnt_a", id);
    await expect(bg().review(officer, id)).rejects.toThrow(/has not ended/);
    const ended = await bg().revoke(officer, id);
    expect(ended.revokedAt).toBeInstanceOf(Date);
    await expect(bg().review(asker, id)).rejects.toMatchObject({ code: "IPB-SEC-009" });
    await expect(bg().review(platform("usr_x", "PLT_SUPPORT"), id)).rejects.toMatchObject({
      code: "IPB-UX-011",
    });
    expect(await bg().review(officer, id)).toMatchObject({ reviewedBy: "usr_so" });
    await expect(bg().review(officer, id)).rejects.toThrow(/already reviewed/);
    expect(actions.filter((a) => a === "security.breakglass.review")).toHaveLength(1);
    const [use] = await new BreakGlassTenantNotices({ kernel, audit, product: "OH" }).list(
      owner("tnt_a"),
    );
    expect(use).toMatchObject({ grantId: id, uses: 1, reviewedBy: "usr_so" });
    expect(use!.revokedAt).toEqual(ended.revokedAt);
    expect(use!.reviewedAt).toBeInstanceOf(Date);
  });

  it("the database holds the same rules", async () => {
    const id = await ask();
    const set = (sql: string) =>
      db.admin.query(`update tenancy.breakglass_grant set ${sql} where id = $1`, [id]);
    await expect(set("reviewed_at = now(), reviewed_by = 'usr_so'")).rejects.toThrow(/review/);
    await bg().approve(officer, passkeyClaims(officer), id);
    await expect(set("reviewed_at = now(), reviewed_by = 'usr_so'")).rejects.toThrow(/review/);
    await set("expires_at = now() - interval '1 second'");
    await expect(set("reviewed_at = now(), reviewed_by = 'usr_sa1'")).rejects.toThrow(/review/);
    await expect(set("reviewed_at = now()")).rejects.toThrow(/review/);
    expect((await bg().review(officer, id)).revokedAt).toBeNull();
  });

  it("a tenant's managers list every request that names it or was used in it, and no other", async () => {
    const waiting = await ask({ tenantId: "tnt_b", modules: ["docs"] });
    const wide = await ask();
    await bg().approve(officer, passkeyClaims(officer), wide);
    await touch("tnt_b", wide);
    const lapsed = await ask({ tenantId: "tnt_b" });
    await bg().approve(officer, passkeyClaims(officer), lapsed);
    await db.admin.query(
      "update tenancy.breakglass_grant set expires_at = now() - interval '1 second' where id = $1",
      [lapsed],
    );
    const b = await tenant().requests(owner("tnt_b"));
    expect(
      b.map((r) => [r.grantId, r.state, r.use?.uses ?? null, r.scope?.access ?? null]),
    ).toEqual([
      [lapsed, "expired", null, "read"],
      [wide, "active", 1, null],
      [waiting, "requested", null, "read"],
    ]);
    expect((await tenant().requests(owner("tnt_a"))).map((r) => r.grantId)).not.toContain(wide);
    expect(await tenant().requests(owner("tnt_b"), { limit: 1 })).toHaveLength(1);
    await expect(tenant().requests(owner("tnt_b"), { limit: 0 })).rejects.toThrow(RangeError);
    await expect(tenant().requests(officer)).rejects.toMatchObject({ code: "IPB-SEC-005" });
    const member = {
      ...owner("tnt_b"),
      principal: { ...owner("tnt_b").principal, roles: ["ORG_MEMBER"] },
    };
    await expect(tenant().requests(member)).rejects.toMatchObject({ code: "IPB-UX-011" });
    const rows = await kernel.read(officer, (tx) =>
      tx.query("select 1 from tenancy.breakglass_tenant_log()"),
    );
    expect(rows.rows).toEqual([]);
    expect(await lintRls(db.admin, { schemas: ["tenancy"] })).toEqual([]);
  });
});
