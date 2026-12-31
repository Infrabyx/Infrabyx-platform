// PR-LD-17 (R1-D-672; docs/phases/R1-deletion-plan.md; @IPB-02-AT-12 @IPB-02-AT-13): a customer's
// account and the accounts nobody ever signed in to, erased by `Erasures` on PostgreSQL with the
// customer IdP of the fakes. The IdPs themselves are in the contract tests.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ErasureHandler, ErasureKind, SignedErasureReport } from "@infrabyx/contracts";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { LOCAL_KMS_KEYS, LocalKms, MemoryReplayStore, newId, sha256Hex } from "@infrabyx/crypto";
import { dpopTestDevice } from "@infrabyx/crypto/dpop-test";
import { ErasureRegister, Erasures } from "@infrabyx/tenancy";
import {
  MemoryStorage,
  platformContext,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import { PgRevocationStore, contactPerson } from "../identity/common.js";
import { PgCustomerAuthStore, type CustomerIdentitySettings } from "../identity/customer.js";
import { FakeCustomerIdentity } from "../identity/fake-customer.js";
import type { AccountErasureIdp } from "../identity/account-erasure.js";

const DECISION = "R1-D-900";
const A = newId("tnt");
const B = newId("tnt");
const ADMIN = newId("usr");
const CHECK = newId("usr");
const OFFICER = newId("usr");
const API = "https://api.example.test/v1/me";
const kms = new LocalKms();

/** The fake, with a provider that can fail and that says what it was asked. */
class Idp extends FakeCustomerIdentity {
  calls: string[] = [];
  broken: Partial<AccountErasureIdp> = {};
  keeps?: string;
  atProvider(userId: string) {
    return super.erasureIdp().account(A, userId);
  }
  removeByHand(userId: string) {
    return super.erasureIdp().remove(A, userId);
  }
  protected override erasureIdp(): AccountErasureIdp {
    const real = super.erasureIdp();
    const wrap =
      <K extends Exclude<keyof AccountErasureIdp, "keeps">>(k: K) =>
      (...a: Parameters<AccountErasureIdp[K]>) => {
        this.calls.push(k);
        return ((this.broken[k] ?? real[k]) as (...x: unknown[]) => unknown)(...a);
      };
    return {
      account: wrap("account"),
      disable: wrap("disable"),
      remove: wrap("remove"),
      endSession: wrap("endSession"),
      untouched: wrap("untouched"),
      ...(this.keeps ? { keeps: this.keeps } : {}),
    } as AccountErasureIdp;
  }
}

let db: TestDatabase;
let idp: Idp;
let register: ErasureRegister;
let erasures: Erasures;
let records: Set<string>;
let own: ErasureHandler | "nothing";
let inUse: ((tx: Tx) => Promise<boolean>) | undefined;

const at = (id: string): KernelContext =>
  id === OFFICER
    ? platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", id)
    : withTenant(A, [id === ADMIN ? "ORG_ADMIN" : "ORG_CHECKER"], {
        principal: { id, subject: `sub-${id}` },
      });
const claims = (id: string): VerifiedClaims => ({
  sub: `sub-${id}`,
  uid: id,
  tid: A,
  typ: "user",
  roles: [id === ADMIN ? "ORG_ADMIN" : "ORG_CHECKER"] as never,
  acr: "aal3",
  amr: ["pwd", "hwk"],
  auth_time: Math.floor(Date.now() / 1000),
  iat: 1,
  exp: 9_999_999_999,
});
const job: KernelContext = {
  tenantId: A,
  principal: { id: "svc_erasure_job", type: "service", roles: [] },
};
const service = (tenantId: string): KernelContext => ({
  tenantId,
  principal: { id: "svc_identity", type: "service", roles: [] },
});

let phones = 0;
const phone = () => `+9198${String(++phones).padStart(8, "0")}`;
type Device = ReturnType<typeof dpopTestDevice>;
const signInProof = (d: Device) => {
  const { htm, htu } = idp.signInProofTarget;
  return d.proof({ htm, htu });
};
const ask = async (login: string, d: Device, tenantId = A) => {
  // Not what is tested here: how soon the next code may be asked for.
  await db.admin.query("delete from connectors.customer_otp_guard");
  return idp.startChallenge({ tenantId, channel: "sms", login, dpopProof: signInProof(d) });
};
const confirm = (login: string, d: Device, challengeId: string, tenantId = A) =>
  idp.verifyChallenge({
    tenantId,
    challengeId,
    code: idp.lastCode(tenantId, login)!,
    dpopProof: signInProof(d),
  });
const signIn = async (login: string, tenantId = A, d = dpopTestDevice()) => {
  const { challengeId } = await ask(login, d, tenantId);
  const s = await confirm(login, d, challengeId, tenantId);
  const request = () =>
    idp.verifyRequest({
      authorization: `DPoP ${s.accessToken}`,
      dpopProof: d.proof({ htm: "GET", htu: API, accessToken: s.accessToken }),
      method: "GET",
      url: API,
      fresh: true,
    });
  return { d, request, userId: (await request()).sub };
};
const reason = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { meta?: { reason?: string }; code?: string; message?: string }) =>
      e.meta?.reason ?? e.code ?? e.message,
  );
const TABLES = [
  "customer_device",
  "customer_known_key",
  "customer_second_login",
  "customer_verified_email",
  "customer_factor_reset",
  "customer_otp_challenge",
  "customer_unused_account",
];
const rows = async (userId: string) => {
  const out: Record<string, number> = {};
  for (const t of TABLES)
    out[t] = Number(
      (
        await db.admin.query<{ n: string }>(
          `select count(*) as n from connectors.${t} where user_id in ($1, 'factor-hold:' || $1)`,
          [userId],
        )
      ).rows[0]!.n,
    );
  return out;
};
/** Something in every table that holds an account's data. */
const fill = async (userId: string, tenantId = A) => {
  const jkt = "k".repeat(43);
  const q = (sql: string, ...v: unknown[]) => db.admin.query(sql, [tenantId, userId, ...v]);
  await q(
    "insert into connectors.customer_known_key (tenant_id, user_id, jkt, signed_out_at) values ($1, $2, $3, now())",
    jkt,
  );
  await q(
    `insert into connectors.customer_second_login (tenant_id, user_id, login_hash, channel, hint, linked_at, confirmed_at)
     values ($1, $2, $3, 'email', 'a***@example.test', now(), now())`,
    sha256Hex(`second:${userId}`),
  );
  await q(
    "insert into connectors.customer_verified_email (tenant_id, user_id, email, verified_at) values ($1, $2, 'a@example.test', now())",
  );
  await q(
    `insert into connectors.customer_otp_challenge (id, tenant_id, user_id, channel, jkt, idp_ref, expires_at)
     values ($3, $1, 'factor-hold:' || $2, 'sms', $4, '{}', now() + interval '1 hour')`,
    sha256Hex(userId).slice(0, 22),
    jkt,
  );
  await db.kernel.mutate(
    service(tenantId),
    async (tx) => {
      await tx.query(
        `insert into connectors.customer_factor_reset (id, tenant_id, user_id, jkt, requested_at, expires_at)
         values ($1, $2, $3, $4, now(), now() + interval '7 days')`,
        [sha256Hex(`reset:${userId}`).slice(0, 22), tenantId, userId, jkt],
      );
      await db.audit.record(tx, {
        action: "test.probe.write",
        resourceType: "test",
        resourceId: "test",
      });
    },
    { action: "identity.customer.factor.reset.request" },
  );
};
const age = (id: string, hours: number) =>
  db.admin.query(`
    alter table tenancy.erasure disable trigger erasure_rules;
    update tenancy.erasure set ${[
      "requested_at",
      "opens_at",
      "told_request_at",
      "told_close_at",
      "told_purge_at",
      "closed_at",
      "purge_at",
    ]
      .map((c) => `${c} = ${c} - make_interval(hours => ${hours})`)
      .join(", ")} where id = '${id}';
    alter table tenancy.erasure enable trigger erasure_rules;
    alter table tenancy.erasure_approval disable trigger erasure_approval_rules;
    update tenancy.erasure_approval set approved_at = approved_at - make_interval(hours => ${hours}) where erasure_id = '${id}';
    alter table tenancy.erasure_approval enable trigger erasure_approval_rules;`);

const closed = async (kind: ErasureKind, targets: string[]) => {
  const e = await erasures.request(at(ADMIN), claims(ADMIN), { kind, tenantId: A, targets });
  const x = { id: e.id, tenantId: A };
  await erasures.approve(at(CHECK), claims(CHECK), x);
  await erasures.run(job);
  await age(x.id, 72);
  await erasures.close(at(CHECK), claims(CHECK), x);
  return x;
};
const started = async (x: { id: string; tenantId: string }) => {
  await age(x.id, 28 * 24);
  await erasures.run(job);
  await age(x.id, 2 * 24);
  await erasures.start(at(CHECK), claims(CHECK), x);
  return x;
};
const state = async (x: { id: string; tenantId: string }) =>
  erasures.get(at(CHECK), x.tenantId, x.id);
const placesOf = (r: SignedErasureReport | null) =>
  Object.fromEntries((r?.report.places ?? []).map((p) => [p.place, [p.erased, p.left]]));

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name) values
       ($1, 'LD', 'A'), ($2, 'LD', 'B'), ('tnt_platform', 'PLATFORM', 'P')`,
    [A, B],
  );
  for (const [id, tenant, role] of [
    [ADMIN, A, "ORG_ADMIN"],
    [CHECK, A, "ORG_CHECKER"],
    [OFFICER, "tnt_platform", "PLT_SECURITY_OFFICER"],
  ]) {
    await db.admin.query('insert into tenancy."user" (id, idp_subject) values ($1, $2)', [
      id,
      `sub-${id}`,
    ]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, array[$3])",
      [tenant, id, role],
    );
  }
  await db.admin.query(`alter table tenancy.membership disable trigger membership_roles_since;
    update tenancy.membership set roles_since = '{}';
    alter table tenancy.membership enable trigger membership_roles_since`);
  register = new ErasureRegister({
    kernel: db.kernel,
    audit: db.audit,
    storage: new MemoryStorage(),
    kms,
    signingKeyId: LOCAL_KMS_KEYS.anchorSigning,
    retainDays: 125,
  });
  await register.open(at(OFFICER));
});
afterAll(() => db?.end());
const makeIdp = (settings: Partial<CustomerIdentitySettings> = {}) =>
  new Idp({
    settings,
    appEnv: "dev",
    store: new PgCustomerAuthStore({
      kernel: db.kernel,
      audit: db.audit,
      context: service,
      deviceCacheMs: 0,
    }),
    replay: new MemoryReplayStore(),
    revocations: new PgRevocationStore({
      kernel: db.kernel,
      audit: db.audit,
      context: service,
    }),
    sender: { async send() {} },
    customerRoles: ["LDC_CUSTOMER"],
    holdsNoRecord: async ({ userId }) => !records.has(userId),
  });
beforeEach(() => {
  records = new Set();
  own = "nothing";
  inUse = undefined;
  idp = makeIdp();
  build();
});
const build = () => {
  erasures = new Erasures({
    kernel: db.kernel,
    audit: db.audit,
    product: "lawdocs",
    enabled: { account: DECISION, account_list: DECISION },
    switch: {
      decisions: async () => [`lawdocs:account:${DECISION}`, `lawdocs:account_list:${DECISION}`],
      authors: async () => [],
    },
    handlers: {
      account: idp.accountErasure({
        audit: db.audit,
        own,
        ...(inUse ? { signInInUse: inUse } : {}),
      }),
      account_list: idp.unusedAccountErasure(),
    },
    checks: {
      hold: async () => "clear",
      openRequest: async () => "clear",
      retention: async () => "clear",
    },
    register,
    kms,
    signingKeyId: LOCAL_KMS_KEYS.anchorSigning,
    backupDays: 35,
    notify: async () => true,
  });
};

describe("one customer's account", () => {
  it("is closed, and after 30 days gone at the provider and in every table; nobody else is touched", async () => {
    const login = phone();
    const me = await signIn(login);
    const other = await signIn(phone());
    const elsewhere = await signIn(login, B);
    for (const [u, t] of [
      [me.userId, A],
      [other.userId, A],
      [elsewhere.userId, B],
    ] as const)
      await fill(u, t);
    const before = [await rows(other.userId), await rows(elsewhere.userId)];

    // The provider does not answer: the platform refuses the session by itself.
    idp.broken = { endSession: () => Promise.reject(new Error("503")) };
    const x = await closed("account", [me.userId]);
    idp.broken = {};
    expect(await reason(me.request())).toMatch(/^(device|revoked)$/);
    // Also where only the token is looked at: the session and everything the user was given before.
    const revoked = await db.admin.query(
      "select kind from connectors.session_revocation where subject_hash = $1 or kind = 'session' order by kind",
      [sha256Hex(`user:${me.userId}`)],
    );
    expect(revoked.rows).toEqual([{ kind: "session" }, { kind: "user" }]);
    await other.request();
    await elsewhere.request();
    // Who asks for a code learns nothing; who has proved the login is told.
    const d = dpopTestDevice();
    const { challengeId } = await ask(login, d);
    expect(await reason(confirm(login, d, challengeId))).toBe("account_closed");
    expect((await rows(me.userId)).customer_device).toBe(1);
    expect(idp.calls).not.toContain("remove");

    await started(x);
    // From the start on not even a code is sent.
    expect(await reason(ask(login, dpopTestDevice()))).toBe("account_closed");
    await erasures.run(job);
    const e = await state(x);
    expect(e.state).toBe("done");
    expect(placesOf(e.report)).toMatchObject({
      "identity:account": [1, 0],
      "connectors.customer_device": [1, 0],
      "connectors.customer_known_key": [1, 0],
      "connectors.customer_second_login": [1, 0],
      "connectors.customer_verified_email": [1, 0],
      "connectors.customer_factor_reset": [1, 0],
    });
    // Nothing is locked, and the report names no such place, unless a product keeps the longer record.
    expect(placesOf(e.report)).not.toHaveProperty("connectors.customer_sign_in_locked");
    expect(Object.values(await rows(me.userId))).toEqual(TABLES.map(() => 0));
    expect([await rows(other.userId), await rows(elsewhere.userId)]).toEqual(before);
    expect(JSON.stringify(e.report)).not.toContain(me.userId);
    const order = idp.calls.filter((c) => c !== "endSession");
    const i = order.indexOf("disable");
    expect(order.slice(i, i + 4)).toEqual(["disable", "account", "remove", "account"]);

    // The address is free: a new account with a new id. The old id is nobody's.
    const again = await signIn(login);
    expect(again.userId).not.toBe(me.userId);
    await expect(
      db.admin.query(
        `insert into connectors.customer_device (id, tenant_id, user_id, jkt, idp_session, refresh_hash)
         values ($1, $2, $3, $4, 's', $5)`,
        [newId("dev"), A, me.userId, "j".repeat(43), sha256Hex("r")],
      ),
    ).rejects.toMatchObject({ code: "55006" });
  });

  it("#423: leaves the record of the sign-ins, locked, where the product keeps it for longer", async () => {
    idp = makeIdp({ codeRecordHours: 9600, signedOutRecordDays: 400 });
    build();
    const me = await signIn(phone());
    await fill(me.userId);
    // A code for an address of the same person, kept under the other name.
    await db.admin.query(
      `insert into connectors.customer_otp_challenge (id, tenant_id, user_id, channel, jkt, idp_ref, expires_at)
       values ($1, $2, $3, 'email', $4, '{"purpose":"contact","code":"secret-hash"}', now() - interval '2 hours')`,
      ["w".repeat(22), A, contactPerson(me.userId), "k".repeat(43)],
    );
    const codes = Number(
      (
        await db.admin.query(
          "select count(*) n from connectors.customer_otp_challenge where user_id in ($1, 'factor-hold:' || $1, $2)",
          [me.userId, contactPerson(me.userId)],
        )
      ).rows[0].n,
    );
    expect(codes).toBe(3);
    const x = await started(await closed("account", [me.userId]));
    await erasures.run(job);
    const { report } = await state(x);
    expect(report?.report.state).toBe("done");
    expect(placesOf(report)).toMatchObject({
      "identity:account": [1, 0],
      "connectors.customer_device": [1, 0],
      "connectors.customer_known_key": [1, 0],
      "connectors.customer_otp_challenge": [codes, 0],
      "connectors.customer_sign_in_locked": [0, codes + 2],
    });
    expect(Object.values(await rows(me.userId))).toEqual(TABLES.map(() => 0));
    const locked = await db.admin.query<{ what: string; purpose: string | null; j: string }>(
      `select what, purpose, row_to_json(l)::text as j from connectors.customer_sign_in_locked l
        where user_id in ($1, $2) order by what, purpose nulls first`,
      [me.userId, contactPerson(me.userId)],
    );
    expect(locked.rows.map((r) => [r.what, r.purpose])).toEqual([
      ["browser", null],
      ["browser", null],
      ["code", null],
      ["code", "contact"],
      ["code", "factor-hold"],
    ]);
    for (const r of locked.rows) expect(r.j).not.toContain("secret-hash");
  });

  it("is open again after a cancellation, but not while another erasure keeps it closed", async () => {
    const login = phone();
    const me = await signIn(login);
    const x = await closed("account", [me.userId]);
    // A second mark, as of an erasure that was repeated from the register.
    const second = newId("ers");
    await db.admin.query(`
      alter table tenancy.erasure disable trigger erasure_rules;
      insert into tenancy.erasure
        select (jsonb_populate_record(e, jsonb_build_object('id', '${second}'))).*
          from tenancy.erasure e where e.id = '${x.id}';
      alter table tenancy.erasure enable trigger erasure_rules`);
    await db.kernel.mutate(
      service(A),
      async (tx) => {
        await tx.query(
          "insert into connectors.customer_account_erasure (tenant_id, account_hash, erasure_id) values ($1, $2, $3)",
          [A, sha256Hex(`customer:${me.userId}`), second],
        );
        await db.audit.record(tx, {
          action: "test.probe.write",
          resourceType: "test",
          resourceId: "test",
        });
      },
      { action: "tenancy.erasure.close" },
    );
    await erasures.cancel(at(ADMIN), x, claims(ADMIN));
    expect(await reason(signIn(login))).toBe("account_closed");
    await db.kernel.mutate(
      service(A),
      async (tx) => {
        await tx.query("delete from connectors.customer_account_erasure where erasure_id = $1", [
          second,
        ]);
        await db.audit.record(tx, {
          action: "test.probe.write",
          resourceType: "test",
          resourceId: "test",
        });
      },
      { action: "tenancy.erasure.cancel" },
    );
    expect((await signIn(login)).userId).toBe(me.userId);
  });

  it("stands still when the provider fails, deletes no row before the account, and goes on", async () => {
    const me = await signIn(phone());
    await fill(me.userId);
    const x = await started(await closed("account", [me.userId]));
    const had = await rows(me.userId);
    for (const broken of [
      { account: () => Promise.reject(new Error("503")) },
      { disable: () => Promise.reject(new Error("503")) },
      { disable: () => Promise.resolve() },
      { remove: () => Promise.reject(new Error("503")) },
      { remove: () => Promise.resolve() },
    ] as Array<Partial<AccountErasureIdp>>) {
      idp.broken = broken;
      await expect(erasures.run(job)).rejects.toThrow();
      expect(await state(x)).toMatchObject({ state: "held", heldWhy: "unknown" });
      expect(await rows(me.userId)).toEqual(had);
    }
    idp.broken = {};
    await erasures.run(job);
    await erasures.run(job);
    expect((await state(x)).state).toBe("done");
    expect(Object.values(await rows(me.userId))).toEqual(TABLES.map(() => 0));
  });

  it("goes on after a break between the removal and its own note", async () => {
    const me = await signIn(phone());
    const x = await started(await closed("account", [me.userId]));
    const host = idp as unknown as { erasureIdp(): AccountErasureIdp };
    await host.erasureIdp().remove(A, me.userId);
    await erasures.run(job);
    expect(await state(x)).toMatchObject({ state: "done" });
  });

  it("gives the id to nobody between the removal and its note, also where ids follow from the login", async () => {
    const me = await signIn(phone());
    const store = (
      idp as unknown as {
        base: { store: { erasedAccounts(t: string, ids: readonly string[]): Promise<string[]> } };
      }
    ).base.store;
    const x = await closed("account", [me.userId]);
    expect(await store.erasedAccounts(A, [me.userId, "other"])).toEqual([]);
    await started(x);
    expect(await store.erasedAccounts(A, [me.userId, "other"])).toEqual([me.userId]);
  });

  it("keeps the rows of an account that is not the one meant, and ends as incomplete", async () => {
    const me = await signIn(phone());
    await fill(me.userId);
    const x = await started(await closed("account", [me.userId]));
    const had = await rows(me.userId);
    idp.broken = {
      account: async () => ({ enabled: true, createdAt: new Date(Date.now() + 60_000) }),
    };
    await erasures.run(job);
    const e = await state(x);
    expect(e.state).toBe("incomplete");
    expect(placesOf(e.report)["identity:account"]).toEqual([0, 1]);
    expect(await rows(me.userId)).toEqual(had);
  });

  it("takes codes for a new way to sign in and for an address with it, and names all that stays", async () => {
    const me = await signIn(phone());
    for (const [i, user] of [`factor:${me.userId}`, contactPerson(me.userId)].entries())
      await db.admin.query(
        `insert into connectors.customer_otp_challenge (id, tenant_id, user_id, channel, jkt, idp_ref, expires_at)
         values ($1, $2, $3, 'email', $4, '{}', now() - interval '2 hours')`,
        [sha256Hex(`${i}${me.userId}`).slice(0, 22), A, user, "k".repeat(43)],
      );
    const x = await started(await closed("account", [me.userId]));
    await erasures.run(job);
    const e = await state(x);
    expect(e.state).toBe("done");
    expect(placesOf(e.report)["connectors.customer_otp_challenge"]).toEqual([3, 0]);
    const left = await db.admin.query(
      "select 1 from connectors.customer_otp_challenge where user_id = any($1)",
      [[`factor:${me.userId}`, contactPerson(me.userId)]],
    );
    expect(left.rows).toHaveLength(0);
    // Every table that still names the person is in the report as one that stays.
    const stay = e.report!.report.places.filter((p) => p.does === "stay").map((p) => p.place);
    const tables = await db.admin.query<{ t: string }>(
      `select table_schema || '."' || table_name || '"' as t from information_schema.tables
        where table_schema in ('audit', 'tenancy', 'connectors') and table_type = 'BASE TABLE'`,
    );
    for (const { t } of tables.rows)
      for (const what of [me.userId, sha256Hex(`user:${me.userId}`)]) {
        const n = await db.admin.query(
          `select 1 from ${t} x where strpos(to_jsonb(x)::text, $1) > 0 limit 1`,
          [what],
        );
        if (n.rows.length) expect(stay).toContain(t.replaceAll('"', ""));
      }
  });

  it("says what the provider keeps after its own deletion, and is then never done", async () => {
    const me = await signIn(phone());
    const x = await started(await closed("account", [me.userId]));
    idp.keeps = "its event store";
    build();
    await erasures.run(job);
    const e = await state(x);
    expect(e.state).toBe("incomplete");
    expect(e.report!.report.places).toContainEqual({
      place: "identity:account.history",
      does: "elsewhere",
      erased: 0,
      left: null,
      why: "its event store",
    });
  });

  it("asks for nothing when there is no such account here", async () => {
    const elsewhere = await signIn(phone(), B);
    const ask_ = (u: string) =>
      erasures.request(at(ADMIN), claims(ADMIN), { kind: "account", tenantId: A, targets: [u] });
    await expect(ask_("nobody")).rejects.toThrow("no such account");
    await expect(ask_(elsewhere.userId)).rejects.toThrow("another tenant");
  });

  it("takes the places of the product with it, and refuses one that is ours", async () => {
    expect(() => idp.accountErasure({ audit: db.audit } as never)).toThrow("own");
    const next = async () => [];
    expect(idp.workspaceAccounts(next)).toMatchObject({
      next,
      idp: { account: expect.any(Function) },
    });
    const steps: string[] = [];
    let left = 2;
    const mine = (place: string): ErasureHandler => ({
      plan: async () => [{ place, does: "erase", count: left }],
      close: async () => void steps.push("close"),
      reopen: async () => void steps.push("reopen"),
      registerExtra: async () => ({ files: 2 }),
      eraseBatch: async (_tx: Tx, w) => {
        steps.push(`erase ${w.place}`);
        const erased = left;
        left = 0;
        return { erased, finished: true };
      },
      remaining: async () => [{ place, does: "erase", count: left }],
    });
    const me = await signIn(phone());
    own = mine("connectors.customer_device");
    build();
    await expect(closed("account", [me.userId])).rejects.toThrow("a place of the platform");
    own = mine("lawdocs.profile");
    build();
    const x = await started(await closed("account", [me.userId]));
    await erasures.run(job);
    expect(steps).toEqual(["close", "erase lawdocs.profile"]);
    const e = await state(x);
    expect(e.state).toBe("done");
    expect(placesOf(e.report)["lawdocs.profile"]).toEqual([2, 0]);
  });

  it("a sign-in that is on its way is either ended by the closing or refused by it", async () => {
    const me = await signIn(phone());
    let go!: () => void;
    const wait = new Promise<void>((r) => (go = r));
    let inside!: () => void;
    const is = new Promise<void>((r) => (inside = r));
    const late = db.kernel.mutate(
      service(A),
      async (tx) => {
        await tx.query(
          `insert into connectors.customer_device (id, tenant_id, user_id, jkt, idp_session, refresh_hash)
           values ($1, $2, $3, $4, 'late', $5)`,
          [newId("dev"), A, me.userId, "l".repeat(43), sha256Hex(`late:${me.userId}`)],
        );
        await db.audit.record(tx, {
          action: "test.probe.write",
          resourceType: "test",
          resourceId: "test",
        });
        inside();
        await wait;
      },
      { action: "identity.customer.device.create" },
    );
    await is;
    const closing = closed("account", [me.userId]);
    setTimeout(go, 300);
    await late;
    await closing;
    const open = await db.admin.query(
      "select 1 from connectors.customer_device where user_id = $1 and revoked_at is null",
      [me.userId],
    );
    expect(open.rows).toHaveLength(0);
  });
});

describe("the rules of the database (connectors/0027)", () => {
  const as = (action: string, sql: string, values: unknown[]) =>
    reason(
      db.kernel.mutate(
        service(A),
        async (tx) => {
          await tx.query(sql, values);
          await db.audit.record(tx, {
            action: "test.probe.write",
            resourceType: "test",
            resourceId: "test",
          });
        },
        { action },
      ),
    );
  it("nobody but an erasure writes a mark, and no batch deletes for an account that is not its own", async () => {
    const me = await signIn(phone());
    await fill(me.userId);
    const hash = sha256Hex(`customer:${me.userId}`);
    const insert =
      "insert into connectors.customer_account_erasure (tenant_id, account_hash, erasure_id) values ($1, $2, $3)";
    for (const action of ["test", "tenancy.erasure.batch", "tenancy.erasure.cancel"])
      expect(await as(action, insert, [A, hash, newId("ers")])).toBe("42501");
    for (const action of ["test", "tenancy.erasure.batch"]) {
      for (const t of ["customer_verified_email", "customer_second_login"])
        expect(
          await as(action, `delete from connectors.${t} where user_id = $1`, [me.userId]),
        ).toBe("42501");
      await as(action, "delete from connectors.customer_factor_reset where user_id = $1", [
        me.userId,
      ]);
      await as(action, "delete from connectors.customer_otp_challenge where user_id = $1", [
        `factor-hold:${me.userId}`,
      ]);
    }
    expect(await rows(me.userId)).toMatchObject({
      customer_factor_reset: 1,
      customer_otp_challenge: 2,
    });
    // An erasure writes marks for the accounts it names, and for no other.
    const x = await closed("account", [me.userId]);
    const you = sha256Hex(`customer:${(await signIn(phone())).userId}`);
    expect(await as("tenancy.erasure.close", insert, [A, you, x.id])).toBe("42501");
    for (const action of ["test", "tenancy.erasure.close"])
      expect(
        await as(
          action,
          "update connectors.customer_account_erasure set erased_at = now() where erasure_id = $1",
          [x.id],
        ),
      ).toBe("42501");
    await started(x);
    await erasures.run(job);
    expect(await as("tenancy.erasure.batch", insert, [A, you, x.id])).toBe("42501");
    expect(
      await as(
        "tenancy.erasure.cancel",
        "delete from connectors.customer_account_erasure where erasure_id = $1",
        [x.id],
      ),
    ).toBe("42501");
  });
});

describe("accounts nobody ever signed in to", () => {
  const opened = async (days = 31) => {
    const login = phone();
    const d = dpopTestDevice();
    const { challengeId } = await ask(login, d);
    const userId = (
      await db.admin.query<{ user_id: string }>(
        "select user_id from connectors.customer_otp_challenge where id = $1",
        [challengeId],
      )
    ).rows[0]!.user_id;
    await db.admin.query(
      "update connectors.customer_unused_account set opened_at = now() - make_interval(days => $2) where user_id = $1",
      [userId, days],
    );
    await db.admin.query(
      `update connectors.customer_otp_challenge set created_at = now() - make_interval(days => $2),
              expires_at = now() - make_interval(days => $2) + interval '10 minutes' where user_id = $1`,
      [userId, days],
    );
    return { login, userId, d };
  };

  it("lists only old ones without a record, page by page", async () => {
    await db.admin.query("delete from connectors.customer_unused_account");
    const [a, b, c, young] = [await opened(), await opened(), await opened(), await opened(29)];
    records.add(b.userId);
    const used = await signIn(phone());
    const seen: string[] = [];
    let after: string | undefined;
    do {
      const page = await idp.unusedAccounts(db.kernel, service(A), {
        limit: 1,
        ...(after ? { after } : {}),
      });
      seen.push(...page.accounts.map((x) => x.userId));
      after = page.next;
    } while (after);
    expect(seen.sort()).toEqual([a.userId, c.userId].sort());
    expect(await idp.unusedAccounts(db.kernel, service(B))).toEqual({ accounts: [] });
    for (const u of [young.userId, b.userId, used.userId])
      await expect(closed("account_list", [a.userId, u])).rejects.toThrow(/in use|holds something/);
  });

  it("removes them; one that was used, or got a record, stays and is counted", async () => {
    const list = [];
    for (let i = 0; i < 25; i++) list.push(await opened());
    const [used, recorded, tied, ...rest] = list;
    const x = await closed(
      "account_list",
      list.map((a) => a.userId),
    );
    // Nothing is closed: this person comes for the first time.
    expect((await signIn(used!.login)).userId).toBe(used!.userId);
    records.add(recorded!.userId);
    await started(x);
    idp.broken = { untouched: async (_t, u) => u !== tied!.userId };
    await erasures.run(job);
    const e = await state(x);
    expect(e.state).toBe("done");
    expect(placesOf(e.report)).toMatchObject({
      "identity:account": [22, 0],
      "identity:account.used_since": [0, 3],
    });
    const there = async (u: string) =>
      (idp as unknown as { made: Map<string, unknown> }).made.has(u);
    for (const a of rest) {
      expect(await there(a.userId)).toBe(false);
      expect(Object.values(await rows(a.userId))).toEqual(TABLES.map(() => 0));
    }
    for (const a of [used!, recorded!, tied!]) expect(await there(a.userId)).toBe(true);
    // One that stays can still be used, and one that is gone starts anew.
    expect((await signIn(recorded!.login)).userId).toBe(recorded!.userId);
    expect((await signIn(rest[0]!.login)).userId).not.toBe(rest[0]!.userId);
  });

  it("finds an account as it was when its removal failed, and removes it the next time", async () => {
    const a = await opened();
    const x = await started(await closed("account_list", [a.userId]));
    const made = (idp as unknown as { made: Map<string, { enabled: boolean }> }).made;
    const untouched = async (_t: string, u: string) => made.get(u)!.enabled;
    idp.broken = { untouched, remove: () => Promise.reject(new Error("503")) };
    await expect(erasures.run(job)).rejects.toThrow("503");
    expect(made.get(a.userId)!.enabled).toBe(true);
    idp.broken = { untouched };
    await erasures.run(job);
    const e = await state(x);
    expect(e.state).toBe("done");
    expect(placesOf(e.report)["identity:account"]).toEqual([1, 0]);
    expect(made.has(a.userId)).toBe(false);
  });

  it("leaves an account whose code still works, or was asked for since the start", async () => {
    const [before, after, over] = [await opened(), await opened(), await opened()];
    const x = await closed(
      "account_list",
      [before, after, over].map((a) => a.userId),
    );
    await age(x.id, 28 * 24);
    await erasures.run(job);
    await age(x.id, 2 * 24);
    const codes: Array<[string, Device, string]> = [];
    const again = async (a: { login: string }) => {
      const d = dpopTestDevice();
      codes.push([a.login, d, (await ask(a.login, d)).challengeId]);
    };
    await again(before);
    await erasures.start(at(CHECK), claims(CHECK), x);
    await again(after);
    await erasures.run(job);
    const e = await state(x);
    expect(e.state).toBe("done");
    expect(placesOf(e.report)).toMatchObject({
      "identity:account": [1, 0],
      "identity:account.used_since": [0, 2],
    });
    for (const [login, d, id] of codes)
      expect(await confirm(login, d, id)).toMatchObject({ accessToken: expect.any(String) });
  });

  it("needs the product's answer about its records", () => {
    const bare = new Idp({
      appEnv: "dev",
      store: {} as never,
      replay: new MemoryReplayStore(),
      revocations: {} as never,
      sender: { async send() {} },
    });
    expect(() => bare.unusedAccountErasure()).toThrow("holdsNoRecord");
  });
});

describe("PR-UDF-176: another account of the product signs in with it", () => {
  /** What the product keeps of the older account: one row, by the erasure. */
  const loans = (): ErasureHandler & { left: number; calls: string[] } => {
    const h = {
      left: 1,
      calls: [] as string[],
      plan: async () => [{ place: "lending.loan", does: "erase" as const, count: h.left }],
      async close() {
        h.calls.push("close");
      },
      async reopen() {
        h.calls.push("reopen");
      },
      async eraseBatch() {
        const erased = h.left;
        h.left = 0;
        return { erased, finished: true };
      },
      remaining: async () => [{ place: "lending.loan", does: "erase" as const, count: h.left }],
    };
    return h;
  };
  /** The ledger's entries of one account, by the hash it is named with there. */
  const actions = async (userId: string) =>
    (
      await db.admin.query<{ action: string }>(
        `select action from audit.ledger where resource_id = $1
            and action like 'identity.customer.account.%' order by seq`,
        [sha256Hex(`customer:${userId}`)],
      )
    ).rows.map((r) => r.action);
  const markOf = async (id: string) =>
    (
      await db.admin.query<{ erased: boolean; kept: boolean }>(
        `select erased_at is not null as erased, kept_at is not null as kept
           from connectors.customer_account_erasure where erasure_id = $1`,
        [id],
      )
    ).rows;

  it("leaves the sign-in alone from the request on: only the product's own data goes", async () => {
    const mine = loans();
    own = mine;
    inUse = async () => true;
    idp.keeps = "the event store";
    build();
    const me = await signIn(phone());
    await fill(me.userId);
    const had = await rows(me.userId);
    const x = await closed("account", [me.userId]);
    await me.request();
    expect(await markOf(x.id)).toEqual([]);
    // It never comes back to the sign-in, whatever the product says later.
    inUse = async () => false;
    build();
    await started(x);
    await erasures.run(job);
    const e = await state(x);
    expect(e.state).toBe("done");
    const report = Object.fromEntries(e.report!.report.places.map((p) => [p.place, p]));
    expect(report["identity:account"]).toEqual({
      place: "identity:account",
      does: "stay",
      erased: 0,
      left: 1,
      why: "another account of the product signs in with it",
    });
    expect(report["connectors.customer_device"]).toMatchObject({ does: "stay", left: 1 });
    expect(report["lending.loan"]).toMatchObject({ does: "erase", erased: 1, left: 0 });
    for (const place of [
      "identity:account.history",
      "connectors.customer_account_erasure",
      "connectors.session_revocation",
    ])
      expect(report).not.toHaveProperty([place]);
    expect(await rows(me.userId)).toEqual(had);
    expect(mine.calls).toEqual(["close"]);
    expect(idp.calls).not.toContain("disable");
    expect(idp.calls).not.toContain("endSession");
    expect(await actions(me.userId)).toEqual(["identity.customer.account.stays"]);
    await me.request();
  });

  it("is asked again at the closing", async () => {
    let used = false;
    const mine = loans();
    own = mine;
    inUse = async () => used;
    build();
    const me = await signIn(phone());
    const e = await erasures.request(at(ADMIN), claims(ADMIN), {
      kind: "account",
      tenantId: A,
      targets: [me.userId],
    });
    const x = { id: e.id, tenantId: A };
    await erasures.approve(at(CHECK), claims(CHECK), x);
    await erasures.run(job);
    await age(x.id, 72);
    used = true;
    await erasures.close(at(CHECK), claims(CHECK), x);
    await me.request();
    used = false;
    await started(x);
    await erasures.run(job);
    const done = await state(x);
    expect(done.state).toBe("done");
    expect(placesOf(done.report)).toMatchObject({
      "identity:account": [0, 1],
      "lending.loan": [1, 0],
    });
    expect(idp.calls).not.toContain("remove");
    await me.request();
  });

  it("is asked before the removal, and people sign in again when it stays", async () => {
    let used = false;
    own = loans();
    inUse = async () => used;
    build();
    const login = phone();
    const me = await signIn(login);
    const x = await closed("account", [me.userId]);
    expect(await reason(me.request())).not.toBeNull();
    await started(x);
    expect(await reason(signIn(login))).toBe("account_closed");
    used = true;
    await erasures.run(job);
    const e = await state(x);
    expect(e.state).toBe("done");
    expect(placesOf(e.report)["identity:account"]).toEqual([0, 1]);
    expect(await markOf(x.id)).toEqual([{ erased: false, kept: true }]);
    expect((await signIn(login)).userId).toBe(me.userId);
  });

  it("goes when nobody else uses it, and a cancellation says nothing of a sign-in that stayed", async () => {
    own = loans();
    inUse = async () => false;
    build();
    const me = await signIn(phone());
    const x = await started(await closed("account", [me.userId]));
    await erasures.run(job);
    const e = await state(x);
    expect(e.state).toBe("done");
    expect(placesOf(e.report)["identity:account"]).toEqual([1, 0]);

    const mine = loans();
    own = mine;
    inUse = async () => true;
    build();
    const other = await signIn(phone());
    const y = await closed("account", [other.userId]);
    await erasures.cancel(at(ADMIN), y, claims(ADMIN));
    expect(mine.calls).toEqual(["close", "reopen"]);
    expect(await actions(other.userId)).toEqual(["identity.customer.account.stays"]);
    await other.request();
  });

  it("stops without a clear answer, and needs the product's own handler", async () => {
    const mine = loans();
    own = mine;
    const me = await signIn(phone());
    const ask_ = () =>
      erasures.request(at(ADMIN), claims(ADMIN), {
        kind: "account",
        tenantId: A,
        targets: [me.userId],
      });
    for (const answer of [undefined, null, "no", 0]) {
      inUse = async () => answer as never;
      build();
      await expect(ask_()).rejects.toThrow("did not say");
    }
    inUse = async () => {
      throw new Error("no answer");
    };
    build();
    await expect(ask_()).rejects.toThrow("no answer");
    // Nothing of the older account is left: there is nothing to ask for.
    mine.left = 0;
    inUse = async () => true;
    build();
    await expect(ask_()).rejects.toThrow("holds nothing else");
    own = "nothing";
    expect(build).toThrow("own");
  });

  it("stays in a repetition of an erasure that had left it", async () => {
    own = loans();
    inUse = async () => false;
    const h = idp.accountErasure({ audit: db.audit, own, signInInUse: inUse });
    const me = await signIn(phone());
    const x = await closed("account", [me.userId]);
    const base = {
      id: x.id,
      tenantId: A,
      targets: [me.userId],
      cutoff: new Date(),
      plan: [{ place: "identity:account", does: "erase" as const, count: 1 }],
    };
    const seen = await db.kernel.read(service(A), (tx) => h.registerExtra!(tx, base));
    expect(seen).toEqual({ sign_in_stays: false });
    // An erasure without a mark: the closing had left the sign-in.
    const none = { ...base, id: newId("ers") };
    expect(await db.kernel.read(service(A), (tx) => h.registerExtra!(tx, none))).toEqual({
      sign_in_stays: true,
    });
    await db.kernel.mutate(
      service(A),
      (tx) => h.close(tx, { ...none, extra: { sign_in_stays: true } }),
      { action: "tenancy.erasure.repeat" },
    );
    expect(await markOf(none.id)).toEqual([]);
  });

  it("does not ask a repetition of an erasure that had closed it: it closes again", async () => {
    own = loans();
    inUse = async () => true;
    build();
    const h = idp.accountErasure({ audit: db.audit, own, signInInUse: inUse });
    const me = await signIn(phone());
    for (const extra of [{ sign_in_stays: false }, {}]) {
      const id = newId("ers");
      const w = {
        id,
        tenantId: A,
        targets: [me.userId],
        cutoff: new Date(),
        plan: [{ place: "identity:account", does: "erase" as const, count: 1 }],
        extra,
      };
      // No erasure of this id exists, so the mark that it tries to write is refused.
      await expect(
        db.kernel.mutate(service(A), (tx) => h.close(tx, w), { action: "tenancy.erasure.repeat" }),
      ).rejects.toThrow("written by an erasure only");
    }
  });

  it("never keeps a sign-in that a broken removal has switched off, or that is gone", async () => {
    let used = false;
    own = loans();
    inUse = async () => used;
    build();
    const login = phone();
    const me = await signIn(login);
    await fill(me.userId);
    const x = await started(await closed("account", [me.userId]));
    idp.broken.remove = async () => {
      throw new Error("the provider is away");
    };
    await erasures.run(job).catch(() => undefined);
    expect((await idp.atProvider(me.userId))?.enabled).toBe(false);
    used = true;
    await erasures.run(job).catch(() => undefined);
    expect((await state(x)).endedAt).toBeNull();
    expect(await markOf(x.id)).toEqual([{ erased: false, kept: false }]);
    // Gone at the provider: nobody uses it, whatever the product says.
    idp.broken = {};
    await idp.removeByHand(me.userId);
    await erasures.run(job);
    const e = await state(x);
    expect(e.state).toBe("done");
    expect(placesOf(e.report)["identity:account"]![1]).toBe(0);
    expect(Object.values(await rows(me.userId)).every((n) => n === 0)).toBe(true);
  });

  it("erases the rows when the account that was left is gone at the provider", async () => {
    let used = false;
    own = loans();
    inUse = async () => used;
    build();
    const me = await signIn(phone());
    await fill(me.userId);
    const e = await erasures.request(at(ADMIN), claims(ADMIN), {
      kind: "account",
      tenantId: A,
      targets: [me.userId],
    });
    const x = { id: e.id, tenantId: A };
    await erasures.approve(at(CHECK), claims(CHECK), x);
    await erasures.run(job);
    await age(x.id, 72);
    used = true;
    await erasures.close(at(CHECK), claims(CHECK), x);
    expect(await markOf(x.id)).toEqual([]);
    await started(x);
    await idp.removeByHand(me.userId);
    await erasures.run(job);
    expect((await state(x)).state).toBe("done");
    expect(await markOf(x.id)).toEqual([{ erased: true, kept: false }]);
    expect(Object.values(await rows(me.userId)).every((n) => n === 0)).toBe(true);
  });

  it.each(["closing", "removal"])(
    "asks nobody to clear the provider's history of a live account: %s",
    async (when) => {
      let used = false;
      own = loans();
      inUse = async () => used;
      idp.keeps = "the event store";
      build();
      const me = await signIn(phone());
      const e = await erasures.request(at(ADMIN), claims(ADMIN), {
        kind: "account",
        tenantId: A,
        targets: [me.userId],
      });
      expect(e.plan.map((p) => p.place)).toContain("identity:account.history");
      const x = { id: e.id, tenantId: A };
      await erasures.approve(at(CHECK), claims(CHECK), x);
      await erasures.run(job);
      await age(x.id, 72);
      used = when === "closing";
      await erasures.close(at(CHECK), claims(CHECK), x);
      await started(x);
      used = true;
      await erasures.run(job);
      const done = await state(x);
      expect(done.state).toBe("done");
      expect(
        done.report!.report.places.find((p) => p.place === "identity:account.history"),
      ).toMatchObject({ does: "stay", why: "another account of the product signs in with it" });
    },
  );
});
