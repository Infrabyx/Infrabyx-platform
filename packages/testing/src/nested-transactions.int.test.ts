// LDC-84 (R1-D-609) on PostgreSQL: requests that read a setting, count a rate limit or write a
// security event inside their own transaction never wait for each other, on a pool of two.
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { PgSecurityEvents } from "@infrabyx/audit";
import { PgSettingsStore, SettingsService, defaultRegistry } from "@infrabyx/config/settings";
import { localBlindIndexRoot } from "@infrabyx/crypto";
import { PgKernel, RateLimiter } from "@infrabyx/tenancy";
import { withTenant } from "./context.js";
import { nestedTransactionContractCases } from "./nested-transactions.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const MAX = 2;
const ctx = withTenant("tnt_a", ["ORG_ADMIN"]);
let db: TestDatabase;
const pools: pg.Pool[] = [];
const open = () => {
  const pool = new pg.Pool({ connectionString: db.url, max: MAX });
  pools.push(pool);
  return pool;
};
const settingsOn = (kernel: PgKernel) =>
  new SettingsService({
    store: new PgSettingsStore(),
    kernel,
    audit: db.audit,
    product: "LDC",
    registry: defaultRegistry,
  });
const cases = (nested: () => Promise<unknown>) =>
  nestedTransactionContractCases({ poolMax: MAX, ctx, nested });

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LDC', 'A')",
  );
});
afterAll(async () => {
  await Promise.all(pools.map((p) => p.end()));
  await db?.end();
});

describe("transactions inside transactions (LDC-84)", () => {
  it("the fault: without a reserve they wait for each other, and now end with a clear error", async () => {
    const pool = open();
    // A pool the kernel cannot open again: only its `connect`.
    const kernel = new PgKernel({
      pool: { connect: () => pool.connect() },
      connections: { connectTimeoutMs: 700 },
    });
    const settings = settingsOn(kernel);
    const [first] = cases(() => settings.get(ctx, "ux.density"));
    await expect(first!.run(kernel)).rejects.toMatchObject({ code: "IPB-DB-003" });
    // The process goes on: the connections came back.
    await expect(settings.get(ctx, "ux.density")).resolves.toBeDefined();
  });

  it("answers every request, and opens no more connections than it says", async () => {
    const pool = open();
    const kernel = new PgKernel({ pool });
    const settings = settingsOn(kernel);
    let most = 0;
    const watch = async () => {
      const r = await db.admin.query<{ n: number }>(
        `select count(*)::int as n from pg_stat_activity
          where datname = current_database() and application_name = 'nested'`,
      );
      most = Math.max(most, r.rows[0]!.n);
    };
    pool.options.application_name = "nested";
    for (const c of cases(async () => {
      await watch();
      return settings.get(ctx, "ux.density");
    }))
      await c.run(kernel);
    // Two of the pool, and one at each of the two levels.
    expect(most).toBeGreaterThan(1);
    expect(most).toBeLessThanOrEqual(4);
    expect(pool.idleCount).toBe(pool.totalCount);
  });

  it("holds for the rate limiter and the security events, which open their own transactions", async () => {
    const pool = open();
    const kernel = new PgKernel({ pool });
    const limiter = new RateLimiter({ pool, root: localBlindIndexRoot(), product: "LDC" });
    const events = new PgSecurityEvents({ pool });
    for (const nested of [
      () => limiter.hit(ctx, "nested", "k", { limit: 1000, windowSeconds: 60 }),
      () =>
        events.record(ctx, {
          kind: "rules.reveal.refused",
          resourceType: "test",
          resourceId: "nested",
          detail: {},
        }),
    ])
      for (const c of cases(nested)) await c.run(kernel);
  });

  it("fails when it is told a smaller pool than the kernel has", async () => {
    const kernel = new PgKernel({ pool: open() });
    const [first] = nestedTransactionContractCases({
      poolMax: MAX - 1,
      ctx,
      nested: () => Promise.resolve(),
    });
    await expect(first!.run(kernel)).rejects.toThrow("below the `max`");
  });

  it("answers changes that read again while they are open", async () => {
    const pool = open();
    const kernel = new PgKernel({ pool });
    const settings = settingsOn(kernel);
    const done = await Promise.all(
      Array.from({ length: 12 }, (_, i) =>
        kernel.mutate(ctx, async (tx) => {
          await db.audit.record(tx, {
            action: "test.nested",
            resourceType: "test",
            resourceId: `n${i}`,
          });
          await settings.get(ctx, "ux.density");
          return i;
        }),
      ),
    );
    expect(done).toHaveLength(12);
  });
});
