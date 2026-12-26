// A connection that PostgreSQL ends does not end the process (LawDocs PR-LD-44, Udofin PR-UDF-159;
// R1-D-657). Without the listeners each of these would be an uncaught error, which fails the run.
import { subscribe, unsubscribe } from "node:diagnostics_channel";
import { DB_POOL_CHANNEL, type PoolProblem } from "@infrabyx/contracts/db-pool";
import { PgKernel } from "@infrabyx/tenancy";
import pg from "pg";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

let db: TestDatabase;
let pool: pg.Pool;
let kernel: PgKernel;
let seen: PoolProblem[] = [];
const hear = (m: unknown) => void seen.push(m as PoolProblem);
beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A')",
  );
});
afterAll(async () => db?.end());
beforeEach(() => {
  pool = new pg.Pool({ connectionString: db.url, max: 2 });
  kernel = new PgKernel({ pool });
  seen = [];
  subscribe(DB_POOL_CHANNEL, hear);
});
afterEach(async () => {
  unsubscribe(DB_POOL_CHANNEL, hear);
  await pool.end();
});

const ctx = withTenant("tnt_a");
const pidOf = async (tx: { query: PgQuery }) =>
  (await tx.query<{ pid: number }>("select pg_backend_pid() as pid")).rows[0]!.pid;
type PgQuery = <R>(text: string) => Promise<{ rows: R[] }>;
const kill = (pid: number) => db.admin.query("select pg_terminate_backend($1)", [pid]);
const until = async (ok: () => boolean) => {
  for (let i = 0; i < 200 && !ok(); i++) await new Promise((r) => setTimeout(r, 10));
  expect(ok()).toBe(true);
};
const works = () => kernel.read(ctx, (tx) => pidOf(tx as never));

describe("a database connection that is lost", () => {
  it("between two queries of a transaction: the call fails, the next one works", async () => {
    let pid = 0;
    const failed = kernel.read(ctx, async (tx) => {
      pid = await pidOf(tx as never);
      await kill(pid);
      await until(() => seen.length > 0);
      return pidOf(tx as never);
    });
    await expect(failed).rejects.toThrow();
    expect(seen).toEqual([{ kind: "lent_error", nesting: 0, code: "57P01" }]);
    expect(await works()).not.toBe(pid);
    expect(pool.totalCount).toBe(1);
  });

  it("during a query", async () => {
    const failed = kernel.read(ctx, async (tx) => {
      const pid = await pidOf(tx as never);
      setTimeout(() => void kill(pid), 50);
      await tx.query("select pg_sleep(5)");
    });
    await expect(failed).rejects.toMatchObject({ code: "57P01" });
    await works();
  });

  it("when the code went on without a query: it is not given back to the pool", async () => {
    // The lease alone, because the kernel's own commit would notice.
    const { leaseConnection } = await import("@infrabyx/contracts/db-pool");
    const lease = await leaseConnection(pool);
    await kill(await pidOf(lease.client as never));
    await until(() => seen.length > 0);
    lease.release();
    expect(pool.totalCount).toBe(0);
    expect((lease.client as pg.PoolClient).listenerCount("error")).toBeLessThanOrEqual(1);
  });

  it("while it is idle; and the product's own listener hears it instead of the log", async () => {
    await kill(await works());
    await until(() => seen.length > 0);
    expect(seen).toEqual([{ kind: "idle_error", nesting: 0, code: "57P01" }]);

    const own: unknown[] = [];
    pool.on("error", (e) => own.push((e as { code?: string }).code));
    await kill(await works());
    await until(() => own.length > 0);
    expect(own).toEqual(["57P01"]);
    expect(seen).toHaveLength(1);
  });

  it("while it is idle in the reserve of nested transactions", async () => {
    let inner = 0;
    await kernel.read(ctx, async () => {
      inner = await kernel.read(ctx, (tx) => pidOf(tx as never));
    });
    await kill(inner);
    await until(() => seen.length > 0);
    expect(seen).toEqual([{ kind: "idle_error", nesting: 1, code: "57P01" }]);
    await works();
  });

  it("leaves no listener behind on a connection that is used again and again", async () => {
    for (let i = 0; i < 30; i++) await works();
    const c = await pool.connect();
    expect(c.listenerCount("error")).toBe(0);
    c.release();
  });
});
