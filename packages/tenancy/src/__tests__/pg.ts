// Integration-test database: a fresh database per call on the server named by
// IPB_TEST_PG_URL (CI provides a PostgreSQL 18 service with pgvector). @infrabyx/testing adds Testcontainers.
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { randomBytes, toHex } from "@infrabyx/crypto";
import { asOrdinaryOwner, migrate, type MigrationSource } from "../migrate/index.js";

const pkgRoot = join(fileURLToPath(import.meta.url), "../../..");
export const TENANCY_SOURCE: MigrationSource = {
  name: "@infrabyx/tenancy",
  dir: join(pkgRoot, "migrations"),
};

export interface TestDb {
  url: string;
  pool: pg.Pool;
  /** Superuser client for fixtures and raw inspection (bypasses RLS). */
  admin: pg.Client;
  end(): Promise<void>;
}

export async function freshDb(
  sources: readonly MigrationSource[] = [TENANCY_SOURCE],
): Promise<TestDb> {
  const base = process.env.IPB_TEST_PG_URL;
  if (!base) throw new Error("IPB_TEST_PG_URL is required for integration tests");
  const name = `t_${toHex(randomBytes(6))}`;
  const root = new pg.Client({ connectionString: base });
  await root.connect();
  await root.query(`create database ${name}`);
  const u = new URL(base);
  u.pathname = `/${name}`;
  const url = u.toString();
  const admin = new pg.Client({ connectionString: url });
  await admin.connect();
  // Roles are cluster-wide, and tenancy/0003 grants app_ro a role that 0004 revokes: fresh databases
  // on one server migrate one at a time, so no test sees another database's half-applied grants.
  await root.query("select pg_advisory_lock(hashtext('infrabyx:test-migrate'))");
  try {
    // As on a managed database: whatever needs a superuser's functions fails here first.
    await asOrdinaryOwner(admin, () => migrate({ client: admin, sources }));
  } finally {
    await root.end(); // the session's end releases the lock
  }
  const pool = new pg.Pool({ connectionString: url, max: 25 });
  // As in @infrabyx/testing `startPostgres`: `drop database … with (force)` in `end()` can reach a
  // client whose socket is still closing; the server's 57P01 ("terminating connection due to
  // administrator command") is then expected and must not surface as an unhandled error. Any
  // other error still does.
  let ending = false;
  const tolerateShutdown = (c: pg.Client | pg.PoolClient) =>
    c.on("error", (e: Error & { code?: string }) => {
      if (!(ending && e.code === "57P01")) throw e;
    });
  pool.on("connect", tolerateShutdown);
  pool.on("error", (e: Error & { code?: string }) => {
    if (!(ending && e.code === "57P01")) throw e;
  });
  tolerateShutdown(admin);
  return {
    url,
    pool,
    admin,
    async end() {
      ending = true;
      await pool.end();
      await admin.end();
      const r = new pg.Client({ connectionString: base });
      await r.connect();
      await r.query(`drop database if exists ${name} with (force)`);
      await r.end();
    },
  };
}

/**
 * Hold the lock `freshDb` and `@infrabyx/testing` migrate under, so no fresh test database on this
 * server migrates until the returned client ends: for checks of cluster-wide role grants.
 */
export async function pauseMigrations(): Promise<pg.Client> {
  const base = process.env.IPB_TEST_PG_URL;
  if (!base) throw new Error("IPB_TEST_PG_URL is required for integration tests");
  const root = new pg.Client({ connectionString: base });
  await root.connect();
  await root.query("select pg_advisory_lock(hashtext('infrabyx:test-migrate'))");
  return root;
}

/** Verified claims of the context's own person who has just used a hardware passkey (R1-D-578). */
export const passkeyClaims = (
  ctx: KernelContext,
  over: Partial<VerifiedClaims> = {},
): VerifiedClaims => ({
  sub: ctx.principal.subject ?? ctx.principal.id,
  uid: ctx.principal.id,
  tid: ctx.tenantId,
  typ: "user",
  roles: ctx.principal.roles as VerifiedClaims["roles"],
  acr: "aal3",
  amr: ["pwd", "hwk"],
  auth_time: Math.floor(Date.now() / 1000),
  iat: 1,
  exp: 9_999_999_999,
  ...over,
});
