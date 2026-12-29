// PR-FBX-932 (R1-D-749): a job with a time of day, a switch for each tenant and entity, and a record.
import { afterAll, beforeAll, beforeEach, expect, it } from "vitest";
import { TenantSweep } from "@infrabyx/tenancy";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { ScheduledJobs, type ScheduledJob, type ScheduledRunOf } from "../schedule.js";

let db: TestDatabase;
let clock: number;
let on: Record<string, boolean | string[]>;
let ran: Array<ScheduledRunOf & { tenant: string }>;
let sweeps: number;
beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'FBX', 'A'), ('tnt_b', 'FBX', 'B')",
  );
});
afterAll(async () => db?.end());
beforeEach(async () => {
  await db.admin.query("truncate workflow.scheduled_run");
  on = { tnt_a: true };
  ran = [];
  sweeps = 0;
});

/** The clock of India on 4 January 2027 (a Monday), or another day. */
const at = (time: string, day = "2027-01-04") => {
  clock = Date.parse(`${day}T${time}:00+05:30`);
};
const KEY = "fbx.loans.day_end" as const;
const worker = (over: Partial<ScheduledJob> = {}) => {
  const sweep = new TenantSweep({ kernel: db.kernel, audit: db.audit });
  return new ScheduledJobs({
    kernel: db.kernel,
    audit: db.audit,
    sweep: {
      run: (job) => {
        sweeps += 1;
        return sweep.run(job);
      },
    },
    now: () => clock,
  }).register({
    key: KEY,
    at: "18:30",
    on: async (ctx) => on[ctx.tenantId] ?? false,
    run: async (ctx, of) => {
      expect(ctx.entityId ?? null).toBe(of.entityId);
      ran.push({ ...of, tenant: ctx.tenantId });
      return { loans: 7 };
    },
    ...over,
  });
};
const rows = (tenant = "tnt_a") => worker().runs(withTenant(tenant));
const ago = (what: string) =>
  db.admin.query(`update workflow.scheduled_run set ${what}`).then(
    () => undefined,
    () => undefined,
  );

it("runs once at its time, only where it is on, and leaves a record that a person can read", async () => {
  const w = worker();
  at("18:29");
  expect(await w.tick()).toEqual({ done: 0, failed: 0, failures: [] });
  at("18:30");
  expect((await w.tick()).done).toBe(1);
  at("18:31");
  expect((await w.tick()).done).toBe(0);
  expect(await worker().tick()).toEqual({ done: 0, failed: 0, failures: [] }); // another worker, the same day
  expect(ran).toEqual([
    { day: "2027-01-04", entityId: null, attempt: 1, runId: expect.any(String), tenant: "tnt_a" },
  ]);
  expect(await rows()).toEqual([
    expect.objectContaining({
      job: KEY,
      day: "2027-01-04",
      state: "done",
      counts: { loans: 7 },
      error: null,
    }),
  ]);
  expect(await rows("tnt_b")).toEqual([]);
  const ledger = await db.admin.query(
    "select action from audit.ledger where tenant_id = 'tnt_a' and resource_type = 'workflow.scheduled_run' order by seq",
  );
  expect(ledger.rows.map((r) => r.action)).toEqual([
    "workflow.scheduled_run.start",
    "workflow.scheduled_run.done",
  ]);
});

it("reads the tenants only when something can be due", async () => {
  const w = worker();
  at("09:00");
  await w.tick();
  expect(sweeps).toBe(1); // a new worker looks once: a day may have to be caught up
  at("12:00");
  await w.tick();
  at("18:29");
  await w.tick();
  expect(sweeps).toBe(1);
  at("18:30");
  await w.tick();
  expect(sweeps).toBe(2);
  at("23:59");
  await w.tick();
  expect(sweeps).toBe(2);
  at("18:30", "2027-01-05");
  expect(await w.tick()).toEqual({ done: 1, failed: 0, failures: [] });
});

it("runs for each legal entity that it is on for", async () => {
  on = { tnt_a: ["ent_1", "ent_2"], tnt_b: ["ent_9"] };
  at("19:00");
  expect((await worker().tick()).done).toBe(3);
  expect(ran.map((r) => `${r.tenant} ${r.entityId}`).sort()).toEqual([
    "tnt_a ent_1",
    "tnt_a ent_2",
    "tnt_b ent_9",
  ]);
  // A person sees the workspace's runs and those of the legal entity they work in.
  expect(await rows()).toEqual([]);
  expect(await worker().runs({ ...withTenant("tnt_a"), entityId: "ent_1" })).toMatchObject([
    { entityId: "ent_1", state: "done" },
  ]);
  expect((await worker().tick()).done).toBe(0);
});

it("tries a failed run again after its pause, at most as often as it may, and says which is the last", async () => {
  const w = worker({
    attempts: 2,
    run: async () => {
      throw Object.assign(new Error("a name that must not be kept"), { code: "feed_missing" });
    },
  });
  at("18:30");
  const first = await w.tick();
  expect(first.failures).toEqual([
    {
      job: KEY,
      tenantId: "tnt_a",
      entityId: null,
      day: "2027-01-04",
      error: "feed_missing",
      last: false,
    },
  ]);
  at("18:46");
  expect(await w.tick()).toMatchObject({ done: 0, failed: 0 }); // the pause counts by the database's clock
  await db.admin.query("alter table workflow.scheduled_run disable trigger scheduled_run_guard");
  await ago("ended_at = now() - interval '16 minutes'");
  await db.admin.query("alter table workflow.scheduled_run enable trigger scheduled_run_guard");
  at("19:02");
  expect((await w.tick()).failures).toMatchObject([{ last: true }]);
  at("19:30");
  expect((await w.tick()).failed).toBe(0);
  const all = await rows();
  expect(all.map((r) => [r.attempt, r.state, r.error])).toEqual([
    [2, "failed", "feed_missing"],
    [1, "failed", "feed_missing"],
  ]);
  expect(JSON.stringify(all)).not.toContain("a name that must not be kept");
});

it("two workers at once run it once, and a run whose worker stopped is lost and taken up", async () => {
  at("18:30");
  let go = () => {};
  const wait = new Promise<void>((r) => (go = r));
  const slow = worker({
    run: async () => {
      await wait;
      return { loans: 1 };
    },
  });
  const running = slow.tick();
  await expect.poll(async () => (await rows()).length).toBe(1);
  expect(await worker().tick()).toEqual({ done: 0, failed: 0, failures: [] });
  expect(ran).toEqual([]);
  await ago("lease_until = now() - interval '1 second'");
  expect((await worker().tick()).done).toBe(1);
  go();
  await running; // it ends too late: its row stays lost
  expect((await rows()).map((r) => [r.attempt, r.state])).toEqual([
    [2, "done"],
    [1, "lost"],
  ]);
});

it("asks the calendar: a day off leaves no record, and a calendar that fails is a failed run", async () => {
  at("18:30");
  expect((await worker({ runsOn: async () => false }).tick()).done).toBe(0);
  expect(await rows()).toEqual([]);
  const w = worker({
    runsOn: async () => {
      throw Object.assign(new Error("x"), { code: "calendar_year_missing" });
    },
  });
  expect((await w.tick()).failures).toMatchObject([{ error: "calendar_year_missing" }]);
  expect(ran).toEqual([]);
});

it("catches up a day that no worker ran, but no day before the job was turned on", async () => {
  at("10:00");
  await worker().tick();
  expect(ran).toEqual([]);
  at("18:30");
  await worker().tick();
  at("10:00", "2027-01-06");
  await worker().tick();
  expect(ran.map((r) => r.day)).toEqual(["2027-01-04", "2027-01-05"]);
});

it("refuses a wrong registration and an answer that is not made of numbers", async () => {
  for (const wrong of [
    { key: "dayend" as never },
    { at: "24:00" },
    { at: "7:30" },
    { attempts: 0 },
    { leaseMinutes: 0 },
    { catchUpDays: 8 },
    { timeZone: "Asia/Nowhere" },
  ])
    expect(() => worker(wrong)).toThrow(RangeError);
  expect(() =>
    worker().register({ key: KEY, at: "10:00", on: async () => true, run: async () => {} }),
  ).toThrow("registered twice");
  at("18:30");
  const w = worker({ run: async () => ({ name: "Asha" }) as never });
  expect((await w.tick()).failures).toMatchObject([{ error: "counts_invalid" }]);
});

it("the database keeps a finished run as it is, and each workspace to itself", async () => {
  at("18:30");
  await worker().tick();
  const change = (tenant: string) =>
    db.kernel.mutate(
      withTenant(tenant),
      async (tx) => {
        await db.audit.record(tx, { action: "test.change", resourceType: "t", resourceId: "t" });
        return (await tx.query("update workflow.scheduled_run set state = 'failed', error = 'x'"))
          .rowCount;
      },
      { action: "test.change" },
    );
  await expect(change("tnt_a")).rejects.toThrow("is not changed");
  expect(await change("tnt_b")).toBe(0);
});
