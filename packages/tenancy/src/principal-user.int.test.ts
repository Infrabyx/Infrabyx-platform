// PR-EQ-010 (R1-D-378): `principalUserId` finds the caller's tenancy.user row by the IdP subject,
// or by a user id the token's `uid` claim already put in the context; never another tenant's user,
// a suspended one, or one for a non-user principal.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { contextFromClaims } from "./context.js";
import { PgKernel } from "./kernel.js";
import { principalUserId } from "./principal-user.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

const ASHA = "usr_01JZ8Q2V7N0000000000000001";
const VIK = "usr_01JZ8Q2V7N0000000000000002";
const GONE = "usr_01JZ8Q2V7N0000000000000003";
let db: TestDb;
let kernel: PgKernel;

const claims = (sub: string, tid = "tnt_a", uid?: string): KernelContext =>
  contextFromClaims({
    sub,
    ...(uid ? { uid } : {}),
    tid,
    typ: "user",
    roles: ["ORG_MEMBER"],
    exp: 2_000_000_000,
    iat: 1_900_000_000,
  });
const lookup = (ctx: KernelContext) => kernel.read(ctx, (tx) => principalUserId(tx));

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'EQ', 'A'), ('tnt_b', 'EQ', 'B')",
  );
  await db.admin.query(
    `insert into tenancy.user (id, idp_subject, status) values
       ($1, 'kc-asha', 'active'), ($2, 'kc-vik', 'active'), ($3, 'kc-gone', 'disabled')`,
    [ASHA, VIK, GONE],
  );
  await db.admin.query(
    `insert into tenancy.membership (tenant_id, user_id) values
       ('tnt_a', $1), ('tnt_b', $2), ('tnt_a', $3)`,
    [ASHA, VIK, GONE],
  );
});
afterAll(async () => db?.end());

describe("@IPB-02-01 principalUserId (PR-EQ-010)", () => {
  it("finds the user by the IdP subject when the token has no uid claim", async () => {
    expect(await lookup(claims("kc-asha"))).toBe(ASHA);
  });
  it("with the uid claim, the principal id already is the user id, and the lookup agrees", async () => {
    const ctx = claims("kc-asha", "tnt_a", ASHA);
    expect(ctx.principal.id).toBe(ASHA);
    expect(await lookup(ctx)).toBe(ASHA);
  });
  it("never finds another tenant's user, a disabled user, or an unknown subject", async () => {
    expect(await lookup(claims("kc-vik"))).toBeNull();
    expect(await lookup(claims("kc-gone"))).toBeNull();
    expect(await lookup(claims("kc-nobody"))).toBeNull();
  });
});
