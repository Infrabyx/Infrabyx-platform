// PR-FBX-919 (R1-D-748): the clean-ups of short-lived records leave what a legal hold keeps.
import { afterAll, beforeAll, expect, it } from "vitest";
import { ulid } from "@infrabyx/crypto";
import type { LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { PgIdempotencyStore } from "../core/idempotency.js";
import { deleteExpired } from "../core/expired.js";
import { PgBankAccountVerifyStore } from "../kyc/bank-account.js";
import { PgCustomerAuthStore } from "../identity/customer.js";

let db: TestDatabase;
const T = "tnt_a";
const H = "a".repeat(64);
beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A')",
  );
});
afterAll(async () => db?.end());

const hold =
  (ids: readonly string[], people: readonly string[] = []): LegalHoldCheck =>
  async (q) =>
    q.records
      .filter((r) => ids.includes(r.id) || r.subjectRefs.some((s) => people.includes(s)))
      .map((r) => r.id);
const count = async (table: string) =>
  Number(
    (await db.admin.query(`select count(*) n from ${table} where tenant_id = $1`, [T])).rows[0].n,
  );
async function idempotency(n: number): Promise<string[]> {
  const ids = Array.from({ length: n }, () => `idm_${ulid()}`);
  for (const [i, id] of ids.entries())
    await db.admin.query(
      `insert into connectors.idempotency_record
         (id, tenant_id, port, adapter, operation, key_hash, request_hash, data_class, money, status, expires_at)
       values ($1, $2, 'EMAIL', 'fake', 'send', $3, $4, 'INTERNAL', false, 'succeeded', now() - interval '1 hour')`,
      [id, T, (i + 1).toString(16).padStart(64, "0"), H],
    );
  return ids;
}

it("a held record of the outbound log stays, its neighbours go", async () => {
  const ids = await idempotency(3);
  const make = (legalHoldCheck?: LegalHoldCheck) =>
    new PgIdempotencyStore({
      kernel: db.kernel,
      audit: db.audit,
      context: () => withTenant(T),
      ...(legalHoldCheck ? { legalHoldCheck } : {}),
    });
  expect(await make(hold([ids[1]!])).purgeExpired()).toBe(2);
  expect(await count("connectors.idempotency_record")).toBe(1);
  // Without a check nothing changes, and the row goes once the hold is lifted.
  expect(await make().purgeExpired()).toBe(1);
});

it("a check that fails deletes nothing", async () => {
  await idempotency(2);
  const s = new PgIdempotencyStore({
    kernel: db.kernel,
    audit: db.audit,
    context: () => withTenant(T),
    legalHoldCheck: async () => Promise.reject(new Error("register away")),
  });
  await expect(s.purgeExpired()).rejects.toThrow("register away");
  expect(await count("connectors.idempotency_record")).toBe(2);
  await db.admin.query("delete from connectors.idempotency_record");
});

it("more held rows than one batch do not stop the rows behind them", async () => {
  await db.admin.query(
    `insert into connectors.kyc_bank_account_verify
       (id, tenant_id, adapter, key_hash, request_hash, mode, state, expires_at)
     select 'kba_01KD' || lpad(g::text, 22, '0'), $1, 'fake', lpad(to_hex(g), 64, '0'), $2, 'pennyless', 'pending',
            now() - make_interval(secs => 5000 - g)
       from generate_series(1, 1500) g`,
    [T, H],
  );
  const kept = Array.from({ length: 1200 }, (_, i) => `kba_01KD${String(i + 1).padStart(22, "0")}`);
  const s = new PgBankAccountVerifyStore({
    kernel: db.kernel,
    audit: db.audit,
    context: (t) => withTenant(t),
    legalHoldCheck: hold(kept),
  });
  expect(await s.purgeExpired(T)).toBe(300);
  expect(await count("connectors.kyc_bank_account_verify")).toBe(1200);
});

it("each table of the clean-ups takes the question", async () => {
  for (const table of [
    "connectors.statement_analysis",
    "connectors.kyc_aadhaar_otp_verify",
    "connectors.kyc_digilocker_pull",
    "connectors.kyc_score_check",
  ] as const)
    expect(
      await db.kernel.mutate(
        withTenant(T),
        async (tx) => {
          const r = await deleteExpired(tx, T, table, hold([]));
          await db.audit.record(tx, { action: "test.purge", resourceType: table, resourceId: T });
          return r;
        },
        { action: "test.purge" },
      ),
    ).toEqual({ deleted: 0, held: 0 });
});

it("sign-in rows: the devices, keys and requests of a held person stay", async () => {
  const jkt = (c: string) => c.repeat(43);
  for (const [u, c] of [
    ["usr_held", "h"],
    ["usr_free", "f"],
  ] as const) {
    await db.admin.query(
      `insert into connectors.customer_device
         (id, tenant_id, user_id, jkt, idp_session, refresh_hash, last_used_at)
       values ($1, $2, $3, $4, 's', $5, now() - interval '400 days')`,
      [`dev_${ulid()}`, T, u, jkt(c), (c === "h" ? "b" : "c").repeat(64)],
    );
    await db.admin.query(
      "insert into connectors.customer_known_key (tenant_id, user_id, jkt, signed_out_at) values ($1, $2, $3, now() - interval '400 days')",
      [T, u, jkt(c)],
    );
    await db.admin.query("alter table connectors.customer_factor_reset disable trigger user");
    await db.admin.query(
      `insert into connectors.customer_factor_reset
         (id, tenant_id, user_id, jkt, requested_at, expires_at)
       values ($1, $2, $3, $4, now() - interval '400 days', now() - interval '399 days')`,
      [c.repeat(22), T, u, jkt(c)],
    );
    await db.admin.query("alter table connectors.customer_factor_reset enable trigger user");
  }
  const store = new PgCustomerAuthStore({
    kernel: db.kernel,
    audit: db.audit,
    context: (t) => withTenant(t),
    legalHoldCheck: hold([], ["usr_held"]),
  });
  const before = Date.now() - 100 * 86_400_000;
  const cut = {
    challengesExpiredBefore: before,
    devicesUnusedSince: before,
    guardsEndedBefore: before,
    sendWindowMs: 1000,
    lockoutMs: 1000,
    keysSignedOutBefore: before,
    resetsEndedBefore: before,
  };
  expect(await store.purge(T, cut, 500)).toMatchObject({ devices: 1, keys: 1, resets: 1 });
  expect(await store.purge(T, cut, 500)).toMatchObject({ devices: 0, keys: 0, resets: 0 });
  for (const t of ["customer_device", "customer_known_key", "customer_factor_reset"])
    expect(
      (await db.admin.query(`select user_id from connectors.${t} where tenant_id = $1`, [T])).rows,
    ).toEqual([{ user_id: "usr_held" }]);
});

it("PR-UDF-181: the record of a held person's code stays once a product keeps such records", async () => {
  const add = (id: string, user: string) =>
    db.admin.query(
      `insert into connectors.customer_otp_challenge
         (id, tenant_id, user_id, channel, jkt, idp_ref, expires_at)
       values ($1, $2, $3, 'sms', $4, '{"code":"x"}', now() - interval '401 days')`,
      [id.repeat(22), T, user, "k".repeat(43)],
    );
  await add("1", "usr_held");
  await add("2", "factor:usr_held");
  await add("3", "usr_free");
  const asked: string[] = [];
  const check = hold([], ["usr_held"]);
  const store = new PgCustomerAuthStore({
    kernel: db.kernel,
    audit: db.audit,
    context: (t) => withTenant(t),
    legalHoldCheck: (q, tx) => {
      asked.push(q.resourceType);
      return check(q, tx);
    },
  });
  const day = 86_400_000;
  const cut = {
    challengesExpiredBefore: Date.now() - 400 * day,
    devicesUnusedSince: 0,
    guardsEndedBefore: 0,
    sendWindowMs: 1000,
    lockoutMs: 1000,
  };
  const left = async () =>
    (
      await db.admin.query<{ user_id: string; idp_ref: unknown }>(
        "select user_id, idp_ref from connectors.customer_otp_challenge where tenant_id = $1 order by id",
        [T],
      )
    ).rows;
  const long = { ...cut, challengesClearedBefore: Date.now() - 30 * day };
  // The hold keeps the record; what the check of the code needed goes all the same.
  expect(await store.purge(T, long, 500)).toMatchObject({ challenges: 1, cleared: 2 });
  expect(await store.purge(T, long, 500)).toMatchObject({ challenges: 0 });
  expect(await left()).toEqual([
    { user_id: "usr_held", idp_ref: {} },
    { user_id: "factor:usr_held", idp_ref: {} },
  ]);
  expect(asked).toContain("connectors.customer_otp_challenge");
  // Without the longer time a code is no record: nobody is asked, and it goes as before.
  asked.length = 0;
  expect(await store.purge(T, cut, 500)).toMatchObject({ challenges: 2 });
  expect(asked).not.toContain("connectors.customer_otp_challenge");
});
