// PgCustomerAuthStore on PostgreSQL 18 with every platform migration applied (R1-D-19): the guard,
// challenges and devices are tenant-scoped under forced RLS, every mutation has a ledger entry,
// the guard schedule holds across store instances (replicas), a refresh hash rotates once, and a
// revoked device is refused by another replica within one cache refresh. The verified email
// (connectors/0015) is deleted only at account closure or on erasure (connectors/0016; R1-D-235).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AdapterDescriptor, DpopTarget, PortHealth } from "@infrabyx/contracts";
import type { LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import {
  canonicalDigest,
  MemoryReplayStore,
  newId,
  randomBytes,
  sha256Hex,
  toBase64Url,
} from "@infrabyx/crypto";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { MemoryRevocationStore, type TokenVerifier } from "../identity/common.js";
import {
  CUSTOMER_STEP_UP_ACTION,
  CustomerIdentityBase,
  customerIdentitySettings,
  PgCustomerAuthStore,
  reserveEverywhere,
  type ChallengeRecord,
} from "../identity/customer.js";
import { CustomerSignInRetention } from "../identity/customer-retention.js";
import { LockedSignInRecords } from "../identity/locked-records.js";
import { capturingSender } from "../identity/__tests__/dpop-device.js";
import { guardCases } from "../identity/__tests__/guard.cases.js";

let db: TestDatabase;
beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B')",
  );
});
afterAll(async () => db?.end());

const s = customerIdentitySettings();
const store = (now: () => number = Date.now) =>
  new PgCustomerAuthStore({
    kernel: db.kernel,
    audit: db.audit,
    context: (t) => withTenant(t),
    now,
  });
const JKT = "a".repeat(43);
const challenge = (over: Partial<ChallengeRecord> = {}): ChallengeRecord => ({
  id: toBase64Url(randomBytes(16)),
  tenantId: "tnt_a",
  userId: "kc-user-1",
  channel: "sms",
  jkt: JKT,
  idpRef: { challenge: "c".repeat(22), username: "cus0" },
  attempts: 0,
  expiresAt: Date.now() + 300_000,
  ...over,
});

describe("PR-LD-18 the account's limits by who asks: PgCustomerAuthStore", () => {
  guardCases(
    () => store(),
    () => newId("dev"),
  );
});

describe("#357 one address over all workspaces: PgCustomerAuthStore", () => {
  const address = "+919800000357";
  const many = (use: "login" | "named", n: number) =>
    Promise.allSettled(
      Array.from({ length: n }, () => reserveEverywhere(store(), use, address, s, Date.now())),
    );

  it("holds for requests at the same moment, and keeps nothing of the address in the ledger", async () => {
    const [login, named] = await Promise.all([many("login", 36), many("named", 14)]);
    expect(login.filter((r) => r.status === "fulfilled")).toHaveLength(30);
    expect(named.filter((r) => r.status === "fulfilled")).toHaveLength(10);
    for (const r of [...login, ...named])
      if (r.status === "rejected")
        expect(r.reason).toMatchObject({ code: "IPB-SEC-019", meta: { reason: "max_sends" } });
    const guards = await db.admin.query<{ h: string }>(
      "select account_hash as h from connectors.customer_otp_guard where tenant_id = $1",
      [PLATFORM_TENANT_ID],
    );
    expect(guards.rows.length).toBeGreaterThanOrEqual(2);
    const ledger = await db.admin.query<{ j: string }>(
      `select row_to_json(l)::text as j from audit.ledger l
        where tenant_id = $1 and action = 'identity.customer.otp.reserve'`,
      [PLATFORM_TENANT_ID],
    );
    expect(ledger.rows.length).toBeGreaterThanOrEqual(50);
    for (const { j } of ledger.rows) {
      expect(j).not.toContain("9800000357");
      for (const { h } of guards.rows) expect(j).not.toContain(h);
    }
  });
});

describe("PR-EQ-064 a count of an address or a visitor in the ledger", () => {
  it.each([
    ["contact-to:", "named_address"],
    ["login-to:", "named_address"],
    ["passkey-from:", "passkey_start"],
  ])("%s says what was counted and keeps no hash of it", async (prefix, says) => {
    const of = `${prefix}${sha256Hex("+919800000064")}`;
    const before = await db.admin.query("select id from audit.ledger");
    await store().reserveSend("tnt_a", of, s, Date.now());
    const now = await db.admin.query<{ resource_id: string; j: string }>(
      "select resource_id, row_to_json(l)::text as j from audit.ledger l where id <> all($1)",
      [before.rows.map((r: { id: string }) => r.id)],
    );
    expect(now.rows.map((r) => r.resource_id)).toEqual([says]);
    expect(now.rows[0]!.j).not.toContain(sha256Hex(`customer:${of}`));
  });
});

describe("PgCustomerAuthStore (connectors/0004)", () => {
  it("the send guard holds across replicas: one code per interval, then the window", async () => {
    const t0 = Date.now();
    const a = store();
    const b = store();
    await a.reserveSend("tnt_a", "kc-guard-1", s, t0);
    await expect(b.reserveSend("tnt_a", "kc-guard-1", s, t0 + 1000)).rejects.toMatchObject({
      code: "IPB-SEC-019",
      meta: { reason: "resend_interval" },
    });
    // Another tenant is another account.
    await b.reserveSend("tnt_b", "kc-guard-1", s, t0 + 1000);
  });

  it("attempts count per code; failures lock the account; a success clears them", async () => {
    const st = store();
    const t0 = Date.now();
    const c = challenge({ userId: "kc-lock-1" });
    await st.saveChallenge(c);
    for (let f = 1; f <= 5; f++) {
      const got = await st.attempt("tnt_a", c.id, s, t0);
      expect(got.attempts).toBe(f);
      await st.settle("tnt_a", c.id, false, s, t0);
    }
    // The code is out of tries (and consumed); the account is backing off.
    await expect(st.attempt("tnt_a", c.id, s, t0)).rejects.toMatchObject({ code: "IPB-IDN-001" });
    const c2 = challenge({ userId: "kc-lock-1" });
    await st.saveChallenge(c2);
    await expect(st.attempt("tnt_a", c2.id, s, t0 + 1000)).rejects.toMatchObject({
      code: "IPB-SEC-019",
      meta: { reason: "backoff" },
    });
    await st.attempt("tnt_a", c2.id, s, t0 + 31_000);
    await st.settle("tnt_a", c2.id, true, s, t0 + 31_000);
    const g = await db.admin.query<{ failures: number }>(
      "select failures from connectors.customer_otp_guard where tenant_id = 'tnt_a' and failures = 0",
    );
    expect(g.rows.length).toBeGreaterThan(0);
    await expect(st.attempt("tnt_a", c2.id, s, t0 + 32_000)).rejects.toMatchObject({
      meta: { reason: "challenge" },
    });
    // Under RLS another tenant sees nothing.
    expect(await st.getChallenge("tnt_b", c2.id)).toBeUndefined();
  });

  it("devices: the refresh hash rotates once; a revoked device is refused by another replica within 15 s", async () => {
    let t = Date.now();
    const writer = store();
    const reader = store(() => t);
    const id = newId("dev");
    await writer.createDevice({
      id,
      tenantId: "tnt_a",
      userId: "kc-dev-1",
      jkt: JKT,
      idpSession: "sess-1",
      refreshHash: "1".repeat(64),
      label: "phone",
      createdAt: t,
      lastUsedAt: t,
    });
    expect((await writer.deviceByRefresh("tnt_a", "1".repeat(64)))?.id).toBe(id);
    expect(await writer.rotateRefresh("tnt_a", id, "1".repeat(64), "2".repeat(64), t)).toBe(true);
    expect(await writer.rotateRefresh("tnt_a", id, "1".repeat(64), "3".repeat(64), t)).toBe(false);
    expect((await reader.activeDevice("tnt_a", "kc-dev-1", JKT))?.id).toBe(id);
    await writer.revokeDevice("tnt_a", id, "sign_out", t);
    t += 14_000;
    expect((await reader.activeDevice("tnt_a", "kc-dev-1", JKT))?.id).toBe(id);
    t += 1_001;
    expect(await reader.activeDevice("tnt_a", "kc-dev-1", JKT)).toBeUndefined();
    expect(await writer.rotateRefresh("tnt_a", id, "2".repeat(64), "4".repeat(64), t)).toBe(false);
    expect((await writer.listDevices("tnt_a", "kc-dev-1"))[0]).toMatchObject({
      revokedReason: "sign_out",
    });
    expect(await writer.listDevices("tnt_b", "kc-dev-1")).toEqual([]);
  });

  it("every mutation is ledgered; only app_rw may delete, under the retention floors; RLS is forced", async () => {
    const actions = (
      await db.admin.query<{ action: string }>(
        "select distinct action from audit.ledger where action like 'identity.customer.%' order by action",
      )
    ).rows.map((r) => r.action);
    expect(actions).toEqual(
      expect.arrayContaining([
        "identity.customer.challenge.attempt",
        "identity.customer.challenge.create",
        "identity.customer.challenge.failed",
        "identity.customer.challenge.verified",
        "identity.customer.device.create",
        "identity.customer.device.refresh",
        "identity.customer.device.revoke",
        "identity.customer.otp.reserve",
      ]),
    );
    const grants = await db.admin.query<{ n: string }>(
      `select grantee || ':' || table_name as n from information_schema.role_table_grants
        where table_schema = 'connectors' and table_name like 'customer_%' and privilege_type = 'DELETE'
          and grantee in ('app_rw', 'app_ro') order by 1`,
    );
    expect(grants.rows.map((r) => r.n)).toEqual([
      "app_rw:customer_account_erasure",
      "app_rw:customer_device",
      "app_rw:customer_factor_reset",
      "app_rw:customer_known_key",
      "app_rw:customer_otp_challenge",
      "app_rw:customer_otp_guard",
      "app_rw:customer_second_login",
      "app_rw:customer_sign_in_locked",
      "app_rw:customer_unused_account",
      "app_rw:customer_verified_email",
    ]);
    const floors = await db.admin.query<{ tablename: string; permissive: string; cmd: string }>(
      `select tablename, permissive, cmd from pg_policies
        where schemaname = 'connectors' and policyname like 'customer_%_delete_retention' order by 1`,
    );
    expect(floors.rows).toEqual(
      [
        "customer_device",
        "customer_factor_reset",
        "customer_otp_challenge",
        "customer_otp_guard",
      ].map((tablename) => ({
        tablename,
        permissive: "RESTRICTIVE",
        cmd: "DELETE",
      })),
    );
    const rls = await db.admin.query<{ relname: string; relforcerowsecurity: boolean }>(
      "select relname, relforcerowsecurity from pg_class where relname like 'customer_%' and relkind = 'r' order by relname",
    );
    expect(rls.rows).toEqual([
      { relname: "customer_account_erasure", relforcerowsecurity: true },
      { relname: "customer_device", relforcerowsecurity: true },
      { relname: "customer_factor_reset", relforcerowsecurity: true },
      { relname: "customer_known_key", relforcerowsecurity: true },
      { relname: "customer_otp_challenge", relforcerowsecurity: true },
      { relname: "customer_otp_guard", relforcerowsecurity: true },
      { relname: "customer_second_login", relforcerowsecurity: true },
      { relname: "customer_sign_in_locked", relforcerowsecurity: true },
      { relname: "customer_unused_account", relforcerowsecurity: true },
      { relname: "customer_verified_email", relforcerowsecurity: true },
    ]);
  });
});

describe("the verified email of a customer account (connectors/0015; PR-UDF-055, R1-D-224)", () => {
  it("records, replaces and reads the address under RLS, ledgered without it; delete only from 0016", async () => {
    const st = store();
    const t0 = Date.parse("2026-11-20T06:00:00Z");
    expect(await st.verifiedEmail("tnt_a", "kc-mail-1")).toBeUndefined();
    await st.saveVerifiedEmail("tnt_a", "kc-mail-1", "asha.rao@mail.example", t0);
    expect(await st.verifiedEmail("tnt_a", "kc-mail-1")).toEqual({
      email: "asha.rao@mail.example",
      verifiedAt: t0,
    });
    await st.saveVerifiedEmail("tnt_a", "kc-mail-1", "asha@new.example", t0 + 1000);
    expect(await st.verifiedEmail("tnt_a", "kc-mail-1")).toEqual({
      email: "asha@new.example",
      verifiedAt: t0 + 1000,
    });
    // Another tenant sees nothing, even for the same account id.
    expect(await st.verifiedEmail("tnt_b", "kc-mail-1")).toBeUndefined();
    const rows = (
      await db.admin.query(
        "select * from audit.ledger where action = 'identity.customer.email.verify' and resource_id = $1",
        [sha256Hex("customer:kc-mail-1")],
      )
    ).rows;
    expect(rows).toHaveLength(2);
    expect(JSON.stringify(rows)).not.toContain("example");
    const grants = await db.admin.query<{ p: string }>(
      `select grantee || ':' || privilege_type as p from information_schema.role_table_grants
        where table_schema = 'connectors' and table_name = 'customer_verified_email'
          and grantee in ('app_rw', 'app_ro') order by 1`,
    );
    expect(grants.rows.map((r) => r.p)).toEqual([
      "app_ro:SELECT",
      "app_rw:DELETE",
      "app_rw:INSERT",
      "app_rw:SELECT",
      "app_rw:UPDATE",
    ]);
    const classes = await db.admin.query<{ column_name: string; c: string }>(
      `select a.attname as column_name, col_description(a.attrelid, a.attnum) as c
         from pg_attribute a where a.attrelid = 'connectors.customer_verified_email'::regclass
          and a.attnum > 0 and not a.attisdropped order by a.attnum`,
    );
    expect(Object.fromEntries(classes.rows.map((r) => [r.column_name, r.c]))).toMatchObject({
      user_id: "dataclass:CONFIDENTIAL",
      email: "dataclass:CONFIDENTIAL",
    });
    // A malformed or upper-case address cannot be stored.
    await expect(
      st.saveVerifiedEmail("tnt_a", "kc-mail-2", "Not-Lower@Example.test", t0),
    ).rejects.toThrow();
  });
});

/** Only what retireLogin needs of an IdP: the login's owner, and retiring it. */
class StoreOnlyIdp extends CustomerIdentityBase {
  readonly descriptor: AdapterDescriptor = {
    port: "IDENTITY",
    adapter: "store-only",
    residency: "IN",
    maxDataClass: "CONFIDENTIAL",
  };
  readonly signInProofTarget: DpopTarget = { htm: "POST", htu: "https://id.example.test/token" };
  protected readonly nativeBinding = false;
  protected readonly verifier = {} as TokenVerifier;
  readonly owners = new Map<string, string>();
  readonly retired: string[] = [];
  async health(): Promise<PortHealth> {
    return { status: "up", latency_ms: 0, checked_at: new Date().toISOString() };
  }
  protected async resolveUser(): Promise<string> {
    throw new Error("not used");
  }
  protected async idpSend(): Promise<{ ref: Record<string, string>; code: string }> {
    throw new Error("not used");
  }
  protected async idpVerify(): Promise<null> {
    return null;
  }
  protected async idpRefresh(): Promise<null> {
    return null;
  }
  protected async idpEndSession(): Promise<void> {}
  protected override async idpFindUser(tenantId: string, _c: string, login: string) {
    return this.owners.get(`${tenantId}|${login}`);
  }
  protected override async idpRetireLogin(a: { tenantId: string; login: string }) {
    this.owners.delete(`${a.tenantId}|${a.login}`);
    this.retired.push(a.login);
  }
}

describe("deleting the verified email (connectors/0016; owner answer #161 (3), R1-D-233, R1-D-235)", () => {
  const t0 = Date.parse("2026-11-20T13:00:00Z");
  const idp = () =>
    new StoreOnlyIdp({
      store: store(),
      sender: capturingSender().sender,
      replay: new MemoryReplayStore(),
      revocations: new MemoryRevocationStore(),
      emailCapture: true,
    });
  /** The ledger keeps digests of `before` and `after` (audit/0001), so the entries are compared by them. */
  const ledger = async (action: string, userId: string) =>
    (
      await db.admin.query<{
        tenant_id: string;
        resource_type: string;
        before_digest: string | null;
        after_digest: string | null;
      }>(
        `select tenant_id, resource_type, before_digest, after_digest from audit.ledger
          where action = $1 and resource_id = $2 order by occurred_at, seq`,
        [action, sha256Hex(`customer:${userId}`)],
      )
    ).rows;
  const deletions = (userId: string) => ledger("identity.customer.verified_email.delete", userId);
  const at = (t: number) => new Date(t).toISOString();
  const row = async (tenantId: string, userId: string) =>
    (
      await db.admin.query(
        "select 1 from connectors.customer_verified_email where tenant_id = $1 and user_id = $2",
        [tenantId, userId],
      )
    ).rows.length;

  it("retireLogin deletes the account's row and its devices, ledgered as account_closed without the address", async () => {
    const st = store();
    const p = idp();
    const userId = "kc-close-1";
    await st.saveVerifiedEmail("tnt_a", userId, "close.one@mail.example", t0);
    await st.saveVerifiedEmail("tnt_b", userId, "close.other@mail.example", t0);
    await st.createDevice({
      id: newId("dev"),
      tenantId: "tnt_a",
      userId,
      jkt: JKT,
      idpSession: "sess-close-1",
      refreshHash: sha256Hex("close-1"),
      createdAt: t0,
      lastUsedAt: t0,
    });
    p.owners.set("tnt_a|+919800000301", userId);
    await p.retireLogin({ tenantId: "tnt_a", userId, channel: "sms", login: "+919800000301" });
    expect(p.retired).toEqual(["+919800000301"]);
    expect(await row("tnt_a", userId)).toBe(0);
    expect(await p.verifiedEmail("tnt_a", userId)).toBeNull();
    expect(await st.listDevices("tnt_a", userId)).toEqual([]);
    // Another tenant's row of the same account id is untouched (RLS).
    expect(await row("tnt_b", userId)).toBe(1);
    // One entry, in the account's tenant, by the account's hash; neither side names the address.
    expect(await deletions(userId)).toEqual([
      {
        tenant_id: "tnt_a",
        resource_type: "identity.customer_account",
        before_digest: canonicalDigest({ verified_at: at(t0) }),
        after_digest: canonicalDigest({ reason: "account_closed", found: true }),
      },
    ]);
    const raw = await db.admin.query("select * from audit.ledger where resource_id = $1", [
      sha256Hex(`customer:${userId}`),
    ]);
    expect(JSON.stringify(raw.rows)).not.toContain("example");
    // The account's retirement is on the record too.
    expect(await ledger("identity.customer.login.retire", userId)).toHaveLength(1);
  });

  it("erasure deletes the row, ledgered as erasure_request with the reference; a second erasure deletes nothing; a new proof works", async () => {
    const st = store();
    const p = idp();
    const userId = "kc-erase-1";
    await st.saveVerifiedEmail("tnt_a", userId, "erase.one@mail.example", t0);
    await st.saveVerifiedEmail("tnt_b", userId, "erase.other@mail.example", t0);
    expect(
      await p.eraseVerifiedEmail({ tenantId: "tnt_a", userId, requestRef: "dsr:2026-11-20:1" }),
    ).toEqual({ erased: true });
    expect(await row("tnt_a", userId)).toBe(0);
    expect(await row("tnt_b", userId)).toBe(1);
    // Idempotent: nothing to delete, no failure, a found:false entry for the request.
    expect(
      await p.eraseVerifiedEmail({ tenantId: "tnt_a", userId, requestRef: "dsr:2026-11-20:1" }),
    ).toEqual({ erased: false });
    const ref = "dsr:2026-11-20:1";
    expect(await deletions(userId)).toEqual([
      {
        tenant_id: "tnt_a",
        resource_type: "identity.customer_account",
        before_digest: canonicalDigest({ verified_at: at(t0) }),
        after_digest: canonicalDigest({ reason: "erasure_request", found: true, request_ref: ref }),
      },
      {
        tenant_id: "tnt_a",
        resource_type: "identity.customer_account",
        before_digest: null,
        after_digest: canonicalDigest({
          reason: "erasure_request",
          found: false,
          request_ref: ref,
        }),
      },
    ]);
    // A replacement proof after the deletion is recorded as before (a fresh row, not a replace).
    await st.saveVerifiedEmail("tnt_a", userId, "erase.new@mail.example", t0 + 1000);
    expect(await st.verifiedEmail("tnt_a", userId)).toEqual({
      email: "erase.new@mail.example",
      verifiedAt: t0 + 1000,
    });
    const verify = (await ledger("identity.customer.email.verify", userId)).filter(
      (r) => r.tenant_id === "tnt_a",
    );
    expect(verify.map((r) => r.after_digest)).toEqual([
      canonicalDigest({ verified_at: at(t0), replaced: false }),
      canonicalDigest({ verified_at: at(t0 + 1000), replaced: false }),
    ]);
    const raw = await db.admin.query("select * from audit.ledger where resource_id = $1", [
      sha256Hex(`customer:${userId}`),
    ]);
    expect(JSON.stringify(raw.rows)).not.toContain("example");
  });

  it("only the deletion's kernel action deletes; app_rw gains delete on this table only", async () => {
    const st = store();
    await st.saveVerifiedEmail("tnt_a", "kc-guard-del", "guard@mail.example", t0);
    // Any other kernel action is refused by 0016's trigger, whatever it says it is doing.
    await expect(
      db.kernel.mutate(
        withTenant("tnt_a"),
        (tx) =>
          tx.query("delete from connectors.customer_verified_email where user_id = 'kc-guard-del'"),
        { action: "identity.customer.purge" },
      ),
    ).rejects.toThrow(/deleted only at account closure or on erasure/);
    expect(await row("tnt_a", "kc-guard-del")).toBe(1);
    // Under the deletion's action, another tenant's row is out of reach (forced RLS).
    const other = await db.kernel.mutate(
      withTenant("tnt_b"),
      async (tx) => {
        const r = await tx.query(
          "delete from connectors.customer_verified_email where user_id = 'kc-guard-del'",
        );
        await db.audit.record(tx as never, {
          action: "identity.customer.verified_email.delete",
          resourceType: "identity.customer_account",
          resourceId: sha256Hex("customer:kc-guard-del"),
          after: { reason: "erasure_request", found: false },
        });
        return r.rowCount;
      },
      { action: "identity.customer.verified_email.delete" },
    );
    expect(other).toBe(0);
    expect(await row("tnt_a", "kc-guard-del")).toBe(1);
    // A connectors table without a delete grant still refuses app_rw (the grant is scoped).
    await expect(
      db.kernel.mutate(
        withTenant("tnt_a"),
        (tx) => tx.query("delete from connectors.web_snapshot"),
        { action: "identity.customer.verified_email.delete" },
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.kernel.mutate(
        withTenant("tnt_a"),
        (tx) => tx.query("delete from connectors.tally_journal"),
        { action: "identity.customer.verified_email.delete" },
      ),
    ).rejects.toThrow(/permission denied/);
    // The whole set of connectors tables app_rw may delete from: 0016 and 0019 add one each,
    // 0021 two (the search index: an entry goes when its record does), 0030 three (a tenant's own
    // files: a guard lets the content go with a refusal or an approved deletion only, and the findings
    // until the batch is closed), 0037 one (the clean-up of locked records).
    const del = await db.admin.query<{ t: string }>(
      `select table_name as t from information_schema.role_table_grants
        where table_schema = 'connectors' and grantee = 'app_rw' and privilege_type = 'DELETE'
        order by 1`,
    );
    expect(del.rows.map((r) => r.t)).toEqual([
      "customer_account_erasure",
      "customer_device",
      "customer_factor_reset",
      "customer_known_key",
      "customer_otp_challenge",
      "customer_otp_guard",
      "customer_second_login",
      "customer_sign_in_locked",
      "customer_unused_account",
      "customer_verified_email",
      "idempotency_record",
      "intake_finding",
      "intake_part",
      "intake_row",
      "kyc_aadhaar_otp_verify",
      "kyc_bank_account_verify",
      "kyc_digilocker_pull",
      "kyc_score_check",
      "search_document",
      "search_removal",
      "session_revocation",
      "statement_analysis",
    ]);
    // No other role but the table's owner may delete from it (app_ro, app_external, svc_* cannot), and
    // the one that erases a whole workspace (R1-D-674): nobody can sign in as it.
    const others = await db.admin.query(
      `select grantee from information_schema.role_table_grants
        where table_schema = 'connectors' and table_name = 'customer_verified_email'
          and privilege_type = 'DELETE' and grantee <> 'app_rw'
          and grantee <> (select pg_get_userbyid(relowner) from pg_class
                           where oid = 'connectors.customer_verified_email'::regclass)`,
    );
    expect(others.rows).toEqual([{ grantee: "svc_workspace_eraser" }]);
    // RLS stays enabled and forced.
    const rls = await db.admin.query(
      `select relrowsecurity, relforcerowsecurity from pg_class
        where oid = 'connectors.customer_verified_email'::regclass`,
    );
    expect(rls.rows[0]).toEqual({ relrowsecurity: true, relforcerowsecurity: true });
  });
});

describe("retention of customer sign-in state (connectors/0005; owner answer #86, R1-D-23)", () => {
  const H = 3_600_000;
  const cutoffs = (now: number) => ({
    challengesExpiredBefore: now - 24 * H,
    devicesUnusedSince: now - 365 * 24 * H,
    guardsEndedBefore: now,
    sendWindowMs: 600_000,
    lockoutMs: 900_000,
  });
  const device = async (tenantId: string, userId: string, lastUsedAt: number) => {
    const id = newId("dev");
    await store().createDevice({
      id,
      tenantId,
      userId,
      jkt: JKT,
      idpSession: `sess-${id}`,
      refreshHash: sha256Hex(id),
      createdAt: lastUsedAt,
      lastUsedAt,
    });
    await db.admin.query(
      "update connectors.customer_device set last_used_at = $2, created_at = $2 where id = $1",
      [id, new Date(lastUsedAt).toISOString()],
    );
    return id;
  };
  const guard = (tenantId: string, hash: string, windowStart: number, lockedUntil?: number) =>
    db.admin.query(
      `insert into connectors.customer_otp_guard (tenant_id, account_hash, window_start, locked_until)
       values ($1, $2, $3, $4)`,
      [
        tenantId,
        hash,
        new Date(windowStart).toISOString(),
        lockedUntil ? new Date(lockedUntil).toISOString() : null,
      ],
    );
  const exists = async (table: string, col: string, v: string) =>
    (await db.admin.query(`select 1 from connectors.${table} where ${col} = $1`, [v])).rows
      .length === 1;

  it("the job deletes what is due in its tenant only, one ledger entry per row", async () => {
    const now = Date.now();
    const st = store();
    const old = challenge({ userId: "kc-ret-1", expiresAt: now - 25 * H });
    const recent = challenge({ userId: "kc-ret-1", expiresAt: now - 23 * H });
    const otherTenant = challenge({
      tenantId: "tnt_b",
      userId: "kc-ret-1",
      expiresAt: now - 25 * H,
    });
    for (const c of [old, recent, otherTenant]) await st.saveChallenge(c);
    const ended = "e".repeat(64);
    const locked = "f".repeat(64);
    await guard("tnt_a", ended, now - 2 * H);
    await guard("tnt_a", locked, now - 2 * H, now + H);
    const stale = await device("tnt_a", "kc-ret-2", now - 366 * 24 * H);
    const used = await device("tnt_a", "kc-ret-2", now - 300 * 24 * H);
    const got = await st.purge("tnt_a", cutoffs(now), 100);
    expect(got).toEqual({ challenges: 1, guards: 1, devices: 1, keys: 0, resets: 0 });
    expect(await exists("customer_otp_challenge", "id", old.id)).toBe(false);
    expect(await exists("customer_otp_challenge", "id", recent.id)).toBe(true);
    expect(await exists("customer_otp_challenge", "id", otherTenant.id)).toBe(true);
    expect(await exists("customer_otp_guard", "account_hash", ended)).toBe(false);
    expect(await exists("customer_otp_guard", "account_hash", locked)).toBe(true);
    expect(await exists("customer_device", "id", stale)).toBe(false);
    expect(await exists("customer_device", "id", used)).toBe(true);
    const ledger = await db.admin.query<{ resource_id: string; tenant_id: string }>(
      "select resource_id, tenant_id from audit.ledger where action = 'identity.customer.purge'",
    );
    // A guard's key can be the plain hash of an address, so the ledger has only their number.
    expect(ledger.rows.map((r) => r.resource_id).sort()).toEqual([old.id, "ended", stale].sort());
    expect(new Set(ledger.rows.map((r) => r.tenant_id))).toEqual(new Set(["tnt_a"]));
    // Nothing more is due: nothing deleted, nothing ledgered.
    expect(await st.purge("tnt_a", cutoffs(now), 100)).toEqual({
      challenges: 0,
      guards: 0,
      devices: 0,
      keys: 0,
      resets: 0,
    });
    expect(
      (await db.admin.query("select 1 from audit.ledger where action = 'identity.customer.purge'"))
        .rows.length,
    ).toBe(3);
  });

  it("PR-OH-40: a kept key is the thumbprint, the account and the day, and goes when it is due", async () => {
    const now = Date.now();
    const st = store();
    const [ended, held] = ["kc-key-1", "kc-key-2"];
    const out = async (userId: string, at: number) => {
      const id = await device("tnt_a", userId, now - H);
      await st.revokeDevice("tnt_a", id, "sign_out", at);
      expect(await store().knownKeys.keep("tnt_b", id, at)).toBe(false);
      expect(await st.knownKeys.keep("tnt_a", id, at)).toBe(true);
      return id;
    };
    const first = await out(ended, now - 31 * 24 * H);
    // A crash between the two steps leaves a signed-out row: it goes at the same time.
    const left = await device("tnt_a", held, now - H);
    await st.revokeDevice("tnt_a", left, "sign_out", now - 31 * 24 * H);
    await out(held, now - 29 * 24 * H);
    const cut = { ...cutoffs(now), keysSignedOutBefore: now - 30 * 24 * H };
    const row = await db.admin.query<{ j: Record<string, unknown> }>(
      "select row_to_json(k) as j from connectors.customer_known_key k where user_id = $1",
      [ended],
    );
    expect(Object.keys(row.rows[0]!.j).sort()).toEqual([
      "jkt",
      "signed_out_at",
      "tenant_id",
      "user_id",
    ]);
    expect(await st.purge("tnt_b", cut, 100)).toMatchObject({ keys: 0, devices: 0 });
    expect(await st.purge("tnt_a", cut, 100)).toMatchObject({ keys: 1, devices: 1 });
    expect(await exists("customer_known_key", "user_id", ended)).toBe(false);
    expect(await exists("customer_known_key", "user_id", held)).toBe(true);
    expect(await store().knownKeys.forget("tnt_b", held)).toBe(0);
    expect(await st.knownKeys.forget("tnt_a", held)).toBe(1);
    const ledger = await db.admin.query<{ j: string }>(
      `select row_to_json(l)::text as j from audit.ledger l
        where resource_id = $1 or resource_type = 'identity.customer_known_key'`,
      [first],
    );
    expect(ledger.rows.length).toBeGreaterThanOrEqual(3);
    for (const { j } of ledger.rows) expect(j).not.toMatch(/kc-key-/);
  });

  it("PR-UDF-181: after 720 hours only the record of a code stays, and a sign-out's record its own time", async () => {
    const now = Date.now();
    const D = 24 * H;
    const t = "tnt_b";
    const st = store();
    const ref = { challenge: "c".repeat(22), code: "h".repeat(64), ipb_login: "l".repeat(64) };
    const week = challenge({ tenantId: t, userId: "kc-y-1", idpRef: ref, expiresAt: now - 7 * D });
    const month = challenge({
      tenantId: t,
      userId: "kc-y-1",
      idpRef: { ...ref, purpose: "login_change" },
      attempts: 2,
      expiresAt: now - 31 * D,
    });
    const plain = challenge({
      tenantId: t,
      userId: "kc-y-1",
      idpRef: ref,
      expiresAt: now - 32 * D,
    });
    const over = challenge({
      tenantId: t,
      userId: "kc-y-1",
      idpRef: ref,
      expiresAt: now - 401 * D,
    });
    const elsewhere = challenge({ userId: "kc-y-1", idpRef: ref, expiresAt: now - 31 * D });
    for (const c of [week, month, plain, over, elsewhere]) await st.saveChallenge(c);
    const key = async (userId: string, at: number) => {
      const id = await device(t, userId, now - H);
      await st.revokeDevice(t, id, "sign_out", at);
      expect(await st.knownKeys.keep(t, id, at)).toBe(true);
    };
    await key("kc-y-2", now - 31 * D);
    await key("kc-y-3", now - 401 * D);
    // A crash between the two steps left a whole row: it has the time of the known key, no longer.
    const left = await device(t, "kc-y-4", now - H);
    await st.revokeDevice(t, left, "sign_out", now - 31 * D);

    const settings = async (k: string) =>
      k.endsWith("retention.challenge_hours")
        ? 9600
        : k.endsWith("signed_out_record_days")
          ? 400
          : undefined;
    const job = (batch: number) =>
      new CustomerSignInRetention({ store: st, settings, now: () => now, batch });
    const ledgerOf = async () =>
      (
        await db.admin.query(
          `select 1 from audit.ledger where resource_id = 'cleared' and tenant_id = $1`,
          [t],
        )
      ).rows.length;
    const before = await ledgerOf();
    expect(await job(1).purgeTenant(t)).toEqual({
      challenges: 1,
      guards: 0,
      devices: 1,
      keys: 1,
      resets: 0,
      cleared: 2,
    });
    expect(await ledgerOf()).toBe(before + 2);
    expect(await exists("customer_otp_challenge", "id", over.id)).toBe(false);
    expect((await st.getChallenge(t, week.id))?.idpRef).toEqual(ref);
    expect(await st.getChallenge(t, month.id)).toMatchObject({
      userId: "kc-y-1",
      channel: "sms",
      jkt: JKT,
      attempts: 2,
      idpRef: { purpose: "login_change" },
    });
    expect((await st.getChallenge(t, plain.id))?.idpRef).toEqual({});
    expect((await st.getChallenge("tnt_a", elsewhere.id))?.idpRef).toEqual(ref);
    expect(await exists("customer_known_key", "user_id", "kc-y-2")).toBe(true);
    expect(await exists("customer_known_key", "user_id", "kc-y-3")).toBe(false);
    expect(await exists("customer_device", "id", left)).toBe(false);
    // The record stays, and the browser is a stranger's all the same.
    const asked = await st.reserveSend(t, "kc-y-2", customerIdentitySettings(), now, { jkt: JKT });
    expect(asked.guard?.ipb_guard).toBe("others");
    // Nothing more is due: nothing deleted, nothing ledgered.
    expect(await job(1).purgeTenant(t)).toEqual({
      challenges: 0,
      guards: 0,
      devices: 0,
      keys: 0,
      resets: 0,
    });
    expect(await ledgerOf()).toBe(before + 2);
    // At 720 hours, the longest period until now, a row goes whole and none is cut down.
    const whole = challenge({
      tenantId: t,
      userId: "kc-y-5",
      idpRef: ref,
      expiresAt: now - 29 * D,
    });
    await st.saveChallenge(whole);
    await new CustomerSignInRetention({
      store: st,
      settings: async (k) => (k.endsWith("challenge_hours") ? 720 : undefined),
      now: () => now,
    }).purgeTenant(t);
    expect((await st.getChallenge(t, whole.id))?.idpRef).toEqual(ref);
    expect(await exists("customer_otp_challenge", "id", month.id)).toBe(false);
    expect(await exists("customer_known_key", "user_id", "kc-y-2")).toBe(false);
    await st.purge(t, { ...cutoffs(now), challengesExpiredBefore: now - 2 * H }, 100);
  });

  it("#423: the record of a removed browser is locked: seen by nobody, opened on a ground, gone after its days", async () => {
    const now = Date.now();
    const D = 24 * H;
    const t = "tnt_b";
    const st = store();
    const lock = { lockRecord: true };
    const out = async (userId: string, at: number) => {
      const id = await device(t, userId, now - H);
      await st.revokeDevice(t, id, "sign_out", at);
      return id;
    };
    // The removal of a device, "sign out everywhere" for a key kept before, and as before without the longer time.
    expect(await st.deleteDevice(t, await out("kc-l-1", now - 10 * D), "unbound", lock)).toBe(true);
    expect(await st.knownKeys.keep(t, await out("kc-l-1", now - 9 * D), now - 9 * D)).toBe(true);
    expect(await st.knownKeys.forget(t, "kc-l-1", undefined, lock)).toBe(1);
    expect(await st.knownKeys.forget(t, "kc-l-1", undefined, lock)).toBe(0);
    await st.deleteDevice(t, await out("kc-l-2", now - 10 * D), "unbound");
    // The same browser signs in again (#424 (1)): locked with the longer time, gone without it.
    for (const [userId, o] of [
      ["kc-l-4", lock],
      ["kc-l-5", undefined],
    ] as const) {
      expect(await st.knownKeys.keep(t, await out(userId, now - 8 * D), now - 8 * D)).toBe(true);
      await st.createDevice(
        {
          id: newId("dev"),
          tenantId: t,
          userId,
          jkt: JKT,
          idpSession: "s",
          refreshHash: sha256Hex(userId),
          createdAt: now,
          lastUsedAt: now,
        },
        o,
      );
      expect(await st.knownKeys.forget(t, userId)).toBe(0);
    }
    await st.deleteDevice(t, await out("kc-l-3", now - 401 * D), "account_closed", lock);
    const locked = async () =>
      (
        await db.admin.query<{ user_id: string }>(
          "select user_id from connectors.customer_sign_in_locked where tenant_id = $1 order by ended_at",
          [t],
        )
      ).rows.map((r) => r.user_id);
    expect(await locked()).toEqual(["kc-l-3", "kc-l-1", "kc-l-1", "kc-l-4"]);
    expect(await st.listDevices(t, "kc-l-1")).toEqual([]);
    const asked = await st.reserveSend(t, "kc-l-1", customerIdentitySettings(), now, { jkt: JKT });
    expect(asked.guard?.ipb_guard).toBe("others");

    // Nobody sees them in ordinary work, and nobody changes or deletes them.
    const all = "select 1 from connectors.customer_sign_in_locked";
    expect((await db.kernel.read(withTenant(t), (tx) => tx.query(all))).rows).toEqual([]);
    const write = (sql: string) =>
      db.kernel.mutate(withTenant(t), async (tx) => (await tx.query(sql)).rows, {
        action: "test.probe.write",
      });
    expect(
      await write("delete from connectors.customer_sign_in_locked returning 1").catch(() => []),
    ).toEqual([]);
    await expect(
      write("update connectors.customer_sign_in_locked set ended_at = now()"),
    ).rejects.toMatchObject({ code: "42501" });
    const grants = await db.admin.query(
      "select 1 from information_schema.role_table_grants where table_name = 'customer_sign_in_locked' and grantee = 'app_ro'",
    );
    expect(grants.rows).toEqual([]);
    expect(await locked()).toHaveLength(4);

    // A person opens them for a written order, or for a hold that names them.
    let held: string[] = [];
    const legalHoldCheck: LegalHoldCheck = async (q) =>
      q.records.filter((r) => r.subjectRefs.some((x) => held.includes(x))).map((r) => r.id);
    const records = new LockedSignInRecords({ kernel: db.kernel, audit: db.audit, legalHoldCheck });
    const order = { userId: "kc-l-1", ground: "order", reference: "ORD-2026-17" } as const;
    const got = await records.open(withTenant(t), order);
    expect(got.next).toBeUndefined();
    expect(got.records).toHaveLength(2);
    expect(got.records[0]).toMatchObject({ what: "browser", jkt: JKT });
    expect((await records.open(withTenant("tnt_a"), order)).records).toEqual([]);
    const first = await records.open(withTenant(t), { ...order, limit: 1 });
    const second = await records.open(withTenant(t), { ...order, limit: 1, after: first.next! });
    expect([...first.records, ...second.records]).toEqual(got.records);
    const hold = { ...order, ground: "legal_hold" } as const;
    await expect(records.open(withTenant(t), hold)).rejects.toThrow(/no legal hold/);
    held = ["kc-l-1"];
    expect((await records.open(withTenant(t), hold)).records).toHaveLength(2);
    await expect(
      records.open({ tenantId: t, principal: { id: "svc_x", type: "service", roles: [] } }, order),
    ).rejects.toMatchObject({ code: "IPB-SEC-001" });
    await expect(records.open(withTenant(t), { ...order, reference: " " })).rejects.toThrow(
      RangeError,
    );
    await expect(
      records.open(withTenant(t), { ...order, ground: "curious" as never }),
    ).rejects.toThrow(RangeError);
    const ledger = await db.admin.query(
      `select 1 from audit.ledger where tenant_id = $1
          and action = 'identity.customer.sign_in_record.open'`,
      [t],
    );
    expect(ledger.rows).toHaveLength(4);

    // The daily job: what is over goes, but not what a hold keeps.
    const settings = async (k: string) => (k.endsWith("signed_out_record_days") ? 400 : undefined);
    const job = (at: number) =>
      new CustomerSignInRetention({
        store: new PgCustomerAuthStore({
          kernel: db.kernel,
          audit: db.audit,
          context: (x) => withTenant(x),
          legalHoldCheck,
        }),
        settings,
        now: () => at,
        batch: 1,
      }).purgeTenant(t);
    expect((await job(now)).locked).toBe(1);
    expect(await locked()).toEqual(["kc-l-1", "kc-l-1", "kc-l-4"]);
    expect((await job(now + 392.5 * D)).locked).toBe(1); // Nobody holds kc-l-4.
    expect(await locked()).toEqual(["kc-l-1", "kc-l-1"]);
    held = [];
    expect((await job(now + 390.5 * D)).locked).toBe(1);
    expect((await job(now + 392 * D)).locked).toBe(1);
    expect(await locked()).toEqual([]);
  });

  it("PR-UDF-181: the search for whole rows reads its own index, and one account's codes another", async () => {
    const plan = async (sql: string) =>
      (await db.admin.query<{ "QUERY PLAN": string }>(`explain ${sql}`)).rows
        .map((r) => r["QUERY PLAN"])
        .join("\n");
    await db.admin.query("set enable_seqscan = off");
    try {
      expect(
        await plan(`select id from connectors.customer_otp_challenge
          where tenant_id = 'tnt_a' and expires_at < now()
            and (idp_ref - '{purpose,kind}'::text[]) <> '{}'::jsonb order by expires_at, id limit 5`),
      ).toContain("customer_otp_challenge_whole_idx");
      expect(
        await plan(`select 1 from connectors.customer_otp_challenge
          where tenant_id = 'tnt_a' and user_id = any(array['kc-1', 'kc-2'])`),
      ).toContain("customer_otp_challenge_user_idx");
    } finally {
      await db.admin.query("reset enable_seqscan");
    }
  });

  it("PostgreSQL keeps the floors whatever the caller asks", async () => {
    // A tenant of its own, so rows the other tests made old enough do not count here.
    await db.admin.query(
      "insert into tenancy.tenant (id, product, name) values ('tnt_c', 'LD', 'C')",
    );
    const now = Date.now();
    const st = store();
    const c = challenge({ tenantId: "tnt_c", userId: "kc-floor-1", expiresAt: now - 10 * 60_000 });
    await st.saveChallenge(c);
    const hash = "d".repeat(64);
    await guard("tnt_c", hash, now - 2 * H, now + H);
    const live = await device("tnt_c", "kc-floor-2", now - 24 * H);
    // A caller that asks for everything gets only what the floors allow.
    const all = { ...cutoffs(now), challengesExpiredBefore: now, devicesUnusedSince: now };
    const got = await st.purge("tnt_c", { ...all, guardsEndedBefore: now + 2 * H }, 100);
    expect(got).toEqual({ challenges: 0, guards: 0, devices: 0, keys: 0, resets: 0 });
    expect(await exists("customer_otp_challenge", "id", c.id)).toBe(true);
    expect(await exists("customer_otp_guard", "account_hash", hash)).toBe(true);
    expect(await exists("customer_device", "id", live)).toBe(true);
    // An unrevoked device is not deleted by the unbind path either; a revoked one is, at once.
    expect(await st.deleteDevice("tnt_c", live, "unbound")).toBe(false);
    await st.revokeDevice("tnt_c", live, "sign_out", now);
    expect(await st.deleteDevice("tnt_c", live, "unbound")).toBe(true);
    expect(await exists("customer_device", "id", live)).toBe(false);
    expect(await st.listDevices("tnt_c", "kc-floor-2")).toEqual([]);
  });
});

describe("the step-up of a device session (connectors/0017; PR-UDF-056, R1-D-244)", () => {
  const t0 = Date.parse("2026-11-20T15:00:00Z");
  const at = (t: number) => new Date(t).toISOString();
  const newDevice = async (st: PgCustomerAuthStore, userId: string, jkt = JKT, at = t0) => {
    const id = newId("dev");
    await st.createDevice({
      id,
      tenantId: "tnt_a",
      userId,
      jkt,
      idpSession: `sess-${id}`,
      refreshHash: sha256Hex(id),
      createdAt: at,
      lastUsedAt: at,
    });
    return id;
  };
  const stepUps = async (deviceId: string) =>
    (
      await db.admin.query<{ tenant_id: string; resource_type: string; after_digest: string }>(
        `select tenant_id, resource_type, after_digest from audit.ledger
          where action = $1 and resource_id = $2 order by occurred_at, seq`,
        [CUSTOMER_STEP_UP_ACTION, deviceId],
      )
    ).rows;

  it("adds two nullable INTERNAL columns and refuses an unknown level", async () => {
    const cols = await db.admin.query<{ n: string; c: string; nn: boolean }>(
      `select a.attname as n, col_description(a.attrelid, a.attnum) as c, a.attnotnull as nn
         from pg_attribute a where a.attrelid = 'connectors.customer_device'::regclass
          and a.attname in ('step_up_at', 'step_up_acr') order by a.attname`,
    );
    expect(cols.rows).toEqual([
      { n: "step_up_acr", c: "dataclass:INTERNAL", nn: false },
      { n: "step_up_at", c: "dataclass:INTERNAL", nn: false },
    ]);
    const st = store();
    const id = await newDevice(st, "kc-step-0");
    await expect(
      db.admin.query(
        "update connectors.customer_device set step_up_acr = 'pwd', step_up_at = now() where id = $1",
        [id],
      ),
    ).rejects.toThrow(/check/);
  });

  it("records the step-up on an unrevoked device only, ledgered, under RLS; the time never moves back", async () => {
    const st = store();
    const id = await newDevice(st, "kc-step-1");
    expect((await st.listDevices("tnt_a", "kc-step-1"))[0]?.stepUpAt).toBeUndefined();
    expect(await st.recordStepUp("tnt_a", id, "otp", t0 + 60_000)).toBe(true);
    expect(await st.recordStepUp("tnt_a", id, "otp", t0 + 30_000)).toBe(true);
    expect((await st.listDevices("tnt_a", "kc-step-1"))[0]).toMatchObject({
      stepUpAt: t0 + 60_000,
      stepUpAcr: "otp",
    });
    // Another tenant cannot reach the row (forced RLS).
    expect(await st.recordStepUp("tnt_b", id, "otp", t0 + 90_000)).toBe(false);
    // A refresh keeps the step-up.
    expect(await st.rotateRefresh("tnt_a", id, sha256Hex(id), "5".repeat(64), t0 + 95_000)).toBe(
      true,
    );
    expect((await st.listDevices("tnt_a", "kc-step-1"))[0]?.stepUpAt).toBe(t0 + 60_000);
    // A revoked device is not stepped up.
    await st.revokeDevice("tnt_a", id, "sign_out", t0 + 100_000);
    expect(await st.recordStepUp("tnt_a", id, "otp", t0 + 120_000)).toBe(false);
    expect((await st.listDevices("tnt_a", "kc-step-1"))[0]?.stepUpAt).toBe(t0 + 60_000);
    // Every call is on the record, in the caller's tenant, without any login or code.
    expect(await stepUps(id)).toEqual(
      [
        ["tnt_a", t0 + 60_000, true],
        ["tnt_a", t0 + 30_000, true],
        ["tnt_b", t0 + 90_000, false],
        ["tnt_a", t0 + 120_000, false],
      ].map(([tenant_id, t, found]) => ({
        tenant_id,
        resource_type: "identity.customer_device",
        after_digest: canonicalDigest({ acr: "otp", step_up_at: at(t as number), found }),
      })),
    );
  });

  it("`fresh` reads past the device cache; the writer's own cache is dropped at once", async () => {
    let t = Date.now();
    const writer = store(() => t);
    const reader = store(() => t);
    const jkt = "b".repeat(43);
    const id = await newDevice(writer, "kc-step-2", jkt);
    expect((await reader.activeDevice("tnt_a", "kc-step-2", jkt))?.stepUpAt).toBeUndefined();
    expect((await writer.activeDevice("tnt_a", "kc-step-2", jkt))?.stepUpAt).toBeUndefined();
    await writer.recordStepUp("tnt_a", id, "otp", t);
    expect((await writer.activeDevice("tnt_a", "kc-step-2", jkt))?.stepUpAt).toBe(t);
    // Another replica's cache still answers the old row for up to 15 s; `fresh` does not.
    expect((await reader.activeDevice("tnt_a", "kc-step-2", jkt))?.stepUpAt).toBeUndefined();
    expect((await reader.activeDevice("tnt_a", "kc-step-2", jkt, { fresh: true }))?.stepUpAt).toBe(
      t,
    );
    t += 1000;
    expect((await reader.activeDevice("tnt_a", "kc-step-2", jkt))?.stepUpAt).toBe(t - 1000);
  });

  it("a new sign-in with the same key is the one answered, at once (PR-LD-52)", async () => {
    let t = Date.now();
    const writer = store(() => t);
    const reader = store(() => t);
    const jkt = "e".repeat(43);
    const read = async (s: typeof writer, o?: { tokenIssuedAt?: number }) =>
      (await s.activeDevice("tnt_a", "kc-ld-52", jkt, o))?.id;
    const first = await newDevice(writer, "kc-ld-52", jkt);
    expect([await read(writer), await read(reader)]).toEqual([first, first]);

    t += 5000;
    // The identity provider's clock may be a minute behind.
    const tokenIssuedAt = t - 60_000;
    t += 800;
    const second = await newDevice(writer, "kc-ld-52", jkt, t0 + 1000);
    // Where the sign-in ran, with whatever token.
    expect(await read(writer)).toBe(second);
    // On another replica the new token says that the kept answer is from before it.
    expect(await read(reader)).toBe(first);
    expect(await read(reader, { tokenIssuedAt })).toBe(second);
    expect(await read(reader)).toBe(second);
  });

  it("an answer read while the key signed in is not kept (PR-LD-52)", async () => {
    const jkt = "f".repeat(43);
    let held: (() => Promise<void>) | undefined;
    const slow = new PgCustomerAuthStore({
      audit: db.audit,
      context: (t) => withTenant(t),
      kernel: new Proxy(db.kernel, {
        get(k, p) {
          const v = Reflect.get(k, p) as unknown;
          if (typeof v !== "function") return v;
          if (p !== "read") return v.bind(k) as unknown;
          return async (...args: unknown[]) => {
            const r = (await v.apply(k, args)) as unknown;
            const wait = held;
            held = undefined;
            await wait?.();
            return r;
          };
        },
      }) as typeof db.kernel,
    });
    const first = await newDevice(slow, "kc-ld-52b", jkt);
    let second = "";
    held = async () => void (second = await newDevice(slow, "kc-ld-52b", jkt, t0 + 1000));
    expect((await slow.activeDevice("tnt_a", "kc-ld-52b", jkt))?.id).toBe(first);
    expect(second).not.toBe("");
    expect((await slow.activeDevice("tnt_a", "kc-ld-52b", jkt))?.id).toBe(second);
  });
});

describe("the second login (connectors/0019; PR-EQ-013, R1-D-557)", () => {
  const row = (login: string, userId: string) => ({
    loginHash: sha256Hex(login),
    userId,
    channel: "email" as const,
    hint: "a•••@example.test",
    linkedAt: 1_766_000_000_000,
  });

  it("one per login and one per account; the ledger names neither the login nor its hash", async () => {
    const st = store().secondLogins;
    const a = row("a", "kc-2l-1");
    expect(await st.link("tnt_a", a)).toBe(true);
    expect(await st.link("tnt_a", { ...a, userId: "kc-2l-2" })).toBe(false);
    expect(await st.link("tnt_a", row("b", "kc-2l-1"))).toBe(false);
    expect(await st.byLogin("tnt_a", a.loginHash)).toEqual(a);
    expect(await st.ofAccount("tnt_a", "kc-2l-1")).toEqual(a);
    // Another tenant sees nothing, and may use the same login.
    expect(await st.byLogin("tnt_b", a.loginHash)).toBeUndefined();
    expect(await st.link("tnt_b", a)).toBe(true);
    const race = await Promise.all(
      ["kc-2l-3", "kc-2l-4"].map((u) => store().secondLogins.link("tnt_a", row("race", u))),
    );
    expect(race.sort()).toEqual([false, true]);
  });

  it("a row is pending until it is confirmed, once and within a minute; an abandoned one gives way", async () => {
    const st = store().secondLogins;
    const p = row("pending", "kc-2l-8");
    const at = p.linkedAt;
    expect(await st.link("tnt_a", p)).toBe(true);
    expect((await st.byLogin("tnt_a", p.loginHash))?.confirmedAt).toBeUndefined();
    expect(await st.confirm("tnt_a", "kc-2l-9", p.loginHash, at)).toBe(false);
    expect(await st.confirm("tnt_a", "kc-2l-8", p.loginHash, at + 61_000)).toBe(false);
    const again = { ...p, userId: "kc-2l-9" };
    expect(await st.link("tnt_a", { ...again, linkedAt: at + 170_000 })).toBe(false);
    expect(await st.link("tnt_a", { ...again, linkedAt: at + 181_000 })).toBe(true);
    expect(await st.confirm("tnt_a", "kc-2l-9", p.loginHash, at + 182_000)).toBe(true);
    expect(await st.confirm("tnt_a", "kc-2l-9", p.loginHash, at + 183_000)).toBe(false);
    // A confirmed row never gives way.
    expect(await st.link("tnt_a", { ...p, linkedAt: at + 9_000_000 })).toBe(false);
  });

  it("is replaced and removed by its account only, in one step", async () => {
    const st = store().secondLogins;
    const [x, y, z] = [row("x", "kc-2l-5"), row("y", "kc-2l-5"), row("z", "kc-2l-6")];
    await st.link("tnt_a", x);
    await st.link("tnt_a", z);
    // `z` is taken: the old one is still there.
    expect(await st.replace("tnt_a", x.loginHash, { ...z, userId: "kc-2l-5" })).toBe(false);
    expect(await st.ofAccount("tnt_a", "kc-2l-5")).toEqual(x);
    expect(await st.replace("tnt_a", x.loginHash, y)).toBe(true);
    expect(await st.byLogin("tnt_a", x.loginHash)).toBeUndefined();
    expect(await st.unlink("tnt_a", "kc-2l-6", y.loginHash, "removed")).toBe(false);
    expect(await st.unlink("tnt_a", "kc-2l-5", y.loginHash, "removed")).toBe(true);
    expect(await st.ofAccount("tnt_a", "kc-2l-5")).toBeUndefined();
  });

  it("no other delete and no update, even for the application", async () => {
    const a = row("guard", "kc-2l-7");
    await store().secondLogins.link("tnt_a", a);
    const run = (sql: string) =>
      db.kernel
        .mutate(withTenant("tnt_a"), (tx) => tx.query(sql, [a.loginHash]), { action: "test.other" })
        .then(
          () => null,
          (e: { code?: string }) => e.code,
        );
    expect(await run("delete from connectors.customer_second_login where login_hash = $1")).toBe(
      "42501",
    );
    expect(
      await run("update connectors.customer_second_login set user_id = 'x' where login_hash = $1"),
    ).toBe("42501");
  });
});

describe("accounts nobody signed in to (connectors/0020; owner answer #340 (2), R1-D-581)", () => {
  const at = Date.now();
  const device = (userId: string, n: string) => ({
    id: newId("dev"),
    tenantId: "tnt_a",
    userId,
    jkt: "j".repeat(43),
    idpSession: `s-${userId}-${n}`,
    refreshHash: sha256Hex(`r-${userId}-${n}`),
    createdAt: at,
    lastUsedAt: at,
  });

  it("the first device ends the evidence for good, whoever writes it", async () => {
    const st = store();
    const u = st.unusedAccounts;
    await u.opened("tnt_a", "kc-un-1", at);
    // Another tenant cannot claim it.
    expect(await u.claim("tnt_b", "kc-un-1", at)).toBe(false);
    const d = device("kc-un-1", "1");
    await st.createDevice(d);
    expect(await u.claim("tnt_a", "kc-un-1", at)).toBe(false);
    // Not even once the device is gone; and nothing brings the row back while there is one.
    await u.opened("tnt_a", "kc-un-1", at);
    expect(await u.claim("tnt_a", "kc-un-1", at)).toBe(false);
    // An account it was never told about counts as used.
    expect(await u.claim("tnt_a", "kc-un-unknown", at)).toBe(false);
  });

  it("a claim keeps sign-ins out until it is ended, and lapses after three minutes", async () => {
    const st = store();
    const u = st.unusedAccounts;
    await u.opened("tnt_a", "kc-un-2", at);
    expect(await u.claim("tnt_a", "kc-un-2", at)).toBe(true);
    expect(await u.claim("tnt_a", "kc-un-2", at)).toBe(false);
    await expect(st.createDevice(device("kc-un-2", "1"))).rejects.toMatchObject({ code: "55006" });
    await u.settle("tnt_a", "kc-un-2", false);
    expect(await u.claim("tnt_a", "kc-un-2", at)).toBe(true);
    await db.admin.query(
      `update connectors.customer_unused_account set claimed_at = now() - interval '4 minutes'
        where user_id = 'kc-un-2'`,
    );
    await st.createDevice(device("kc-un-2", "2"));
    const left = await db.admin.query(
      "select 1 from connectors.customer_unused_account where user_id = 'kc-un-2'",
    );
    expect(left.rows).toEqual([]);
  });

  it("a sign-in and a claim at the same moment: one of them wins", async () => {
    for (let i = 0; i < 8; i++) {
      const id = `kc-un-race-${i}`;
      const st = store();
      await st.unusedAccounts.opened("tnt_a", id, at);
      const [claimed, signedIn] = await Promise.all([
        st.unusedAccounts.claim("tnt_a", id, at),
        st.createDevice(device(id, "1")).then(
          () => true,
          () => false,
        ),
      ]);
      expect([claimed, signedIn].filter(Boolean)).toHaveLength(1);
    }
  });
});

describe("@IPB-02-02 second factors (connectors/0022, R1-D-636)", () => {
  const at = Date.now();
  const DAY = 86_400_000;
  const device = (userId: string, over: object = {}) => ({
    id: newId("dev"),
    tenantId: "tnt_a",
    userId,
    jkt: "f".repeat(43),
    idpSession: `s-${userId}`,
    refreshHash: sha256Hex(newId("dev")),
    createdAt: at,
    lastUsedAt: at,
    ...over,
  });
  const reset = (userId: string, over: object = {}) => ({
    id: toBase64Url(randomBytes(16)),
    tenantId: "tnt_a",
    userId,
    jkt: "f".repeat(43),
    requestedAt: at,
    expiresAt: at + 7 * DAY,
    ...over,
  });
  const confirmation = { by: "kc-f-boss", at, opensAt: at + DAY, expiresAt: at + 8 * DAY };
  const as = (tenant: string, action: string, sql: string, values: unknown[] = []) =>
    db.kernel.mutate(
      withTenant(tenant),
      (tx) =>
        (tx as unknown as { query(s: string, v: unknown[]): Promise<unknown> }).query(sql, values),
      { action },
    );

  it("a session keeps how it began and the factor shown on it, in its tenant only", async () => {
    const st = store();
    const code = device("kc-f-1");
    const key = device("kc-f-1", { jkt: "g".repeat(43), signedInWith: "passkey" as const });
    await st.createDevice(code);
    await st.createDevice(key);
    expect(await st.factors.setFactor("tnt_b", code.id, { acr: "app", at }, at)).toBe(false);
    expect(await st.factors.setFactor("tnt_a", code.id, { acr: "app", at }, at)).toBe(true);
    const read = async (jkt: string) => store().activeDevice("tnt_a", "kc-f-1", jkt);
    expect(await read(code.jkt)).toMatchObject({ factorAcr: "app", factorAt: at });
    expect((await read(code.jkt))?.signedInWith).toBeUndefined();
    expect(await read(key.jkt)).toMatchObject({ signedInWith: "passkey" });
    expect((await read(key.jkt))?.factorAt).toBeUndefined();
    // The writer's own cache is dropped at once.
    await st.activeDevice("tnt_a", "kc-f-1", code.jkt);
    await st.factors.setFactor("tnt_a", code.id, null, at);
    expect((await st.activeDevice("tnt_a", "kc-f-1", code.jkt))?.factorAt).toBeUndefined();
    await st.revokeDevice("tnt_a", code.id, "sign_out", at);
    expect(await st.factors.setFactor("tnt_a", code.id, { acr: "passkey", at }, at)).toBe(false);
    const ledger = await db.admin.query<{ j: string }>(
      `select row_to_json(l)::text as j from audit.ledger l
        where action = 'identity.customer.device.factor'`,
    );
    expect(ledger.rows).toHaveLength(4);
    for (const { j } of ledger.rows) expect(j).not.toContain("kc-f-1");
  });

  it("a reset request: one open for an account, confirmed once, ended once, in its tenant only", async () => {
    const st = store();
    const r = reset("kc-f-2");
    const same = await Promise.all([
      st.factors.openReset("tnt_a", r),
      store().factors.openReset("tnt_a", reset("kc-f-2")),
    ]);
    expect(same.filter(Boolean)).toHaveLength(1);
    const open = (await st.factors.openResetOf("tnt_a", "kc-f-2", at))!;
    expect(open).toMatchObject({ userId: "kc-f-2", requestedAt: at });
    expect(await st.factors.openResetOf("tnt_b", "kc-f-2", at)).toBeUndefined();
    // PR-LD-53: the open requests of several accounts, in their own workspace.
    expect(await st.factors.openReset("tnt_a", reset("kc-f-2b"))).toBe(true);
    const company = ["kc-f-2", "kc-f-2b", "kc-f-2", "kc-f-none"];
    const several = await st.factors.openResetsOf("tnt_a", company, at);
    expect(several.map((x) => x.userId).sort()).toEqual(["kc-f-2", "kc-f-2b"]);
    expect(several.find((x) => x.userId === "kc-f-2")).toEqual(open);
    expect(await st.factors.openResetsOf("tnt_a", ["kc-f-2b"], at + 365 * DAY)).toEqual([]);
    expect(await st.factors.openResetsOf("tnt_b", company, at)).toEqual([]);
    expect(await st.factors.openResetsOf("tnt_a", [], at)).toEqual([]);
    await expect(
      st.factors.openResetsOf(
        "tnt_a",
        Array.from({ length: 1001 }, (_, i) => `u${i}`),
        at,
      ),
    ).rejects.toThrow(RangeError);
    expect(await st.factors.reset("tnt_b", open.id)).toBeUndefined();
    expect(await st.factors.confirmReset("tnt_b", open.id, confirmation)).toBeUndefined();
    expect(await st.factors.endReset("tnt_b", open.id, "cancelled", at)).toBe(false);
    const both = await Promise.all([
      st.factors.confirmReset("tnt_a", open.id, confirmation),
      store().factors.confirmReset("tnt_a", open.id, { ...confirmation, by: "kc-f-other" }),
    ]);
    expect(both.filter(Boolean)).toHaveLength(1);
    expect(both.find(Boolean)).toMatchObject({ opensAt: at + DAY, expiresAt: at + 8 * DAY });
    expect(await st.factors.endReset("tnt_a", open.id, "done", at)).toBe(true);
    expect(await st.factors.endReset("tnt_a", open.id, "done", at)).toBe(false);
    expect(await st.factors.openResetOf("tnt_a", "kc-f-2", at)).toBeUndefined();
    expect(await st.factors.openReset("tnt_a", reset("kc-f-2"))).toBe(true);
    const ledger = await db.admin.query<{ j: string }>(
      `select row_to_json(l)::text as j from audit.ledger l
        where action like 'identity.customer.factor.reset.%'`,
    );
    expect(ledger.rows.length).toBeGreaterThanOrEqual(8);
    for (const { j } of ledger.rows) expect(j).not.toMatch(/kc-f-(2|boss|other)/);
  });

  it("an ended request goes after 90 days and no sooner, and at once when the account closes (#363)", async () => {
    const st = store();
    const now = Date.now();
    const old = reset("kc-f-9", { requestedAt: now - 100 * DAY, expiresAt: now - 91 * DAY });
    const recent = reset("kc-f-9b", { requestedAt: now - 95 * DAY, expiresAt: now - 89 * DAY });
    const elsewhere = { ...old, id: reset("kc-f-9").id, tenantId: "tnt_b" };
    for (const r of [old, recent, elsewhere])
      expect(await st.factors.openReset(r.tenantId, r)).toBe(true);
    const cut = {
      challengesExpiredBefore: 0,
      devicesUnusedSince: 0,
      guardsEndedBefore: 0,
      sendWindowMs: 600_000,
      lockoutMs: 900_000,
      resetsEndedBefore: now - 90 * DAY,
    };
    expect(await st.purge("tnt_a", cut, 100)).toMatchObject({ resets: 1 });
    expect(await st.factors.reset("tnt_a", old.id)).toBeUndefined();
    expect(await st.factors.reset("tnt_b", elsewhere.id)).toBeDefined();
    // A caller that asks for more gets no more: PostgreSQL holds the 90 days.
    expect(await st.purge("tnt_a", { ...cut, resetsEndedBefore: now + DAY }, 100)).toMatchObject({
      resets: 0,
    });
    expect(await st.factors.reset("tnt_a", recent.id)).toBeDefined();
    // The account closes: its requests go, an open one too, and nobody else's.
    const other = reset("kc-f-9c");
    await st.factors.openReset("tnt_a", other);
    expect(await st.factors.openReset("tnt_a", reset("kc-f-9b"))).toBe(true);
    expect(await st.factors.forgetResets!("tnt_a", "kc-f-9b")).toBe(2);
    expect(await st.factors.forgetResets!("tnt_a", "kc-f-9b")).toBe(0);
    expect(await st.factors.reset("tnt_a", other.id)).toBeDefined();
    const ledger = await db.admin.query<{ j: string }>(
      `select row_to_json(l)::text as j from audit.ledger l
        where action = 'identity.customer.factor.reset.forget' or resource_id = $1`,
      [old.id],
    );
    // Asked, purged; forgotten once.
    expect(ledger.rows).toHaveLength(3);
    for (const { j } of ledger.rows) expect(j).not.toContain("kc-f-9");
  });

  it("an expired request gives way, and a factor shown ends an open one", async () => {
    const st = store();
    const old = reset("kc-f-3", { requestedAt: at - 9 * DAY, expiresAt: at - 2 * DAY });
    expect(await st.factors.openReset("tnt_a", old)).toBe(true);
    expect(await st.factors.openResetOf("tnt_a", "kc-f-3", at)).toBeUndefined();
    expect(await st.factors.confirmReset("tnt_a", old.id, confirmation)).toBeUndefined();
    const next = reset("kc-f-3");
    expect(await st.factors.openReset("tnt_a", next)).toBe(true);
    const d = device("kc-f-3");
    await st.createDevice(d);
    await st.factors.setFactor("tnt_a", d.id, null, at);
    expect(await st.factors.openResetOf("tnt_a", "kc-f-3", at)).toBeDefined();
    await st.factors.setFactor("tnt_a", d.id, { acr: "passkey", at }, at);
    expect(await st.factors.openResetOf("tnt_a", "kc-f-3", at)).toBeUndefined();
    const why = await db.admin.query<{ w: string }>(
      `select end_reason as w from connectors.customer_factor_reset
        where user_id = 'kc-f-3' order by requested_at`,
    );
    expect(why.rows.map((x) => x.w)).toEqual(["expired", "factor_shown"]);
  });

  it("a hold is seen at once by another process, in its tenant only, until it ends or is over", async () => {
    const st = store();
    const hold = (kind: "recovered" | "first", until: number) => ({
      id: toBase64Url(randomBytes(16)),
      tenantId: "tnt_a",
      userId: "kc-f-6",
      jkt: "h".repeat(43),
      kind,
      until,
    });
    const [week, minute] = [hold("recovered", at + 7 * DAY), hold("first", at + 60_000)];
    await st.factors.hold("tnt_a", week);
    await st.factors.hold("tnt_a", minute);
    const seen = async (now: number, tenant = "tnt_a") =>
      (await store().factors.holds(tenant, "kc-f-6", now)).map((x) => x.kind).sort();
    expect(await seen(at)).toEqual(["first", "recovered"]);
    expect(await store().factors.holds("tnt_a", "kc-f-6", at)).toContainEqual(week);
    expect(await seen(at, "tnt_b")).toEqual([]);
    expect(await seen(at + 61_000)).toEqual(["recovered"]);
    await st.factors.endHold("tnt_b", week.id, at);
    expect(await seen(at + 61_000)).toEqual(["recovered"]);
    await st.factors.endHold("tnt_a", week.id, at);
    expect(await seen(at)).toEqual(["first"]);
    const ledger = await db.admin.query<{ j: string }>(
      `select row_to_json(l)::text as j from audit.ledger l where resource_id = $1`,
      [week.id],
    );
    expect(ledger.rows.length).toBeGreaterThanOrEqual(2);
    for (const { j } of ledger.rows) expect(j).not.toContain("kc-f-6");
  });

  it("PostgreSQL itself refuses the short ways: no wait, one's own word, a second life, a delete", async () => {
    const st = store();
    const r = reset("kc-f-4");
    await st.factors.openReset("tnt_a", r);
    await expect(
      st.factors.confirmReset("tnt_a", r.id, { ...confirmation, opensAt: at + DAY - 1000 }),
    ).rejects.toMatchObject({ code: "23514" });
    await expect(
      st.factors.confirmReset("tnt_a", r.id, { ...confirmation, by: "kc-f-4" }),
    ).rejects.toMatchObject({ code: "23514" });
    // A wait that lies in the past is none.
    await expect(
      st.factors.confirmReset("tnt_a", r.id, {
        ...confirmation,
        at: at - 2 * DAY,
        opensAt: at - DAY,
      }),
    ).rejects.toMatchObject({ code: "42501" });
    const T = "connectors.customer_factor_reset";
    const CONFIRM = "identity.customer.factor.reset.confirm";
    const END = "identity.customer.factor.reset.end";
    await expect(
      as("tnt_a", "some.other.action", `update ${T} set ended_at = now(), end_reason = 'done'`),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(
      as("tnt_a", END, `update ${T} set opens_at = now(), ended_at = now(), end_reason = 'done'`),
    ).rejects.toMatchObject({ code: expect.stringMatching(/42501|23514/) });
    await st.factors.confirmReset("tnt_a", r.id, confirmation);
    await expect(
      as("tnt_a", CONFIRM, `update ${T} set confirmed_by = 'kc-f-x' where id = $1`, [r.id]),
    ).rejects.toMatchObject({ code: "42501" });
    await st.factors.endReset("tnt_a", r.id, "cancelled", at);
    await expect(
      as("tnt_a", END, `update ${T} set ended_at = null, end_reason = null where id = $1`, [r.id]),
    ).rejects.toMatchObject({ code: "42501" });
    // Ended just now: no other action reaches it, and a shorter wait than 90 days is none (0025).
    await as("tnt_a", END, `delete from ${T}`).catch(() => undefined);
    await as("tnt_a", "identity.customer.purge", `delete from ${T}`).catch(() => undefined);
    expect(await st.factors.reset("tnt_a", r.id)).toBeDefined();
    await expect(
      as(
        "tnt_a",
        "identity.customer.factor.reset.request",
        `insert into ${T} (id, tenant_id, user_id, jkt, requested_at, confirmed_by, confirmed_at, opens_at, expires_at)
         values ($1, 'tnt_a', 'kc-f-5', repeat('f', 43), now() - interval '3 days', 'kc-f-x', now() - interval '2 days',
                 now() - interval '1 day', now() + interval '1 day')`,
        [toBase64Url(randomBytes(16))],
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
