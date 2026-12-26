// What every erasure shares, on PostgreSQL (docs/phases/R1-deletion-plan.md; R1-D-667; tenancy/0051):
// @IPB-02-AT-12 @IPB-02-AT-13: two switches, other people, fresh proofs, the waits, the 30 days,
// cancelling, what stops it, the register outside the database, the report, and a restored database.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { Erasure, ErasureKind, ErasureNotice } from "@infrabyx/contracts";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { LOCAL_KMS_KEYS, canonicalize, LocalKms, newId, verifyRecord } from "@infrabyx/crypto";
import { SettingsService, PgSettingsStore } from "@infrabyx/config/settings";
import { MemoryStorage } from "@infrabyx/fakes";
import {
  ERASURE_SETTING,
  ErasureRegister,
  ErasureRestore,
  Erasures,
  PgKernel,
  erasureSwitch,
  lockErasures,
  type ErasureOptions,
} from "@infrabyx/tenancy";
import { lintRls } from "@infrabyx/tenancy/rls-lint";
import { agentContext, platformContext, withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const P = "tnt_platform";
const people: Record<string, { tenant: string; roles: string[] }> = {};
const person = (tenant: string, ...roles: string[]) => {
  const id = newId("usr");
  people[id] = { tenant, roles };
  return id;
};
const [A, B, SOLO] = [newId("tnt"), newId("tnt"), newId("tnt")];
const [OWNER, ADMIN, CHECK, CHECK2, MEMBER] = [
  person(A, "ORG_OWNER"),
  person(A, "ORG_ADMIN"),
  person(A, "ORG_CHECKER"),
  person(A, "ORG_CHECKER"),
  person(A, "ORG_MEMBER"),
];
const OWNER_B = person(B, "ORG_OWNER");
const ALONE = person(SOLO, "ORG_OWNER");
const [ROOT, ROOT2, OFFICER, OFFICER2, DPO] = [
  person(P, "PLT_SUPER_ADMIN"),
  person(P, "PLT_SUPER_ADMIN"),
  person(P, "PLT_SECURITY_OFFICER"),
  person(P, "PLT_SECURITY_OFFICER"),
  person(P, "PLT_DPO"),
];
const DECISION = "R1-D-900";
const KINDS: ErasureKind[] = ["account", "account_list", "objects", "workspace"];

let db: TestDatabase;
let kernel: PgKernel;
let storage: MemoryStorage;
let register: ErasureRegister;
let erasures: Erasures;
let decisions: string[];
let authors: string[];
let told: ErasureNotice[];
let reached: boolean;
let answers: { hold: unknown; openRequest: unknown; retention: unknown };
let broken: string | null;
const kms = new LocalKms();

const at = (id: string): KernelContext => {
  const { tenant, roles } = people[id]!;
  return tenant === P
    ? platformContext(roles, P, id)
    : withTenant(tenant, roles, { principal: { id, subject: `sub-${id}` } });
};
const claims = (id: string, over: Partial<VerifiedClaims> = {}): VerifiedClaims => ({
  sub: `sub-${id}`,
  uid: id,
  tid: people[id]!.tenant,
  typ: "user",
  roles: people[id]!.roles as never,
  acr: "aal3",
  amr: ["pwd", "hwk"],
  auth_time: Math.floor(Date.now() / 1000),
  iat: 1,
  exp: 9_999_999_999,
  ...over,
});
const job = (tenantId: string): KernelContext => ({
  tenantId,
  principal: { id: "svc_erasure_job", type: "service", roles: [] },
});
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; meta?: { refusal?: string }; message?: string }) =>
      e.meta?.refusal ?? e.code ?? e.message,
  );
/** Move an erasure into the past, round its triggers, as the passing of time would. */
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
const files = async (tenant: string) =>
  (
    await db.admin.query<{ id: string }>(
      "select id from docs.file where tenant_id = $1 order by id",
      [tenant],
    )
  ).rows.map((r) => r.id);
const ledger = async (id: string) =>
  (
    await db.admin.query<{ action: string }>(
      "select action from audit.ledger where resource_id = $1 order by seq",
      [id],
    )
  ).rows.map((r) => r.action.replace("tenancy.erasure.", ""));
const count = async (tx: Tx, targets: readonly string[]) =>
  Number(
    (
      await tx.query<{ n: string }>(
        "select count(*) as n from docs.file where tenant_id = $1 and (owner = any($2::text[]) or $1 = any($2::text[]))",
        [tx.ctx.tenantId, targets],
      )
    ).rows[0]!.n,
  );
/** Erases rows of docs.file by owner; what it does not reach is named. */
const handler: NonNullable<ErasureOptions["handlers"]["account"]> = {
  async plan(tx, w) {
    return [
      { place: "docs.file", does: "erase", count: await count(tx, w.targets) },
      { place: "audit.ledger", does: "stay", count: null, why: "the ledger stays (IPB-02-24)" },
    ];
  },
  async close(tx, w) {
    await tx.query(
      "update docs.file set closed = true where owner = any($1::text[]) or tenant_id = any($1::text[])",
      [w.targets],
    );
  },
  async reopen(tx, w) {
    await tx.query(
      "update docs.file set closed = false where owner = any($1::text[]) or tenant_id = any($1::text[])",
      [w.targets],
    );
  },
  async eraseBatch(tx, w) {
    if (broken === w.place) throw new Error("the disk is full");
    const r = await tx.query(
      `delete from docs.file where id in (select id from docs.file
         where tenant_id = $1 and (owner = any($2::text[]) or $1 = any($2::text[])) and made_at <= $3 order by id limit $4)`,
      [tx.ctx.tenantId, w.targets, w.cutoff, w.size],
    );
    return { erased: r.rowCount ?? 0, finished: (r.rowCount ?? 0) < w.size };
  },
  async remaining(tx, w) {
    return this.plan(tx, w);
  },
};
const build = (over: Partial<ErasureOptions> = {}): Erasures =>
  new Erasures({
    kernel,
    audit: db.audit,
    product: "docs",
    enabled: Object.fromEntries(KINDS.map((k) => [k, DECISION])),
    switch: { decisions: async () => decisions, authors: async () => authors },
    handlers: Object.fromEntries(KINDS.map((k) => [k, handler])),
    checks: {
      hold: async () => answers.hold as "clear",
      openRequest: async () => answers.openRequest as "clear",
      retention: async () => answers.retention as "clear",
    },
    register,
    kms,
    signingKeyId: LOCAL_KMS_KEYS.anchorSigning,
    backupDays: 35,
    notify: async (n) => {
      told.push(n);
      return reached;
    },
    ...over,
  });
const seed = (tenant: string, owner: string, n: number) =>
  db.admin.query(
    `insert into docs.file (tenant_id, id, owner) select $1, $2 || '-' || g, $2 from generate_series(1, $3) g`,
    [tenant, owner, n],
  );
let n = 0;
/** An account of A with three files, and the request for it. */
const asked = async (by = ADMIN, kind: ErasureKind = "account") => {
  const target = `cust${++n}`;
  await seed(people[by]!.tenant === P ? A : people[by]!.tenant, target, 3);
  const e = await erasures.request(at(by), { kind, tenantId: A, targets: [target] });
  return { target, id: e.id, tenantId: A, e };
};
const approved = async (by = CHECK) => {
  const x = await asked();
  await erasures.approve(at(by), claims(by), x);
  return x;
};
const closed = async () => {
  const x = await approved();
  await erasures.run(job(A));
  await age(x.id, 72);
  await erasures.close(at(CHECK), claims(CHECK), x);
  return x;
};
/** Ready for the start: 30 days after the closing, with the message sent. */
const ripe = async () => {
  const x = await closed();
  await age(x.id, 28 * 24);
  await erasures.run(job(A));
  await age(x.id, 2 * 24);
  return x;
};

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name) values
       ($1, 'EQ', 'A'), ($2, 'EQ', 'B'), ($3, 'EQ', 'S'), ($4, 'PLATFORM', 'P')`,
    [A, B, SOLO, P],
  );
  for (const [id, { tenant, roles }] of Object.entries(people)) {
    await db.admin.query('insert into tenancy."user" (id, idp_subject) values ($1, $2)', [
      id,
      `sub-${id}`,
    ]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, $3)",
      [tenant, id, roles],
    );
  }
  // They held their roles long before anybody noted since when.
  await db.admin.query(`alter table tenancy.membership disable trigger membership_roles_since;
    update tenancy.membership set roles_since = '{}';
    alter table tenancy.membership enable trigger membership_roles_since`);
  await db.admin.query(`
    create schema docs;
    create table docs.file (tenant_id text not null, id text primary key, owner text not null,
      closed boolean not null default false, made_at timestamptz not null default clock_timestamp());
    alter table docs.file enable row level security; alter table docs.file force row level security;
    create policy t on docs.file using (tenant_id = current_setting('app.tenant_id', true)) with check (tenant_id = current_setting('app.tenant_id', true));
    grant usage on schema docs to app_rw;
    grant select, insert, update, delete on docs.file to app_rw;`);
  kernel = new PgKernel({ pool: db.pool, audit: db.audit });
  storage = new MemoryStorage();
  register = new ErasureRegister({
    kernel,
    audit: db.audit,
    storage,
    kms,
    signingKeyId: LOCAL_KMS_KEYS.anchorSigning,
    retainDays: 125,
  });
  await register.open(at(OFFICER));
});
afterAll(() => db?.end());
beforeEach(() => {
  decisions = KINDS.map((k) => `docs:${k}:${DECISION}`);
  authors = [];
  told = [];
  reached = true;
  answers = { hold: "clear", openRequest: "clear", retention: "clear" };
  broken = null;
  erasures = build();
});

describe("the switches", () => {
  it("both are off by default, and each alone keeps it off, at every step", async () => {
    const settings = new SettingsService({
      kernel,
      product: "docs",
      store: new PgSettingsStore(),
      audit: db.audit,
    });
    expect(await erasureSwitch(settings, kernel).decisions()).toEqual([]);
    expect(await erasureSwitch(settings, kernel).authors()).toEqual([]);
    const ask = () => refusal(asked());
    decisions = [];
    expect(await ask()).toBe("switched_off");
    decisions = [`docs:account:R1-D-901`, `other:account:${DECISION}`, `docs:objects:${DECISION}`];
    expect(await ask()).toBe("switched_off");
    decisions = [`docs:account:${DECISION}`];
    erasures = build({ enabled: {} });
    expect(await ask()).toBe("switched_off");
    erasures = build();
    const x = await asked();
    decisions = [];
    expect(await refusal(erasures.approve(at(CHECK), claims(CHECK), x))).toBe("switched_off");
    decisions = [`docs:account:${DECISION}`];
    await erasures.approve(at(CHECK), claims(CHECK), x);
    decisions = [];
    expect(await refusal(erasures.close(at(CHECK), claims(CHECK), x))).toBe("switched_off");
    expect(await refusal(erasures.start(at(CHECK), claims(CHECK), x))).toBe("switched_off");
    // It can always be cancelled.
    expect((await erasures.cancel(at(OWNER), x)).state).toBe("cancelled");
  });

  it("whoever wrote or decided a value of the setting takes no part", async () => {
    await db.admin.query(
      `insert into config.setting_change (id, ledger_id, key, tier, new_value, version, actor_id, mc_request_id)
       values ($1, 'led_x', $2, 'PLATFORM', '[]', 1, $3, null)`,
      [newId("sch" as never), ERASURE_SETTING, ROOT],
    );
    const settings = new SettingsService({
      kernel,
      product: "docs",
      store: new PgSettingsStore(),
      audit: db.audit,
    });
    expect(await erasureSwitch(settings, kernel).authors()).toEqual([ROOT]);
    authors = [ADMIN];
    expect(await refusal(asked())).toBe("switch_author");
    authors = [];
    const x = await asked();
    authors = [`sub-${CHECK}`];
    expect(await refusal(erasures.approve(at(CHECK), claims(CHECK), x))).toBe("switch_author");
    await erasures.cancel(at(ADMIN), x);
  });
});

describe("@IPB-02-AT-12 people", () => {
  it("one asks, another approves; nobody twice, no agent, no service, nobody without the role", async () => {
    for (const ctx of [
      agentContext(A, ["ORG_ADMIN"]),
      { ...at(ADMIN), principal: { ...at(ADMIN).principal, type: "service" as const } },
      { ...at(ADMIN), breakGlassGrantId: "bgr_1" },
      { ...at(ADMIN), act: { sub: "x", sessionId: "y" } },
    ])
      expect(
        await refusal(erasures.request(ctx, { kind: "account", tenantId: A, targets: ["c"] })),
      ).toMatch(/^(not_a_person|IPB-SEC-00[59])$/);
    for (const id of [MEMBER, CHECK, OFFICER])
      expect(
        await refusal(erasures.request(at(id), { kind: "account", tenantId: A, targets: ["c"] })),
      ).toBe("role");
    // A token that says administrator for somebody whose list does not.
    const stale = withTenant(A, ["ORG_ADMIN"], { principal: { id: MEMBER } });
    expect(
      await refusal(erasures.request(stale, { kind: "account", tenantId: A, targets: ["c"] })),
    ).toBe("role");
    const x = await asked();
    expect(await refusal(erasures.approve(at(ADMIN), claims(ADMIN), x))).toBe("same_person");
    expect(await refusal(erasures.approve(at(MEMBER), claims(MEMBER), x))).toBe("role_since");
    expect(await refusal(erasures.approve(at(OWNER_B), claims(OWNER_B), x))).toMatch(/not found/);
    const e = await erasures.approve(at(CHECK), claims(CHECK), x);
    expect(e.state).toBe("approved");
    expect(e.opensAt!.getTime() - e.approvals[0]!.at.getTime()).toBe(72 * 3_600_000);
    expect(await refusal(erasures.approve(at(OWNER), claims(OWNER), x))).toMatch(/no longer waits/);
    await erasures.cancel(at(OWNER), x);
  });

  it("two accounts of one person count once, and each proof is fresh and the person's own", async () => {
    const x = await asked();
    erasures = build({
      samePerson: async (a, b) => [a.id, b.id].sort().join() === [ADMIN, OWNER].sort().join(),
    });
    expect(await refusal(erasures.approve(at(OWNER), claims(OWNER), x))).toBe("same_person");
    const old = claims(CHECK, { auth_time: Math.floor(Date.now() / 1000) - 301 });
    expect(await refusal(erasures.approve(at(CHECK), old, x))).toBe("fresh_sign_in");
    expect(await refusal(erasures.approve(at(CHECK), claims(OWNER), x))).toBe("passkey_person");
    await erasures.cancel(at(OWNER), x);
  });

  it("a checker who got the role after the request does not count", async () => {
    const x = await asked();
    await db.admin.query(
      "update tenancy.membership set roles = '{ORG_MEMBER,ORG_CHECKER}' where user_id = $1",
      [MEMBER],
    );
    const now = withTenant(A, ["ORG_CHECKER"], {
      principal: { id: MEMBER, subject: `sub-${MEMBER}` },
    });
    expect(await refusal(erasures.approve(now, claims(MEMBER), x))).toBe("role_since");
    // The date cannot be written by hand, and a role that is kept keeps its date.
    await db.admin.query(
      `update tenancy.membership set roles_since = '{"ORG_CHECKER": "2020-01-01T00:00:00Z"}' where user_id = $1`,
      [MEMBER],
    );
    expect(await refusal(erasures.approve(now, claims(MEMBER), x))).toBe("role_since");
    await db.admin.query(
      "update tenancy.membership set roles = '{ORG_MEMBER}' where user_id = $1",
      [MEMBER],
    );
    await erasures.cancel(at(ADMIN), x);
  });

  it("the platform fills only the places that the workspace cannot, with a hardware passkey", async () => {
    const x = await asked(DPO);
    expect(await refusal(erasures.approve(at(ROOT), claims(ROOT), x))).toBe("own_checkers_first");
    await erasures.cancel(at(OWNER), x);

    const w = await erasures.request(at(ALONE), {
      kind: "workspace",
      tenantId: SOLO,
      targets: [SOLO],
    });
    const it_ = { tenantId: SOLO, id: w.id };
    expect(await refusal(erasures.approve(at(ALONE), claims(ALONE), it_))).toBe("same_person");
    expect(await refusal(erasures.approve(at(ROOT), claims(ROOT, { amr: ["pwd"] }), it_))).toBe(
      "passkey",
    );
    expect(await refusal(erasures.approve(at(DPO), claims(DPO), it_))).toBe("role_since");
    expect((await erasures.approve(at(ROOT), claims(ROOT), it_)).state).toBe("requested");
    expect(await refusal(erasures.approve(at(ROOT), claims(ROOT), it_))).toBe("same_person");
    const e = await erasures.approve(at(OFFICER), claims(OFFICER), it_);
    expect(e.state).toBe("approved");
    expect(e.opensAt!.getTime() - e.approvals[1]!.at.getTime()).toBe(168 * 3_600_000);
    expect((await erasures.cancel(at(OFFICER2), it_)).state).toBe("cancelled");
  });

  it("a workspace is asked for by its owner alone, and approved by two", async () => {
    const ask = (id: string) =>
      erasures.request(at(id), { kind: "workspace", tenantId: A, targets: [A] });
    expect(await refusal(ask(ADMIN))).toBe("role");
    expect(await refusal(ask(ROOT))).toBe("role");
    const w = await ask(OWNER);
    const x = { tenantId: A, id: w.id };
    expect((await erasures.approve(at(ADMIN), claims(ADMIN), x)).state).toBe("requested");
    expect((await erasures.approve(at(CHECK), claims(CHECK), x)).state).toBe("approved");
    expect(await refusal(asked())).toMatch(/open already/);
    await erasures.cancel(at(OWNER), x);
  });
});

describe("@IPB-02-AT-13 the waits", () => {
  it("nothing closes before the wait and its message, and nothing is purged before the 30 days", async () => {
    const x = await approved();
    const close = () => refusal(erasures.close(at(CHECK), claims(CHECK), x));
    const start = () => refusal(erasures.start(at(CHECK), claims(CHECK), x));
    expect(await close()).toBe("wait");
    expect(await refusal(erasures.close(at(CHECK), claims(CHECK), x))).toBe("wait");
    await age(x.id, 72);
    expect(await close()).toBe("notice");
    await erasures.run(job(A));
    expect(told.map((t) => t.notice)).toEqual(["requested", "closing"]);
    expect(await close()).toBe("notice");
    await age(x.id, 48);
    expect(await refusal(erasures.close(at(OWNER), claims(OWNER), x))).toBe("not_a_checker");
    const e = await erasures.close(at(CHECK), claims(CHECK), x);
    expect(e.purgeAt!.getTime() - e.closedAt!.getTime()).toBeGreaterThanOrEqual(30 * 86_400_000);
    expect(await start()).toBe("wait");
    await age(x.id, 30 * 24);
    expect(await start()).toBe("notice");
    expect(await files(A)).toContain(`${x.target}-1`);
    await erasures.cancel(at(OWNER), x, claims(OWNER));
    const open = await db.admin.query("select 1 from docs.file where owner = $1 and closed", [
      x.target,
    ]);
    expect(open.rows).toHaveLength(0);
  });

  it("a message that did not reach everybody is not noted, and the job sends it again", async () => {
    reached = false;
    const x = await asked();
    reached = true;
    await erasures.run(job(A));
    const r = await db.admin.query("select told_request_at from tenancy.erasure where id = $1", [
      x.id,
    ]);
    expect(r.rows[0]).not.toEqual({ told_request_at: null });
    expect(told.filter((t) => t.erasureId === x.id)).toHaveLength(2);
    await erasures.cancel(at(ADMIN), x);
  });

  it("an approval lapses after 14 days, and closed data opens again", async () => {
    const x = await closed();
    await age(x.id, 44 * 24);
    expect(await refusal(erasures.start(at(CHECK), claims(CHECK), x))).toMatch(/lapsed/);
    expect((await erasures.run(job(A))).find((r) => r.id === x.id)?.state).toBe("lapsed");
    const f = await db.admin.query("select closed from docs.file where owner = $1", [x.target]);
    expect(f.rows).toEqual([{ closed: false }, { closed: false }, { closed: false }]);
    expect(await ledger(x.id)).toEqual(
      expect.arrayContaining(["request", "approve", "close", "lapse"]),
    );
  });

  it("each of the three people cancels, alone; nobody else, and closed data needs a fresh proof", async () => {
    const x = await closed();
    expect(await refusal(erasures.cancel(at(CHECK2), x, claims(CHECK2)))).toBe("role");
    expect(await refusal(erasures.cancel(at(OWNER), x))).toBe("fresh_sign_in");
    expect((await erasures.cancel(at(OWNER), x, claims(OWNER))).state).toBe("cancelled");
    const y = await asked();
    expect((await erasures.cancel(at(ADMIN), y)).state).toBe("cancelled");
    const z = await asked();
    expect(await refusal(erasures.cancel(at(ROOT), z))).toBe("role");
    expect((await erasures.cancel(at(OFFICER), z)).state).toBe("cancelled");
    expect(await refusal(erasures.cancel(at(OFFICER), z))).toMatch(/ended/);
  });
});

describe("what stops it", () => {
  it.each([
    ["hold", "hold"],
    ["openRequest", "open_request"],
    ["retention", "retention"],
  ] as const)(
    "%s stops the request, the approval, the closing, the start and each batch",
    async (k, why) => {
      const on = () => (answers[k] = "stop");
      const off = () => (answers[k] = "clear");
      on();
      expect(await refusal(asked())).toBe(why);
      off();
      const x = await asked();
      on();
      expect(await refusal(erasures.approve(at(CHECK), claims(CHECK), x))).toBe(why);
      off();
      await erasures.approve(at(CHECK), claims(CHECK), x);
      await erasures.run(job(A));
      await age(x.id, 72);
      on();
      expect(await refusal(erasures.close(at(CHECK), claims(CHECK), x))).toBe(why);
      off();
      await erasures.close(at(CHECK), claims(CHECK), x);
      await age(x.id, 28 * 24);
      await erasures.run(job(A));
      await age(x.id, 48);
      on();
      expect(await refusal(erasures.start(at(CHECK), claims(CHECK), x))).toBe(why);
      off();
      await erasures.start(at(CHECK), claims(CHECK), x);
      await erasures.run(job(A), { batches: 1, size: 1 });
      on();
      expect((await erasures.run(job(A), { size: 1 })).find((r) => r.id === x.id)?.state).toBe(
        "held",
      );
      expect(await erasures.get(at(OWNER), A, x.id)).toMatchObject({ state: "held", heldWhy: why });
      expect((await files(A)).filter((f) => f.startsWith(`${x.target}-`))).toHaveLength(2);
      off();
      expect((await erasures.run(job(A), { size: 1 })).find((r) => r.id === x.id)?.state).toBe(
        "done",
      );
      expect((await files(A)).filter((f) => f.startsWith(`${x.target}-`))).toHaveLength(0);
    },
  );

  it("an answer that is not clear, and a check that fails, erase nothing", async () => {
    for (const a of [undefined, true, null, "no", {}]) {
      answers.hold = a;
      expect(await refusal(asked())).toBe("unknown");
    }
    answers.hold = "clear";
    const x = await ripe();
    await erasures.start(at(CHECK), claims(CHECK), x);
    erasures = build({
      checks: {
        hold: async () => {
          throw new Error("no connection");
        },
        openRequest: async () => "clear",
        retention: async () => "clear",
      },
    });
    expect(await refusal(erasures.run(job(A)))).toBe("no connection");
    expect((await files(A)).filter((f) => f.startsWith(`${x.target}-`))).toHaveLength(3);
    erasures = build();
    await erasures.run(job(A));
    expect(() => build({ checks: { hold: async () => "clear" } as never })).toThrow(/openRequest/);
  });

  it("a hold that is being placed and a batch wait for each other", async () => {
    const x = await ripe();
    await erasures.start(at(CHECK), claims(CHECK), x);
    let placed!: () => void;
    const wait = new Promise<void>((r) => (placed = r));
    let locked!: () => void;
    const has = new Promise<void>((r) => (locked = r));
    const placing = kernel.mutate(at(OWNER), async (tx) => {
      await lockErasures(tx);
      locked();
      await wait;
      answers.hold = "stop";
      await db.audit.record(tx, { action: "hold.place", resourceType: "hold", resourceId: "h" });
    });
    await has;
    const run = erasures.run(job(A));
    await new Promise((r) => setTimeout(r, 200));
    placed();
    await placing;
    expect((await run).find((r) => r.id === x.id)?.state).toBe("held");
    expect((await files(A)).filter((f) => f.startsWith(`${x.target}-`))).toHaveLength(3);
    answers.hold = "clear";
    await erasures.run(job(A));
  });
});

describe("the purge", () => {
  it("goes on where it stopped, ends once, and its signed report names no person", async () => {
    await seed(B, "other", 2);
    const before = await files(B);
    const x = await ripe();
    const e = await erasures.start(at(CHECK), claims(CHECK), x);
    expect(e.state).toBe("running");
    expect(await refusal(erasures.cancel(at(OWNER), x, claims(OWNER)))).toMatch(/started/);
    broken = "docs.file";
    expect(await refusal(erasures.run(job(A)))).toBe("the disk is full");
    broken = null;
    await erasures.run(job(A), { batches: 1, size: 2 });
    // Newer than the start: it is not this erasure's to touch, so it cannot end as done.
    await db.admin.query("insert into docs.file (tenant_id, id, owner) values ($1, $2, $3)", [
      A,
      `${x.target}-new`,
      x.target,
    ]);
    expect((await erasures.run(job(A), { size: 2 })).find((r) => r.id === x.id)?.state).toBe(
      "incomplete",
    );
    expect(await erasures.run(job(A))).toEqual([]);
    const done = await erasures.get(at(OWNER), A, x.id);
    const { report, signature } = done.report!;
    expect(report).toMatchObject({
      state: "incomplete",
      places: [
        { place: "docs.file", does: "erase", erased: 3, left: 1 },
        { place: "audit.ledger", does: "stay", erased: 0, left: null },
      ],
    });
    expect(report.backups_until > report.ended_at.slice(0, 10)).toBe(true);
    const key = await kms.getPublicKey(LOCAL_KMS_KEYS.anchorSigning);
    expect(verifyRecord(signature, canonicalize(report), key)).toBe(true);
    const text = JSON.stringify(report);
    for (const id of [x.target, ...Object.keys(people)]) expect(text).not.toContain(id);
    expect(await files(B)).toEqual(before);
    const entry = await register.read(report.register);
    expect(entry).toMatchObject({
      phase: "open",
      erasure_id: x.id,
      tenant_id: A,
      targets: [x.target],
    });
    expect(await register.unclosed()).toEqual([]);
    expect(await register.state()).toBe("in_step");
  });

  it("nothing starts when the register cannot be written or read", async () => {
    const x = await ripe();
    const put = storage.putWithRetention;
    storage.putWithRetention = async () => {
      throw new Error("no bucket");
    };
    expect(await refusal(erasures.start(at(CHECK), claims(CHECK), x))).toBe("no bucket");
    expect((await erasures.get(at(OWNER), A, x.id)).state).toBe("closed");
    storage.putWithRetention = put;
    const get = storage.get;
    storage.get = async () => {
      throw new Error("no bucket");
    };
    expect(await refusal(erasures.start(at(CHECK), claims(CHECK), x))).toBe("register_not_known");
    expect(await refusal(asked())).toBe("register_not_known");
    storage.get = get;
    // The entry of the first try is still to be written: cancelled now, it must never be repeated.
    await erasures.cancel(at(OWNER), x, claims(OWNER));
    expect(await register.unclosed()).toEqual([]);
    expect(await register.state()).toBe("in_step");
  });

  it("one that fails does not hold up another", async () => {
    const [x, y] = [await ripe(), await ripe()];
    for (const e of [x, y]) await erasures.start(at(CHECK), claims(CHECK), e);
    erasures = build({
      handlers: {
        account: {
          ...handler,
          eraseBatch: async (tx, w) => {
            if (w.id === x.id) throw new Error("the disk is full");
            return handler.eraseBatch(tx, w);
          },
        },
      },
    });
    expect(await refusal(erasures.run(job(A)))).toBe("the disk is full");
    expect((await erasures.get(at(OWNER), A, y.id)).state).toBe("done");
    erasures = build();
    expect(await erasures.run(job(A))).toEqual([{ id: x.id, state: "done", batches: 1 }]);
  });

  it("starts only while everybody who asked and approved is still active in the role", async () => {
    const x = await ripe();
    await db.admin.query(`update tenancy."user" set status = 'disabled' where id = $1`, [ADMIN]);
    expect(await refusal(erasures.start(at(CHECK), claims(CHECK), x))).toBe("people_changed");
    await db.admin.query(`update tenancy."user" set status = 'active' where id = $1`, [ADMIN]);
    await erasures.start(at(CHECK), claims(CHECK), x);
    await erasures.run(job(A));
  });
});

describe("PostgreSQL's own rules, for SQL that goes round the service", () => {
  const raw = (ctx: KernelContext, action: string, sql: string, values: unknown[] = []) =>
    refusal(
      kernel.mutate(
        ctx,
        async (tx) => {
          await tx.query(sql, values);
          await db.audit.record(tx, { action, resourceType: "x", resourceId: "x" });
        },
        { action },
      ),
    );

  it("every table is under row-level security with its columns classified", async () => {
    expect(await lintRls(db.admin)).toEqual([]);
  });

  it("no closing, start, purge or end without the people, the waits and the register", async () => {
    const x = await asked();
    const set = "update tenancy.erasure set";
    const job_ = job(A);
    for (const [ctx, action, sql] of [
      [at(ADMIN), "approve", `${set} opens_at = now() where id = $1`],
      [at(CHECK), "approve", `${set} opens_at = now() where id = $1`],
      [
        at(CHECK),
        "close",
        `${set} closed_at = now(), closed_by = '${CHECK}', purge_at = now() + interval '30 days' where id = $1`,
      ],
      [
        at(CHECK),
        "start",
        `${set} started_at = now(), started_by = '${CHECK}', register_no = 1, cutoff = now() where id = $1`,
      ],
      [job_, "batch", `${set} held_at = now(), held_why = 'hold' where id = $1`],
      [
        job_,
        "end",
        `${set} ended_at = now(), ended_by = 'x', end_state = 'done', report = '{}' where id = $1`,
      ],
      [
        job_,
        "cancel",
        `${set} ended_at = now(), ended_by = 'svc_erasure_job', end_state = 'cancelled' where id = $1`,
      ],
      [
        job_,
        "lapse",
        `${set} ended_at = now(), ended_by = 'x', end_state = 'lapsed' where id = $1`,
      ],
      [
        at(OWNER),
        "tell",
        `${set} requested_by = 'x', told_request_at = told_request_at where id = $1`,
      ],
      [at(OWNER), "other", `${set} wait_hours = 72 where id = $1`],
      [
        job_,
        "batch",
        `insert into tenancy.erasure_step (erasure_id, tenant_id, place) values ($1, '${A}', 'docs.file')`,
      ],
    ] as const)
      expect([action, await raw(ctx, `tenancy.erasure.${action}`, sql, [x.id])]).toEqual([
        action,
        expect.stringMatching(/^(42501|23514)$/),
      ]);
    for (const [ctx, who] of [
      [at(ADMIN), ADMIN],
      [at(MEMBER), MEMBER],
      [at(CHECK), OWNER],
    ] as const)
      expect(
        await raw(
          ctx,
          "tenancy.erasure.approve",
          `insert into tenancy.erasure_approval (erasure_id, tenant_id, person_id, via, role, proof_at)
           values ($1, '${A}', '${who}', 'tenant', 'ORG_OWNER', now())`,
          [x.id],
        ),
      ).toBe("42501");
    for (const sql of [
      "delete from tenancy.erasure where id = $1",
      "delete from tenancy.erasure_approval where erasure_id = $1",
    ])
      expect(await raw(at(OWNER), "tenancy.erasure.cancel", sql, [x.id])).toBe("42501");
    await erasures.cancel(at(OWNER), x);
    expect(
      await raw(at(OWNER), "tenancy.erasure.approve", `${set} end_state = 'done' where id = $1`, [
        x.id,
      ]),
    ).toBe("42501");
  });

  it("the register is appended to in order, and never changed", async () => {
    const p = erasuresPlatform();
    expect(await raw(p, "x", "update tenancy.erasure_register set digest = repeat('0', 64)")).toBe(
      "42501",
    );
    expect(await raw(p, "x", "delete from tenancy.erasure_register")).toBe("42501");
    expect(
      await raw(
        p,
        "x",
        `insert into tenancy.erasure_register (tenant_id, no, erasure_id, phase, entry, digest, previous, storage_key, retain_until)
         values ('${P}', 99, '${newId("ers")}', 'open', '{}', repeat('0', 64), repeat('0', 64), 'k', now())`,
      ),
    ).toBe("42501");
  });
  const erasuresPlatform = () => at(OFFICER);
});

describe("a restored database", () => {
  it("lets nobody in but the two officers until what was erased is erased again", async () => {
    const restore = () =>
      new ErasureRestore({
        kernel,
        audit: db.audit,
        register,
        erasures,
        officers: [OFFICER, `sub-${OFFICER2}`],
      });
    let gate = restore();
    const user = { id: OWNER, platform: false };
    expect(await gate.signInAllowed(user)).toBe(true);
    const gone = await ripe();
    const held = await ripe();
    const kept = await ripe();

    // The backup is taken here; then two are erased, and one is started, refused and cancelled.
    const tables = [
      "tenancy.erasure",
      "tenancy.erasure_approval",
      "tenancy.erasure_step",
      "tenancy.erasure_register",
      "docs.file",
    ];
    for (const t of tables)
      await db.admin.query(`create table public.${t.replace(".", "_")}_bak as table ${t}`);
    for (const x of [gone, held]) await erasures.start(at(CHECK), claims(CHECK), x);
    await erasures.run(job(A));
    await register.append({
      phase: "open",
      erasure_id: kept.id,
      tenant_id: A,
      kind: "account",
    });
    await erasures.cancel(at(OWNER), kept, claims(OWNER));
    const last = (await register.ahead()).length;
    expect(last).toBe(0);
    await db.admin.query("set session_replication_role = replica");
    for (const t of [...tables].reverse()) await db.admin.query(`delete from ${t}`);
    for (const t of tables)
      await db.admin.query(`insert into ${t} select * from public.${t.replace(".", "_")}_bak`);
    await db.admin.query("set session_replication_role = origin");
    expect((await files(A)).filter((f) => f.startsWith(`${gone.target}-`))).toHaveLength(3);

    // Without any mark: the files are ahead of the database. The same process notices it too.
    expect(await register.state()).toBe("ahead");
    for (const g of [gate, restore()]) {
      gate = g;
      expect(await gate.signInAllowed(user)).toBe(false);
      expect(await gate.signInAllowed({ id: ROOT, platform: true })).toBe(false);
      expect(await gate.signInAllowed({ id: OFFICER, platform: true })).toBe(true);
      expect(
        await gate.signInAllowed({ id: "x", subject: `sub-${OFFICER2}`, platform: true }),
      ).toBe(true);
      expect(await gate.signInAllowed({ id: OFFICER, platform: false })).toBe(false);
    }
    expect(await refusal(asked())).toBe("register_ahead");
    expect(await gate.settle(job)).toBe(true); // no mark yet; the register itself keeps the door shut
    expect(await gate.signInAllowed(user)).toBe(false);

    expect(await refusal(gate.repeat(at(ROOT), claims(ROOT)))).toBe("IPB-SEC-005");
    expect(await refusal(gate.repeat(at(OFFICER), claims(OFFICER, { amr: ["pwd"] })))).toBe(
      "passkey",
    );
    // Something newer than the erasure, made with the same id after the restore.
    await db.admin.query("insert into docs.file (tenant_id, id, owner) values ($1, $2, $3)", [
      A,
      `${gone.target}-new`,
      gone.target,
    ]);
    const did = await gate.repeat(at(OFFICER), claims(OFFICER));
    expect(did).toMatchObject({ repeated: [gone.id, held.id], withoutTenant: [] });
    expect(await gate.repeat(at(OFFICER), claims(OFFICER))).toMatchObject({ repeated: [] });
    expect(await gate.signInAllowed(user)).toBe(false);
    expect(await gate.settle(job)).toBe(false);

    // A new hold on one of them.
    erasures = build({
      checks: {
        hold: async (_tx, w) => (w.id === held.id ? "stop" : "clear"),
        openRequest: async () => "clear",
        retention: async () => "clear",
      },
    });
    const states = Object.fromEntries((await erasures.run(job(A))).map((r) => [r.id, r.state]));
    expect(states).toMatchObject({
      [gone.id]: "incomplete",
      [held.id]: "held",
      [kept.id]: "waiting",
    });
    expect((await files(A)).filter((f) => f.startsWith(`${gone.target}-`))).toEqual([
      `${gone.target}-new`,
    ]);
    expect(await gate.settle(job)).toBe(true);
    expect(await gate.signInAllowed(user)).toBe(true);
    const e: Erasure = await erasures.get(at(OWNER), A, held.id);
    expect(e).toMatchObject({ state: "held", repeated: true, approvals: [{ by: CHECK }] });
    const f = await db.admin.query("select closed from docs.file where owner = $1", [held.target]);
    expect(f.rows).toEqual([{ closed: true }, { closed: true }, { closed: true }]);
    // `kept` is closed as in the backup, and its cancellation is known: it is not repeated.
    expect((await erasures.get(at(OWNER), A, kept.id)).state).toBe("closed");
  });

  it("an empty register, a missing file and a changed one are not known, never in step", async () => {
    const files_ = new Map(storage.objects);
    const lastKey = [...storage.objects.keys()].sort().at(-1)!;
    const first = [...storage.objects.keys()].sort()[0]!;
    for (const change of [
      () => storage.objects.clear(),
      () => storage.objects.delete(lastKey),
      () => storage.objects.delete(first),
      () => {
        const o = storage.objects.get(lastKey)!;
        const text = new TextDecoder().decode(o.body).replace(/"phase": "\w+"/, '"phase": "open"');
        storage.objects.set(lastKey, {
          ...o,
          body: new TextEncoder().encode(text.replace(/"at": "2/, '"at": "3')),
        });
      },
    ]) {
      change();
      expect(await register.state()).toBe("not_known");
      expect(await refusal(asked())).toBe("register_not_known");
      storage.objects.clear();
      for (const [k, v] of files_) storage.objects.set(k, v);
    }
    expect(await register.state()).toBe("in_step");
    expect(await refusal(register.open(at(OFFICER)))).toBe("register_not_known");
  });
});
void ROOT2;
