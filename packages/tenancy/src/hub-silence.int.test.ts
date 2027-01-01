// The Operations Hub does not answer (PR-124; R1-D-836; tenancy/0072), on PostgreSQL with RLS on: the
// product's own staff are told after the days of the setting, a licence stays as it is.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { AuditEntryInput, AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { PLATFORM_TENANT_ID } from "./context.js";
import { HUB_SILENCE_SETTING, HubSilence, type HubSilent } from "./hub-silence.js";
import { PgKernel } from "./kernel.js";
import { TENANCY_SOURCE, freshDb, type TestDb } from "./__tests__/pg.js";

const entries: AuditEntryInput[] = [];
const audit: AuditSink = {
  async record(tx: Tx, e: AuditEntryInput) {
    entries.push(e);
    tx.markAudited();
    return { id: "led_x" };
  },
};
const platform: KernelContext = {
  tenantId: PLATFORM_TENANT_ID,
  scope: "platform",
  principal: { id: "svc_hub", type: "service", roles: ["PLT_SUPER_ADMIN"] },
};
let db: TestDb;
let days: unknown;
let told: HubSilent[];
let job: HubSilence;
/** Moves every time of the line back, as if so many days had passed. */
const pass = (n: number) =>
  db.admin.query(
    `update tenancy.hub_contact set watched_since = watched_since - make_interval(days => $1),
       answered_at = answered_at - make_interval(days => $1), told_at = told_at - make_interval(days => $1)`,
    [n],
  );

beforeAll(async () => {
  db = await freshDb([TENANCY_SOURCE]);
});
afterAll(() => db.end());
beforeEach(async () => {
  await db.admin.query("delete from tenancy.hub_contact");
  entries.length = 0;
  told = [];
  days = 7;
  job = new HubSilence({
    kernel: new PgKernel({ pool: db.pool }),
    audit,
    settings: {
      get: async (_c: unknown, key: string) => (key === HUB_SILENCE_SETTING ? days : null) as never,
    },
    onSilent: async (_tx, s) => {
      told.push(s);
    },
  });
});

describe("HubSilence (PR-124)", () => {
  it("tells the staff after seven days without an answer, and not before", async () => {
    expect(await job.answered(platform)).toBe(true);
    await pass(6);
    expect(await job.tell(platform)).toBe(false);
    await pass(1);
    expect(await job.tell(platform)).toBe(true);
    expect(told).toHaveLength(1);
    expect(told[0]).toMatchObject({ days: 7, answeredAt: expect.any(String) });
    expect(entries.map((e) => e.action)).toEqual(["tenancy.hub.answered", "tenancy.hub.silent"]);
  });

  it("does not repeat it every day, but after as many days more", async () => {
    await job.answered(platform);
    await pass(7);
    await job.tell(platform);
    await pass(1);
    expect(await job.tell(platform)).toBe(false);
    await pass(6);
    expect(await job.tell(platform)).toBe(true);
    expect(told).toHaveLength(2);
  });

  it("begins anew when the Hub answers", async () => {
    await job.answered(platform);
    await pass(8);
    await job.tell(platform);
    expect(await job.answered(platform)).toBe(true);
    await pass(6);
    expect(await job.tell(platform)).toBe(false);
    await pass(1);
    expect(await job.tell(platform)).toBe(true);
  });

  it("writes an answer once an hour at most", async () => {
    expect(await job.answered(platform)).toBe(true);
    expect(await job.answered(platform)).toBe(false);
    expect(entries).toHaveLength(1);
  });

  it("counts from its first run where the Hub never answered", async () => {
    expect(await job.tell(platform)).toBe(false);
    expect(await job.tell(platform)).toBe(false);
    await pass(7);
    expect(await job.tell(platform)).toBe(true);
    expect(told[0]!.answeredAt).toBeNull();
  });

  it("follows the setting, and refuses one outside 1 to 30", async () => {
    days = 1;
    await job.answered(platform);
    await pass(1);
    expect(await job.tell(platform)).toBe(true);
    for (const wrong of [0, 31, 1.5, null]) {
      days = wrong;
      await expect(job.tell(platform)).rejects.toThrow(/1 to 30/);
    }
  });

  it("tells again on the next run when telling failed", async () => {
    await job.answered(platform);
    await pass(7);
    const failing = new HubSilence({
      ...(job as unknown as { o: ConstructorParameters<typeof HubSilence>[0] }).o,
      onSilent: async () => {
        throw new Error("no mail");
      },
    });
    await expect(failing.tell(platform)).rejects.toThrow("no mail");
    expect(await job.tell(platform)).toBe(true);
  });

  it("two workers at the same time tell the staff once", async () => {
    await job.answered(platform);
    await pass(7);
    const r = await Promise.all([job.tell(platform), job.tell(platform)]);
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(told).toHaveLength(1);
  });

  it("is for the platform alone, in the code and in PostgreSQL", async () => {
    const tenant: KernelContext = { ...platform, tenantId: "tnt_01JABCDEFGHJKMNPQRSTVWXYZ0" };
    delete (tenant as { scope?: unknown }).scope;
    await expect(job.tell(tenant)).rejects.toMatchObject({ code: "IPB-SEC-005" });
    await expect(job.answered(tenant)).rejects.toMatchObject({ code: "IPB-SEC-005" });
    await job.answered(platform);
    const seen = await new PgKernel({ pool: db.pool }).read(
      { ...tenant, tenantId: PLATFORM_TENANT_ID },
      async (tx) => (await tx.query("select 1 from tenancy.hub_contact")).rows.length,
    );
    expect(seen).toBe(0);
  });
});
