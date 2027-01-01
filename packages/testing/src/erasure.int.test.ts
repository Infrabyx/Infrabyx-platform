// What every erasure shares, on PostgreSQL (docs/phases/R1-deletion-plan.md; R1-D-667; tenancy/0051):
// @IPB-02-AT-12 @IPB-02-AT-13: two switches, other people, fresh proofs, the waits, the 30 days,
// cancelling, what stops it, the register outside the database, the report, and a restored database.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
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
  LegalHolds,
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
const [A, B, SOLO, GONE] = [newId("tnt"), newId("tnt"), newId("tnt"), newId("tnt")];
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
const [GONE_OWNER, GONE_CHECK] = [person(GONE, "ORG_OWNER"), person(GONE, "ORG_CHECKER")];
/** The product's own staff, in the platform's workspace (PR-UDF-180): the kernel wants a `PLT_*` role too. */
const [DESK, DESK2, HEAD, HEAD2] = [
  person(P, "PLT_GRIEVANCE_OFFICER", "UDF_EXIT_DESK"),
  person(P, "PLT_GRIEVANCE_OFFICER", "UDF_EXIT_DESK"),
  person(P, "PLT_GRIEVANCE_OFFICER", "UDF_EXIT_HEAD"),
  person(P, "PLT_GRIEVANCE_OFFICER", "UDF_EXIT_HEAD"),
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
      "round_at",
      "renewed_at",
      "cancel_at",
    ]
      .map((c) => `${c} = ${c} - make_interval(hours => ${hours})`)
      .join(", ")} where id = '${id}';
    alter table tenancy.erasure enable trigger erasure_rules;
    alter table tenancy.erasure_approval disable trigger erasure_approval_rules;
    update tenancy.erasure_approval set approved_at = approved_at - make_interval(hours => ${hours}) where erasure_id = '${id}';
    alter table tenancy.erasure_approval enable trigger erasure_approval_rules;
    update tenancy.erasure_round_approval set approved_at = approved_at - make_interval(hours => ${hours}) where erasure_id = '${id}';`);
/** The seven days of a workspace; its message goes out near the end of them. */
const week = async (id: string) => {
  await age(id, 120);
  await erasures.run(job(GONE));
  await age(id, 48);
};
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
  const e = await erasures.request(at(by), claims(by), { kind, tenantId: A, targets: [target] });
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
       ($1, 'EQ', 'A'), ($2, 'EQ', 'B'), ($3, 'EQ', 'S'), ($4, 'PLATFORM', 'P'), ($5, 'EQ', 'G')`,
    [A, B, SOLO, P, GONE],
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
  for (const k of ["get", "putWithRetention"] as const) Reflect.deleteProperty(storage, k);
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
        await refusal(
          erasures.request(ctx, claims(ADMIN), { kind: "account", tenantId: A, targets: ["c"] }),
        ),
      ).toMatch(/^(not_a_person|passkey_person|IPB-SEC-00[59])$/);
    for (const id of [MEMBER, CHECK, OFFICER])
      expect(
        await refusal(
          erasures.request(at(id), claims(id), { kind: "account", tenantId: A, targets: ["c"] }),
        ),
      ).toBe("role");
    // A token that says administrator for somebody whose list does not.
    const stale = withTenant(A, ["ORG_ADMIN"], { principal: { id: MEMBER } });
    expect(
      await refusal(
        erasures.request(stale, claims(MEMBER), { kind: "account", tenantId: A, targets: ["c"] }),
      ),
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

    const w = await erasures.request(at(ALONE), claims(ALONE), {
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

  describe("the roles that a product named (PR-UDF-170)", () => {
    const [OFFICE, OFFICE2, LATE] = [
      person(A, "UDF_DPO"),
      person(A, "UDF_DPO"),
      person(A, "UDF_DPO"),
    ];
    const names = (asks: boolean, approves: boolean) =>
      db.admin.query(
        "select tenancy.erasure_names_role('UDF_DPO', $1, $2, 'the privacy office answers')",
        [asks, approves],
      );
    // The tests after these run the job of the same workspace, so nothing stays open.
    afterEach(async () => {
      await db.admin.query("delete from tenancy.erasure_role");
      await erasures.run(job(A));
      for (const e of await erasures.list(at(OWNER), A))
        if (!e.endedAt) await erasures.cancel(at(OWNER), e, claims(OWNER));
    });

    it("without a name in the database the role can do nothing, and the app cannot name one", async () => {
      const target = `cust${++n}`;
      await seed(A, target, 1);
      const ask = () =>
        erasures.request(at(OFFICE), claims(OFFICE), {
          kind: "account",
          tenantId: A,
          targets: [target],
        });
      expect(await refusal(ask())).toBe("role");
      const x = await asked();
      expect(await refusal(erasures.approve(at(OFFICE), claims(OFFICE), x))).toBe("role_since");
      expect(await refusal(erasures.list(at(OFFICE), A))).toBe("role");
      for (const sql of [
        "select tenancy.erasure_names_role('UDF_DPO', true, true, 'the app names a role')",
        "insert into tenancy.erasure_role values ('UDF_DPO', true, true, 'the app names a role')",
      ])
        await expect(
          kernel.mutate(at(OWNER), (tx) => tx.query(sql), { action: "x.y" }),
        ).rejects.toThrow(/permission denied/);
      for (const role of ["ORG_MEMBER", "PLT_DPO", "SVC_JOB", "nobody"])
        await expect(
          db.admin.query(
            "select tenancy.erasure_names_role($1, true, true, 'a role of the platform')",
            [role],
          ),
        ).rejects.toThrow(/check constraint/);
    });

    it("takes part in the erasure of one account with the same rules, and in no other kind", async () => {
      await names(true, true);
      const x = await asked(OFFICE);
      expect(await refusal(erasures.approve(at(OFFICE), claims(OFFICE), x))).toBe("same_person");
      expect(
        await refusal(erasures.approve(at(OFFICE2), claims(OFFICE2, { auth_time: 1000 }), x)),
      ).not.toBeNull();
      const e = await erasures.approve(at(OFFICE2), claims(OFFICE2), x);
      expect(e).toMatchObject({ state: "approved", approvals: [{ by: OFFICE2, role: "UDF_DPO" }] });
      await erasures.run(job(A));
      await age(x.id, 72);
      expect((await erasures.close(at(OFFICE2), claims(OFFICE2), x)).state).toBe("closed");
      await age(x.id, 28 * 24);
      await erasures.run(job(A));
      await age(x.id, 2 * 24);
      expect((await erasures.start(at(OFFICE2), claims(OFFICE2), x)).state).toBe("running");

      for (const kind of ["account_list", "objects", "workspace"] as const)
        expect(
          await refusal(
            erasures.request(at(OFFICE), claims(OFFICE), {
              kind,
              tenantId: A,
              targets: [kind === "workspace" ? A : `cust${n}`],
            }),
          ),
        ).toBe("role");
      const list = await asked(ADMIN, "account_list");
      expect(await refusal(erasures.approve(at(OFFICE), claims(OFFICE), list))).toBe("role_since");
      const seen = await erasures.list(at(OFFICE), A);
      expect(seen.length).toBeGreaterThan(0);
      expect(new Set(seen.map((s) => s.kind))).toEqual(new Set(["account"]));
      await expect(erasures.get(at(OFFICE), A, list.id)).rejects.toThrow();
      expect((await erasures.get(at(OWNER), A, list.id)).id).toBe(list.id);
    });

    it("a role got after the request does not count, and PostgreSQL says the same", async () => {
      await names(true, true);
      const x = await asked();
      await db.admin.query(
        "update tenancy.membership set roles = array['ORG_MEMBER'] where user_id = $1",
        [LATE],
      );
      await db.admin.query(
        "update tenancy.membership set roles = array['UDF_DPO'] where user_id = $1",
        [LATE],
      );
      expect(await refusal(erasures.approve(at(LATE), claims(LATE), x))).toBe("role_since");
      const direct = (who: string, erasure: string, role: string) =>
        kernel.mutate(
          at(who),
          (tx) =>
            tx.query(
              `insert into tenancy.erasure_approval (erasure_id, tenant_id, person_id, subject, via, role, proof_at)
                 values ($1, $2, $3, $4, 'tenant', $5, clock_timestamp())`,
              [erasure, A, who, `sub-${who}`, role],
            ),
          { action: "tenancy.erasure.approve" },
        );
      await expect(direct(LATE, x.id, "UDF_DPO")).rejects.toThrow(/held the role before/);
      await expect(direct(OFFICE, x.id, "ORG_MEMBER")).rejects.toThrow(/by a checker/);
      const list = await asked(ADMIN, "account_list");
      await expect(direct(OFFICE, list.id, "UDF_DPO")).rejects.toThrow(/by a checker/);
    });

    it("a product that reads as `app_ro` goes the same way", async () => {
      await names(true, true);
      erasures = build({
        kernel: new PgKernel({ pool: db.pool, audit: db.audit, readRole: "app_ro" }),
      });
      const x = await asked(OFFICE);
      await erasures.approve(at(OFFICE2), claims(OFFICE2), x);
      expect((await erasures.list(at(OFFICE), A)).some((e) => e.id === x.id)).toBe(true);
      expect(await refusal(erasures.list(at(MEMBER), A))).toBe("role");
      await erasures.run(job(A));
      await age(x.id, 72);
      expect((await erasures.close(at(OFFICE2), claims(OFFICE2), x)).state).toBe("closed");
    });

    it("who asked cancels also after the name is gone, and a wrong name is not taken away", async () => {
      await names(true, true);
      const x = await asked(OFFICE);
      await expect(
        db.admin.query("select tenancy.erasure_names_role('UDF_DP0', false, false, '')"),
      ).rejects.toThrow(/no role UDF_DP0/);
      await names(false, false);
      expect((await erasures.cancel(at(OFFICE), x)).state).toBe("cancelled");
      await expect(
        db.admin.query(
          "select tenancy.erasure_names_role($1, true, true, 'a name that is too long')",
          [`UDF_${"A".repeat(61)}`],
        ),
      ).rejects.toThrow(/check constraint/);
    });

    it("can be named for asking alone; without its name an open erasure needs other people", async () => {
      await names(true, false);
      const x = await asked(OFFICE);
      const y = await asked();
      expect(await refusal(erasures.approve(at(OFFICE2), claims(OFFICE2), y))).toBe("role_since");
      await erasures.approve(at(CHECK), claims(CHECK), x);
      await erasures.run(job(A));
      await age(x.id, 72);
      await names(false, false);
      expect(await refusal(erasures.close(at(CHECK), claims(CHECK), x))).toBe("people_changed");
    });
  });

  it("a workspace is asked for by its owner alone, and approved by two", async () => {
    const ask = (id: string) =>
      erasures.request(at(id), claims(id), { kind: "workspace", tenantId: A, targets: [A] });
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

  it("nothing is erased when the register cannot be written, and nothing starts when it cannot be read", async () => {
    const x = await ripe();
    const get = storage.get;
    storage.get = async () => {
      throw new Error("no bucket");
    };
    expect(await refusal(erasures.start(at(CHECK), claims(CHECK), x))).toBe("register_not_known");
    expect(await refusal(asked())).toBe("register_not_known");
    storage.get = get;
    const put = storage.putWithRetention;
    storage.putWithRetention = async () => {
      throw new Error("no bucket");
    };
    // Started, and nobody can cancel it any more; but its entry comes before the first deletion.
    expect((await erasures.start(at(CHECK), claims(CHECK), x)).state).toBe("running");
    expect(await refusal(erasures.run(job(A)))).toBe("no bucket");
    expect((await files(A)).filter((f) => f.startsWith(`${x.target}-`))).toHaveLength(3);
    expect(await erasures.get(at(OWNER), A, x.id)).toMatchObject({
      state: "held",
      heldWhy: "unknown",
    });
    storage.putWithRetention = put;
    expect(await erasures.run(job(A))).toEqual([{ id: x.id, state: "done", batches: 1 }]);
    expect(await register.unclosed()).toEqual([]);
    expect(await register.state()).toBe("in_step");
  });

  it("another product's job touches nothing of this one", async () => {
    const x = await ripe();
    await erasures.start(at(CHECK), claims(CHECK), x);
    const other = build({ product: "other" });
    expect(await other.run(job(A))).toEqual([]);
    const y = await asked();
    expect(await refusal(other.cancel(at(OWNER), y))).toMatch(/not found/);
    await erasures.cancel(at(OWNER), y);
    await erasures.run(job(A));
  });

  it("no step runs inside another mutation, which could take back one half", async () => {
    const x = await asked();
    for (const fn of [
      () => erasures.cancel(at(OWNER), x),
      () => erasures.run(job(A)),
      () => asked(),
    ] as Array<() => Promise<unknown>>)
      await expect(kernel.ambient(at(OWNER), fn, { action: "x" })).rejects.toThrow(
        /outside of any/,
      );
    await erasures.cancel(at(OWNER), x);
  });

  it("each refusal is in the ledger, by the id of who tried", async () => {
    const x = await asked();
    await refusal(erasures.approve(at(ADMIN), claims(ADMIN), x));
    await refusal(erasures.approve(at(MEMBER), claims(MEMBER), x));
    const r = await db.admin.query<{ action: string; who: string[] }>(
      "select action, business_ids as who from audit.ledger where resource_id = $1 and action like '%.refused.%' order by seq",
      [x.id],
    );
    expect(r.rows).toEqual([
      { action: "tenancy.erasure.refused.approve.same_person", who: [ADMIN] },
      { action: "tenancy.erasure.refused.approve.role_since", who: [MEMBER] },
    ]);
    await erasures.cancel(at(ADMIN), x);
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
    expect((await erasures.get(at(OWNER), A, x.id)).state).toBe("held");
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

describe("an account that stays closed (PR-UDF-172)", () => {
  const DAY = 86_400_000;
  let day: Date | null;
  const stays = (over: Partial<ErasureOptions> = {}) =>
    build({ staysClosed: { firstDay: async () => day }, ...over });
  const now = (x: { id: string }) => erasures.get(at(OWNER), A, x.id);
  const shut = async (owner: string) =>
    (
      await db.admin.query<{ closed: boolean }>(
        "select distinct closed from docs.file where owner = $1",
        [owner],
      )
    ).rows.map((r) => r.closed);
  const days = (e: Erasure) => Math.round((+e.purgeAt! - Date.now()) / DAY);
  const approve = (id: string, x: { id: string; tenantId: string }) =>
    erasures.approve(at(id), claims(id), x);
  beforeEach(() => {
    day = null;
    erasures = stays();
  });
  const cancelAll = async () => {
    erasures = stays();
    for (const e of (await erasures.list(at(OWNER), A)).filter(
      (o) => o.staysClosed && !o.endedAt,
    )) {
      await age(e.id, 15 * 24);
      const first = await erasures.cancel(at(OWNER), e, claims(OWNER));
      if (first.state !== "cancelled") await erasures.cancel(at(CHECK2), e, claims(CHECK2));
    }
  };
  afterAll(cancelAll);

  it("the product gives the first day, 30 days to eight years after the closing", async () => {
    const x = await approved();
    await erasures.run(job(A));
    await age(x.id, 72);
    const close = () => erasures.close(at(CHECK), claims(CHECK), x);
    for (const bad of [new Date(Number.NaN), new Date(Date.now() + 2930 * DAY)]) {
      day = bad;
      expect(await refusal(close())).toMatch(/eight years/);
    }
    day = new Date(Date.now() + 2900 * DAY);
    const e = await close();
    expect([e.state, e.staysClosed, e.round, days(e)]).toEqual(["closed", true, 1, 2900]);
    // An earlier day, or none, never makes it shorter than 30 days; and nobody starts before it.
    expect(await refusal(erasures.start(at(CHECK), claims(CHECK), x))).toBe("wait");
    day = new Date(Date.now() + DAY);
    expect(days(await now(await closed()))).toBe(30);
    // Years go by, and it neither opens again nor asks for anything before its day comes near.
    day = null;
    await age(x.id, 2000 * 24);
    told = [];
    await erasures.run(job(A));
    expect(told.filter((t) => t.erasureId === x.id)).toEqual([]);
    expect([(await now(x)).state, await shut(x.target)]).toEqual(["closed", [true]]);
  });

  it("an open check or a later day of the product moves the day, and people are told again", async () => {
    const x = await closed();
    await age(x.id, 24 * 24);
    answers.hold = "stop";
    await erasures.run(job(A));
    expect(days(await now(x))).toBe(13);
    answers = { hold: "clear", openRequest: "clear", retention: "no idea" };
    await age(x.id, 7 * 24);
    await erasures.run(job(A));
    expect(days(await now(x))).toBe(13);
    answers.retention = "clear";
    day = new Date(Date.now() + 100 * DAY);
    await age(x.id, 7 * 24);
    await erasures.run(job(A));
    expect(days(await now(x))).toBe(100);
    expect((await ledger(x.id)).filter((a) => a.startsWith("move"))).toEqual([
      "move.hold",
      "move.unknown",
      "move.first_day",
    ]);
    // Told, and then a hold: the day moves, and the message is sent once more for the new one.
    day = null;
    await age(x.id, 95 * 24);
    const y = await closed();
    await age(y.id, 28 * 24);
    await erasures.run(job(A));
    expect(told.at(-1)).toMatchObject({ notice: "purging", erasureId: y.id });
    answers.hold = "stop";
    await erasures.run(job(A));
    answers.hold = "clear";
    await age(y.id, 7 * 24);
    told = [];
    await erasures.run(job(A));
    expect(told.map((t) => t.notice)).toContain("purging");
    expect(await shut(y.target)).toEqual([true]);
  });

  it("nobody is told of a day on which the approval will have grown old", async () => {
    day = new Date(Date.now() + 46 * DAY);
    const x = await closed();
    day = null;
    await age(x.id, 43 * 24);
    told = [];
    await erasures.run(job(A));
    expect(told.filter((t) => t.erasureId === x.id)).toEqual([]);
    await age(x.id, 2 * 24);
    await erasures.run(job(A));
    expect(told.filter((t) => t.erasureId === x.id).map((t) => t.notice)).toEqual([
      "approve_again",
    ]);
  });

  it("an approval that grew old is asked for again, of one person more, and never opens it", async () => {
    day = new Date(Date.now() + 400 * DAY);
    const x = await closed();
    day = null;
    await age(x.id, 392 * 24);
    await erasures.run(job(A));
    expect((await now(x)).state).toBe("closed");
    await age(x.id, 2 * 24);
    // The decision and the backups of that day count, and what would be erased is counted again.
    await db.admin.query(
      "insert into docs.file (tenant_id, id, owner, closed) values ($1, $2, $3, true)",
      [A, `${x.target}-4`, x.target],
    );
    decisions = ["docs:account:R1-D-950"];
    erasures = stays({ enabled: { account: "R1-D-950" }, backupDays: 20 });
    told = [];
    await erasures.run(job(A));
    let e = await now(x);
    expect(e).toMatchObject({ state: "requested", round: 2, checkers: 2, decision: "R1-D-950" });
    expect(e.approvals).toEqual([]);
    expect(e.plan.map((p) => p.count)).toEqual([4, null]);
    expect(e.closedAt).not.toBeNull();
    expect(told.map((t) => [t.notice, t.erasureId])).toContainEqual(["approve_again", x.id]);
    expect(await refusal(erasures.start(at(CHECK), claims(CHECK), x))).toBe("approvals");
    // Nobody twice in one round. Who asked, and who approved before, may be among them.
    await approve(CHECK, x);
    expect(await refusal(approve(CHECK, x))).toBe("same_person");
    expect(await refusal(approve(MEMBER, x))).toBe("role_since");
    e = await approve(ADMIN, x);
    expect([e.state, e.approvals.map((a) => a.by).sort()]).toEqual([
      "closed",
      [ADMIN, CHECK].sort(),
    ]);
    expect(await refusal(approve(OWNER, x))).toMatch(/no longer waits/);
    // It grows old again: another round, still closed.
    await age(x.id, 18 * 24);
    await erasures.run(job(A));
    await erasures.run(job(A));
    e = await now(x);
    expect([e.state, e.round, await shut(x.target)]).toEqual(["requested", 3, [true]]);
    // One nobody answers begins anew after 14 days, so that whoever came since may approve.
    await approve(CHECK, x);
    await age(x.id, 15 * 24);
    await erasures.run(job(A));
    e = await now(x);
    expect([e.round, e.approvals]).toEqual([4, []]);
    // Two people, the wait, the message, and then one of them starts it.
    await approve(CHECK2, x);
    await approve(OWNER, x);
    await erasures.run(job(A));
    expect(await refusal(erasures.start(at(OWNER), claims(OWNER), x))).toBe("wait");
    await age(x.id, 72);
    expect(await refusal(erasures.start(at(CHECK), claims(CHECK), x))).toBe("not_a_checker");
    day = new Date(Date.now() + 5 * DAY);
    expect(await refusal(erasures.start(at(OWNER), claims(OWNER), x))).toBe("retention");
    day = null;
    await erasures.start(at(OWNER), claims(OWNER), x);
    await erasures.run(job(A));
    e = await now(x);
    expect(e.state).toBe("done");
    expect(e.report!.report.decision).toBe("R1-D-950");
    expect((await ledger(x.id)).filter((a) => a === "again")).toHaveLength(3);
    expect(await ledger(x.id)).not.toContain("lapse");
  });

  it("two people open it again, each with a fresh proof; switched off it stays as it is", async () => {
    const x = await closed();
    const cancel = (id: string, c?: VerifiedClaims) => erasures.cancel(at(id), x, c ?? claims(id));
    expect(await refusal(cancel(CHECK2))).toBe("role");
    expect(await refusal(erasures.cancel(at(OWNER), x))).toBe("fresh_sign_in");
    let e = await cancel(OWNER);
    expect([e.state, e.cancelAsked?.by]).toEqual(["closed", OWNER]);
    expect(await refusal(cancel(OWNER))).toBe("same_person");
    expect(await shut(x.target)).toEqual([true]);
    // While somebody asks for that, the purge does not start.
    await age(x.id, 28 * 24);
    expect((await now(x)).cancelAsked).not.toBeNull();
    e = await cancel(ADMIN);
    expect([e.state, e.cancelAsked?.by]).toEqual(["closed", ADMIN]);
    await erasures.run(job(A));
    await age(x.id, 2 * 24);
    expect(await refusal(erasures.start(at(CHECK), claims(CHECK), x))).toMatch(/opened again/);
    // Switched off, the job leaves it closed, however long that lasts.
    decisions = [];
    await age(x.id, 60 * 24);
    await erasures.run(job(A));
    expect([(await now(x)).round, await shut(x.target)]).toEqual([1, [true]]);
    await cancel(OWNER);
    e = await cancel(CHECK2);
    expect([e.state, await shut(x.target)]).toEqual(["cancelled", [false]]);
    // Before the closing one person is enough, and what nobody closed lapses as before.
    decisions = KINDS.map((k) => `docs:${k}:${DECISION}`);
    expect((await erasures.cancel(at(OWNER), await approved())).state).toBe("cancelled");
    const y = await approved();
    await age(y.id, 18 * 24);
    await erasures.run(job(A));
    expect((await now(y)).state).toBe("lapsed");
  });

  it("without the option nothing is different, and other kinds have no such account", async () => {
    const o = await stays().request(at(ADMIN), claims(ADMIN), {
      kind: "objects",
      tenantId: A,
      targets: ["cust-o"],
    });
    expect(o.staysClosed).toBe(false);
    await cancelAll();
    await erasures.cancel(at(OWNER), { tenantId: A, id: o.id });
    erasures = build();
    const x = await closed();
    expect((await now(x)).staysClosed).toBe(false);
    await age(x.id, 45 * 24);
    await erasures.run(job(A));
    expect([(await now(x)).state, await shut(x.target)]).toEqual(["lapsed", [false]]);
    expect(() => build({ staysClosed: {} as never })).toThrow(/first day/);
  });

  it("PostgreSQL holds the same rules", async () => {
    day = new Date(Date.now() + 60 * DAY);
    const x = await closed();
    const sql = (who: string, action: string, set: string) =>
      kernel
        .mutate(
          at(who),
          async (tx) => {
            await tx.query(`update tenancy.erasure set ${set} where id = $1`, [x.id]);
            await db.audit.record(tx, {
              action,
              resourceType: "tenancy.erasure",
              resourceId: x.id,
              after: {},
            });
          },
          { action },
        )
        .then(
          () => null,
          (e: Error) => e.message,
        );
    const E = "tenancy.erasure.";
    expect(await sql(OWNER, `${E}move`, "purge_at = purge_at - interval '1 day'")).toMatch(/later/);
    expect(await sql(OWNER, `${E}move`, "purge_at = purge_at + interval '9 years'")).toMatch(
      /later/,
    );
    expect(await sql(OWNER, `${E}again`, "round = 2, round_at = now()")).toMatch(/grown old/);
    expect(
      await sql(OWNER, `${E}move`, "stays_closed = false, purge_at = purge_at + interval '1 day'"),
    ).toMatch(/nothing else/);
    const end = (s: string) => `ended_at = now(), ended_by = '${OWNER}', end_state = '${s}'`;
    expect(await sql(OWNER, `${E}cancel`, end("cancelled"))).toMatch(/two people/);
    await sql(OWNER, `${E}cancel.ask`, `cancel_at = now(), cancel_by = '${OWNER}'`);
    expect(await sql(OWNER, `${E}cancel`, end("cancelled"))).toMatch(/two people/);
    await age(x.id, 90 * 24);
    expect(await sql(OWNER, `${E}lapse`, end("lapsed"))).toMatch(/lapses/);
    expect(
      await sql(CHECK, `${E}start`, `started_at = now(), started_by = '${CHECK}', cutoff = now()`),
    ).toMatch(/starts the purge/);
  });
});

describe("files whose period is over (PR-LD-75)", () => {
  const OVER = "R1-D-905";
  const way = (over: () => unknown = () => "clear"): Partial<ErasureOptions> => ({
    periodOver: { decision: OVER, over: async () => over() as "clear" },
  });
  const target = async () => {
    const t = `gone${++n}`;
    await seed(A, t, 3);
    return t;
  };
  const ask = async (by = DPO, over: object = {}) => {
    const t = await target();
    const e = await erasures.request(at(by), claims(by), {
      kind: "objects",
      tenantId: A,
      targets: [t],
      periodOver: true,
      ...over,
    });
    return { id: e.id, tenantId: A, target: t, e };
  };
  const state = async (x: { id: string }) => (await erasures.get(at(OWNER), A, x.id)).state;
  beforeEach(() => {
    erasures = build(way());
    decisions.push(`docs:objects:${OVER}`);
  });

  it("two of the staff ask, approve and start; the message, 72 hours and 30 days stay", async () => {
    const x = await ask();
    expect([x.e.periodOver, x.e.decision, x.e.checkers]).toEqual([true, OVER, 1]);
    expect(told).toMatchObject([{ notice: "requested", erasureId: x.id, periodOver: true }]);
    expect(await refusal(erasures.approve(at(ROOT), claims(ROOT, { amr: ["pwd"] }), x))).toBe(
      "passkey",
    );
    // The workspace has checkers of its own, and they are not needed here.
    const e = await erasures.approve(at(OFFICER), claims(OFFICER), x);
    expect(e.opensAt!.getTime() - e.approvals[0]!.at.getTime()).toBe(72 * 3_600_000);
    expect(await refusal(erasures.close(at(OFFICER), claims(OFFICER), x))).toBe("wait");
    await erasures.run(job(A));
    expect(told.map((m) => m.notice)).toEqual(["requested", "closing"]);
    await age(x.id, 72);
    expect(await refusal(erasures.close(at(ROOT), claims(ROOT), x))).toBe("not_a_checker");
    await erasures.close(at(OFFICER), claims(OFFICER), x);
    expect(await refusal(erasures.start(at(OFFICER), claims(OFFICER), x))).toBe("wait");
    await age(x.id, 28 * 24);
    await erasures.run(job(A));
    await age(x.id, 2 * 24);
    await erasures.start(at(OFFICER), claims(OFFICER), x);
    await erasures.run(job(A));
    const done = await erasures.get(at(OWNER), A, x.id);
    expect([done.state, done.report!.report.decision]).toEqual(["done", OVER]);
    expect((await files(A)).filter((f) => f.startsWith(`${x.target}-`))).toEqual([]);
    expect((await register.read(done.report!.report.register))!.evidence).toMatchObject({
      period_over: true,
      asked: { by: DPO, via: "platform" },
      approved: [{ by: OFFICER, via: "platform" }],
    });
  });

  it("is off by itself, and asks for a decision of its own", async () => {
    const objects = `docs:objects:${DECISION}`;
    decisions = [objects];
    expect(await refusal(ask())).toBe("switched_off");
    decisions = [objects, `docs:objects:${OVER}`];
    erasures = build();
    expect(await refusal(ask())).toBe("switched_off");
    expect(() => build({ periodOver: { decision: DECISION, over: async () => "clear" } })).toThrow(
      /decision of its own/,
    );
    expect(() => build({ periodOver: { decision: " ", over: async () => "clear" } })).toThrow(
      /decision of its own/,
    );
    expect(() => build({ periodOver: { decision: OVER } as never })).toThrow(/whose period/);
    // It does not turn on the ordinary way, and the ordinary way keeps its rule.
    erasures = build({ ...way(), enabled: {} });
    expect(await refusal(asked(ADMIN, "objects"))).toBe("switched_off");
    erasures = build(way());
    const o = await asked(DPO, "objects");
    expect(o.e.periodOver).toBe(false);
    expect(await refusal(erasures.approve(at(ROOT), claims(ROOT), o))).toBe("own_checkers_first");
    await erasures.cancel(at(OWNER), o);
    // Switched off in between, it stands still, and can be cancelled.
    const x = await ask();
    decisions = [objects];
    expect(await refusal(erasures.approve(at(ROOT), claims(ROOT), x))).toBe("switched_off");
    expect((await erasures.cancel(at(OWNER), x)).state).toBe("cancelled");
  });

  it("nobody of the workspace takes part, nobody twice, and for files alone", async () => {
    expect(await refusal(ask(OWNER))).toBe("staff_only");
    expect(await refusal(ask(OFFICER))).toBe("role");
    for (const kind of ["account", "account_list"])
      expect(await refusal(ask(DPO, { kind }))).toMatch(/only stored files/);
    const x = await ask(ROOT);
    expect(await refusal(erasures.approve(at(ROOT), claims(ROOT), x))).toBe("same_person");
    expect(await refusal(erasures.approve(at(OWNER), claims(OWNER), x))).toBe("staff_only");
    expect(await refusal(erasures.approve(at(DPO), claims(DPO), x))).toBe("role_since");
    authors = [ROOT2];
    expect(await refusal(erasures.approve(at(ROOT2), claims(ROOT2), x))).toBe("switch_author");
    authors = [];
    await erasures.approve(at(ROOT2), claims(ROOT2), x);
    // Any owner cancels alone, as before.
    expect((await erasures.cancel(at(OWNER), x)).state).toBe("cancelled");
  });

  it("who changed the setting takes no part in any step, and an owner cancels alone after the closing", async () => {
    authors = [DPO];
    expect(await refusal(ask(DPO))).toBe("switch_author");
    authors = [];
    const x = await ask(DPO);
    await erasures.approve(at(ROOT), claims(ROOT), x);
    await erasures.run(job(A));
    await age(x.id, 72);
    // The one who approved is an author since: the approval counts no more.
    authors = [ROOT];
    expect(await refusal(erasures.close(at(ROOT), claims(ROOT), x))).toBe("people_changed");
    authors = [];
    await erasures.close(at(ROOT), claims(ROOT), x);
    expect((await erasures.cancel(at(OWNER), x, claims(OWNER))).state).toBe("cancelled");
    expect((await files(A)).filter((f) => f.startsWith(`${x.target}-`)).length).toBeGreaterThan(0);
  });

  it("checks written as a class keep their own state", async () => {
    class Checks {
      private readonly says = "clear" as const;
      async hold() {
        return this.says;
      }
      async openRequest() {
        return this.says;
      }
      async retention() {
        return this.says;
      }
    }
    erasures = build({ ...way(), checks: new Checks() });
    const x = await ask();
    expect((await erasures.cancel(at(OWNER), x)).state).toBe("cancelled");
  });

  it("a period that is not over, a hold and an unclear answer stop every step", async () => {
    let over: unknown = "stop";
    erasures = build(way(() => over));
    expect(await refusal(ask())).toBe("retention");
    over = undefined;
    expect(await refusal(ask())).toBe("unknown");
    over = "clear";
    const x = await ask();
    over = "stop";
    expect(await refusal(erasures.approve(at(ROOT), claims(ROOT), x))).toBe("retention");
    over = "clear";
    // The ordinary checks go on beside it.
    for (const [check, why] of [
      ["hold", "hold"],
      ["openRequest", "open_request"],
      ["retention", "retention"],
    ] as const) {
      answers[check] = "stop";
      expect(await refusal(ask())).toBe(why);
      expect(await refusal(erasures.approve(at(ROOT), claims(ROOT), x))).toBe(why);
      answers[check] = "clear";
    }
    await erasures.approve(at(ROOT), claims(ROOT), x);
    await erasures.run(job(A));
    await age(x.id, 72);
    over = "stop";
    expect(await refusal(erasures.close(at(ROOT), claims(ROOT), x))).toBe("retention");
    over = "clear";
    await erasures.close(at(ROOT), claims(ROOT), x);
    await age(x.id, 28 * 24);
    await erasures.run(job(A));
    await age(x.id, 2 * 24);
    answers.hold = "stop";
    expect(await refusal(erasures.start(at(ROOT), claims(ROOT), x))).toBe("hold");
    answers.hold = "clear";
    await erasures.start(at(ROOT), claims(ROOT), x);
    over = "stop";
    await erasures.run(job(A));
    expect(await erasures.get(at(OWNER), A, x.id)).toMatchObject({
      state: "held",
      heldWhy: "retention",
    });
    over = "clear";
    await erasures.run(job(A));
    expect(await state(x)).toBe("done");
  });

  it("PostgreSQL holds the same rules", async () => {
    const x = await ask();
    const raw = (ctx: KernelContext, action: string, sql: string, values: unknown[] = []) =>
      kernel
        .mutate(
          ctx,
          async (tx) => {
            await tx.query(sql, values);
            await db.audit.record(tx, { action, resourceType: "x", resourceId: "x" });
          },
          { action },
        )
        .then(
          () => null,
          (e: Error) => e.message,
        );
    const copy = (id: string, who: string, via: string, kind: string) => [
      `insert into tenancy.erasure (id, tenant_id, kind, product, decision, targets, requested_by,
         requested_via, checkers, wait_hours, backup_days, plan, period_over)
       values ($1, $2, $3, 'docs', 'd', '{x}', $4, $5, 1, 72, 35, '[]', true)`,
      [id, A, kind, who, via],
    ];
    const insert = (...a: [string, string, string]) =>
      raw(
        a[1] === "platform" ? { ...at(a[0]), tenantId: A } : at(a[0]),
        "tenancy.erasure.request",
        ...(copy(newId("ers"), ...a) as [string, unknown[]]),
      );
    expect(await insert(OWNER, "tenant", "objects")).toMatch(/erasure_period_over/);
    expect(await insert(DPO, "platform", "account")).toMatch(/erasure_period_over/);
    expect(
      await raw(
        at(CHECK),
        "tenancy.erasure.approve",
        `insert into tenancy.erasure_approval (erasure_id, tenant_id, person_id, via, role, proof_at)
         values ($1, $2, $3, 'tenant', 'ORG_CHECKER', now())`,
        [x.id, A, CHECK],
      ),
    ).toMatch(/platform's staff/);
    expect(
      await raw(
        at(OWNER),
        "tenancy.erasure.tell",
        "update tenancy.erasure set period_over = false where id = $1",
        [x.id],
      ),
    ).toMatch(/nothing else/);
    await erasures.cancel(at(OWNER), x);
  });
});

describe("a workspace that has left (PR-UDF-180)", () => {
  const LEFT = "R1-D-906";
  const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
  let no = 0;
  /** One written yes for each test. */
  let yes: { key: string; sha256: string; on: string };
  let holds: LegalHolds;
  /** Only PostgreSQL's superuser ends a hold that the staff placed. */
  const unhold = () =>
    db.admin.query(`alter table tenancy.legal_hold disable trigger user;
      delete from tenancy.legal_hold where tenant_id = '${GONE}';
      alter table tenancy.legal_hold enable trigger user`);
  let agreed: unknown;
  let exit: unknown;
  const names = (role: string, asks: boolean, approves: boolean) =>
    db.admin.query("select tenancy.erasure_names_left_role($1, $2, $3, 'the exit of a client')", [
      role,
      asks,
      approves,
    ]);
  const ask = async (by = DESK, over: object = {}) => {
    const e = await erasures.request(at(by), claims(by), {
      kind: "workspace",
      tenantId: GONE,
      targets: [GONE],
      left: yes,
      ...over,
    });
    return { id: e.id, tenantId: GONE, e };
  };
  const yesOf = (by: string, x: { id: string; tenantId: string }) =>
    erasures.approve(at(by), claims(by), x);
  /** Asked for, approved by two and closed. */
  const shut = async () => {
    const x = await ask();
    await yesOf(HEAD, x);
    await yesOf(HEAD2, x);
    await week(x.id);
    await erasures.close(at(HEAD), claims(HEAD), x);
    return x;
  };
  const due = async (x: { id: string }) => {
    await age(x.id, 28 * 24);
    await erasures.run(job(GONE));
    await age(x.id, 2 * 24);
  };
  beforeEach(async () => {
    [agreed, exit] = ["clear", "clear"];
    yes = { key: "exit/2026/yes.pdf", sha256: String(++no).padStart(64, "a"), on: today };
    holds = new LegalHolds({ kernel, audit: db.audit });
    erasures = build({
      leftWorkspace: {
        decision: LEFT,
        agreed: async (_tx, w) => (w.left?.sha256 === yes.sha256 ? agreed : "stop") as "clear",
        exitComplete: async () => exit as "clear",
      },
    });
    decisions.push(`docs:workspace:${LEFT}`);
    await names("UDF_EXIT_DESK", true, false);
    await names("UDF_EXIT_HEAD", false, true);
  });
  afterEach(async () => {
    for (const e of await erasures.list(at(OFFICER), GONE))
      if (!e.endedAt && !e.startedAt) await erasures.cancel(at(OFFICER), e, claims(OFFICER));
    await db.admin.query("delete from tenancy.erasure_left_role");
    await unhold();
  });

  it("one of the staff asks, two others approve; seven days, 30 days and the messages stay", async () => {
    await seed(GONE, "left", 3);
    const x = await ask();
    expect([x.e.left, x.e.decision, x.e.checkers]).toEqual([yes, LEFT, 2]);
    expect(told).toMatchObject([{ notice: "requested", erasureId: x.id, left: true }]);
    expect(await refusal(erasures.approve(at(HEAD), claims(HEAD, { amr: ["pwd"] }), x))).toBe(
      "passkey",
    );
    expect((await yesOf(HEAD, x)).opensAt).toBeNull();
    expect(await refusal(yesOf(HEAD, x))).toBe("same_person");
    const e = await yesOf(HEAD2, x);
    expect(e.opensAt!.getTime() - e.approvals[1]!.at.getTime()).toBe(168 * 3_600_000);
    expect(await refusal(erasures.close(at(HEAD), claims(HEAD), x))).toBe("wait");
    await week(x.id);
    expect(await refusal(erasures.close(at(OFFICER), claims(OFFICER), x))).toBe("not_a_checker");
    await erasures.close(at(HEAD), claims(HEAD), x);
    expect(await refusal(erasures.start(at(HEAD2), claims(HEAD2), x))).toBe("wait");
    await due(x);
    await erasures.start(at(HEAD2), claims(HEAD2), x);
    await erasures.run(job(GONE));
    const done = await erasures.get(at(OFFICER), GONE, x.id);
    expect([done.state, done.report!.report.decision]).toEqual(["done", LEFT]);
    expect(await files(GONE)).toEqual([]);
    expect((await register.read(done.report!.report.register))!.evidence).toMatchObject({
      left: yes,
      asked: { by: DESK, via: "platform" },
      approved: [{ by: HEAD }, { by: HEAD2 }],
    });
  });

  it("is off by itself: the option, the setting and the names of the roles are all needed", async () => {
    decisions = [`docs:workspace:${DECISION}`];
    expect(await refusal(ask())).toBe("switched_off");
    decisions.push(`docs:workspace:${LEFT}`);
    await db.admin.query("delete from tenancy.erasure_left_role");
    expect(await refusal(ask())).toBe("role");
    expect(await refusal(erasures.list(at(DESK), GONE))).toBe("role");
    await names("UDF_EXIT_DESK", true, false);
    const option = {
      decision: LEFT,
      agreed: async () => "clear",
      exitComplete: async () => "clear",
    };
    for (const [bad, why] of [
      [{ ...option, decision: DECISION }, /decision of its own/],
      [{ ...option, decision: " " }, /decision of its own/],
      [{ ...option, agreed: undefined }, /written yes and the exit/],
      [{ ...option, exitComplete: undefined }, /written yes and the exit/],
    ] as const)
      expect(() => build({ leftWorkspace: bad as never })).toThrow(why);
    erasures = build();
    expect(await refusal(ask())).toBe("switched_off");
    for (const sql of [
      "select tenancy.erasure_names_left_role('UDF_X', true, true, 'the app names a role')",
      "insert into tenancy.erasure_left_role values ('UDF_X', true, true, 'the app names a role')",
    ])
      await expect(
        kernel.mutate(at(OWNER), (tx) => tx.query(sql), { action: "x.y" }),
      ).rejects.toThrow(/permission denied/);
    for (const role of ["ORG_OWNER", "PLT_DPO", "SVC_JOB", "nobody"])
      await expect(names(role, true, true)).rejects.toThrow(/check constraint/);
    await expect(names("UDF_NOT_NAMED", false, false)).rejects.toThrow(/no role/);
  });

  it("nobody of the workspace takes part, and the named roles take part in nothing else", async () => {
    expect(await refusal(ask(GONE_OWNER))).toBe("staff_only");
    for (const by of [HEAD, OFFICER, DPO]) expect(await refusal(ask(by))).toBe("role");
    expect(await refusal(ask(DESK, { left: undefined }))).toBe("role");
    expect(await refusal(ask(DESK, { kind: "objects", targets: ["x"] }))).toMatch(
      /only a workspace/,
    );
    expect(await refusal(ask(DESK, { left: { ...yes, on: "2999-01-01" } }))).toMatch(/has come/);
    for (const bad of [{ key: "a b" }, { sha256: "x" }, { on: "1 Dec" }])
      await expect(ask(DESK, { left: { ...yes, ...bad } })).rejects.toThrow();
    const x = await ask();
    expect(await refusal(yesOf(GONE_CHECK, x))).toBe("staff_only");
    expect(await refusal(yesOf(DESK2, x))).toBe("role_since");
    authors = [HEAD];
    expect(await refusal(yesOf(HEAD, x))).toBe("switch_author");
    authors = [];
    // The platform's own two roles approve too, and see it.
    await yesOf(ROOT, x);
    expect((await erasures.get(at(DESK), GONE, x.id)).state).toBe("requested");
    expect((await erasures.list(at(HEAD), GONE)).every((e) => e.left)).toBe(true);
    // An owner of the workspace cancels alone.
    expect((await erasures.cancel(at(GONE_OWNER), x)).state).toBe("cancelled");

    // An erasure that the workspace asked for keeps its people.
    const own = await erasures.request(at(GONE_OWNER), claims(GONE_OWNER), {
      kind: "workspace",
      tenantId: GONE,
      targets: [GONE],
    });
    const o = { id: own.id, tenantId: GONE };
    expect(own.left).toBeNull();
    expect(await refusal(yesOf(HEAD, o))).toBe("role_since");
    await expect(erasures.get(at(DESK), GONE, own.id)).rejects.toThrow();
    expect((await yesOf(ROOT, o)).approvals).toHaveLength(1);
    await erasures.cancel(at(GONE_OWNER), o);
  });

  it("a missing yes, an exit that is not complete and every ordinary check stop each step", async () => {
    for (const [set, why] of [
      [() => (agreed = "stop"), "exit"],
      [() => (agreed = undefined), "unknown"],
      [() => (exit = "stop"), "exit"],
      [() => (answers.hold = "stop"), "hold"],
      [() => (answers.openRequest = "stop"), "open_request"],
      [() => (answers.retention = "stop"), "retention"],
    ] as const) {
      set();
      expect(await refusal(ask())).toBe(why);
      [agreed, exit] = ["clear", "clear"];
      answers = { hold: "clear", openRequest: "clear", retention: "clear" };
    }
    expect(await refusal(ask(DESK, { left: { ...yes, sha256: "b".repeat(64) } }))).toBe("exit");
    const x = await ask();
    exit = "stop";
    expect(await refusal(yesOf(HEAD, x))).toBe("exit");
    exit = "clear";
    await erasures.cancel(at(DESK), x);

    await seed(GONE, "stays", 2);
    // What begins after the request stops the approval, the closing, the start and the purge as well.
    const later = async (step: () => Promise<unknown>) => {
      for (const k of ["hold", "openRequest", "retention"] as const) {
        answers[k] = "stop";
        expect(await refusal(step())).toBe(k === "openRequest" ? "open_request" : k);
        answers[k] = "clear";
      }
      exit = "stop";
      expect(await refusal(step())).toBe("exit");
      exit = "clear";
      agreed = "stop";
      expect(await refusal(step())).toBe("exit");
      agreed = "clear";
    };
    const y = await ask();
    await later(() => yesOf(HEAD, y));
    await yesOf(HEAD, y);
    await yesOf(HEAD2, y);
    await week(y.id);
    await later(() => erasures.close(at(HEAD), claims(HEAD), y));
    await erasures.close(at(HEAD), claims(HEAD), y);
    await due(y);
    await later(() => erasures.start(at(HEAD), claims(HEAD), y));
    exit = "stop";
    expect(await refusal(erasures.start(at(HEAD), claims(HEAD), y))).toBe("exit");
    exit = "clear";
    await erasures.start(at(HEAD), claims(HEAD), y);
    exit = "stop";
    await erasures.run(job(GONE));
    expect(await erasures.get(at(HEAD), GONE, y.id)).toMatchObject({
      state: "held",
      heldWhy: "exit",
    });
    expect(await files(GONE)).toHaveLength(2);
    exit = "clear";
    await erasures.run(job(GONE));
    expect((await erasures.get(at(HEAD), GONE, y.id)).state).toBe("done");
  });

  it("without its name a role no longer counts, and within the 30 days it is undone", async () => {
    await seed(GONE, "back", 1);
    const x = await shut();
    await due(x);
    await names("UDF_EXIT_HEAD", false, false);
    expect(await refusal(erasures.start(at(HEAD), claims(HEAD), x))).toBe("people_changed");
    await names("UDF_EXIT_HEAD", false, true);
    expect(await refusal(erasures.cancel(at(HEAD), x, claims(HEAD)))).toBe("role");
    expect((await erasures.cancel(at(OFFICER2), x, claims(OFFICER2))).state).toBe("cancelled");
    expect(await files(GONE)).toHaveLength(1);
    // An owner of the client does it alone, within the 30 days after the closing.
    yes.sha256 = "c".repeat(64);
    const y = await shut();
    await age(y.id, 10 * 24);
    const back = await erasures.cancel(at(GONE_OWNER), y, claims(GONE_OWNER));
    expect([back.state, back.startedAt]).toEqual(["cancelled", null]);
    expect(
      (await db.admin.query("select closed from docs.file where owner = 'back'")).rows,
    ).toEqual([{ closed: false }]);
    await db.admin.query("delete from docs.file where owner = 'back'");
  });

  it("a yes that somebody else cancelled does not work again, and none is older than the workspace", async () => {
    const x = await ask();
    await erasures.cancel(at(DESK), x);
    const y = await ask();
    await erasures.cancel(at(GONE_OWNER), y);
    expect(await refusal(ask())).toBe("yes_used");
    yes.key = "exit/2026/the-same-file.pdf";
    expect(await refusal(ask())).toBe("yes_used");
    yes.sha256 = "d".repeat(64);
    expect(await refusal(ask(DESK, { left: { ...yes, on: "1999-01-01" } }))).toBe("yes_old");
    await erasures.cancel(at(DESK), await ask());
  });

  it("somebody with both roles is one person still", async () => {
    const roles = ["PLT_GRIEVANCE_OFFICER", "UDF_EXIT_DESK", "UDF_EXIT_HEAD"];
    const before = people[DESK]!.roles;
    const set = (to: string[]) =>
      db.admin.query(
        `alter table tenancy.membership disable trigger membership_roles_since;
         update tenancy.membership set roles = '{${to.join()}}' where user_id = '${DESK}';
         alter table tenancy.membership enable trigger membership_roles_since`,
      );
    await set(roles);
    people[DESK]!.roles = roles;
    try {
      const x = await ask();
      expect(await refusal(yesOf(DESK, x))).toBe("same_person");
      await erasures.cancel(at(DESK), x);
    } finally {
      people[DESK]!.roles = before;
      await set(before);
    }
  });

  it("the staff places a hold when the client is gone, and it stops everything", async () => {
    await seed(GONE, "court", 2);
    for (const by of [HEAD, ROOT, GONE_OWNER])
      expect(await refusal(holds.placeByStaff(at(by), GONE, { holds: "all" }, "a letter"))).toBe(
        "IPB-SEC-005",
      );
    const x = await shut();
    await due(x);
    // The product's own check says "clear" the whole time.
    const h = await holds.placeByStaff(at(OFFICER), GONE, { holds: "all" }, "order of a court");
    expect(h).toMatchObject({ holds: "all", placedBy: OFFICER, placedVia: "platform" });
    expect(await refusal(erasures.start(at(HEAD), claims(HEAD), x))).toBe("hold");
    expect(await refusal(holds.askLift(at(GONE_OWNER), h.id, "please"))).toBe("placed_by_staff");
    expect((await holds.listByStaff(at(DPO), GONE)).map((y) => y.id)).toEqual([h.id]);
    expect(await refusal(holds.listByStaff(at(DESK), GONE))).toBe("IPB-SEC-005");
    await unhold();
    await erasures.start(at(HEAD), claims(HEAD), x);
    await holds.placeByStaff(at(DPO), GONE, { holds: "person", ref: "cus_1" }, "a complaint");
    await erasures.run(job(GONE));
    expect(await erasures.get(at(HEAD), GONE, x.id)).toMatchObject({
      state: "held",
      heldWhy: "hold",
    });
    expect(await files(GONE)).toHaveLength(2);
    await unhold();
    await erasures.run(job(GONE));
    expect((await erasures.get(at(HEAD), GONE, x.id)).state).toBe("done");
  });

  it("an exit that is opened again from the platform's workspace waits for a batch, and the next one sees it", async () => {
    await seed(GONE, "again", 2);
    const x = await shut();
    await due(x);
    await erasures.start(at(HEAD), claims(HEAD), x);
    let open!: () => void;
    const gate = new Promise<void>((r) => (open = r));
    let taken!: () => void;
    const locked = new Promise<void>((r) => (taken = r));
    const renewal = kernel.mutate(
      at(OFFICER),
      async (tx) => {
        await lockErasures(tx, GONE);
        taken();
        await gate;
        exit = "stop";
        await db.audit.record(tx, { action: "x.y", resourceType: "x", resourceId: "x" });
      },
      { action: "x.y" },
    );
    await locked;
    const run = erasures.run(job(GONE));
    await new Promise((r) => setTimeout(r, 300));
    expect(await files(GONE)).toHaveLength(2);
    open();
    await renewal;
    await run;
    expect(await erasures.get(at(HEAD), GONE, x.id)).toMatchObject({
      state: "held",
      heldWhy: "exit",
    });
    exit = "clear";
    await erasures.run(job(GONE));
    await expect(
      kernel.mutate(at(OWNER), (tx) => lockErasures(tx, GONE), { action: "x.y" }),
    ).rejects.toThrow(/only the platform/);
  });

  it("PostgreSQL holds the same rules", async () => {
    const x = await ask();
    const raw = (ctx: KernelContext, action: string, sql: string, values: unknown[] = []) =>
      kernel
        .mutate(
          ctx,
          async (tx) => {
            await tx.query(sql, values);
            await db.audit.record(tx, { action, resourceType: "x", resourceId: "x" });
          },
          { action },
        )
        .then(
          () => null,
          (e: Error) => e.message,
        );
    const staff = (id: string) => ({ ...at(id), tenantId: GONE });
    const insert = (ctx: KernelContext, left: unknown[], kind = "workspace") =>
      raw(
        ctx,
        "tenancy.erasure.request",
        `insert into tenancy.erasure (id, tenant_id, kind, product, decision, targets, requested_by,
           requested_via, checkers, wait_hours, backup_days, plan, left_key, left_sha256, left_on)
         values ($1, $2, $3, 'docs', 'd', '{x}', $4, $5, $6, 168, 35, '[]', $7, $8, $9)`,
        [
          newId("ers"),
          GONE,
          kind,
          ctx.principal.id,
          ctx.scope === "platform" ? "platform" : "tenant",
          kind === "workspace" ? 2 : 1,
          ...left,
        ],
      );
    const good = [yes.key, yes.sha256, yes.on];
    expect(await insert(staff(DESK), [null, null, null])).toMatch(/erasure_left/);
    expect(await insert(staff(DESK), [yes.key, yes.sha256, null])).toMatch(/erasure_left/);
    expect(await insert(staff(DESK), [yes.key, "x", yes.on])).toMatch(/left_sha256/);
    expect(await insert(staff(DESK), [yes.key, yes.sha256, "2999-01-01"])).toMatch(/has come/);
    expect(await insert(at(GONE_OWNER), good)).toMatch(/erasure_left/);
    expect(await insert(staff(DPO), good, "objects")).toMatch(/erasure_left/);
    expect(await insert(staff(HEAD), good)).toMatch(/somebody who may/);
    const approve = (ctx: KernelContext, id: string, via: string, role: string) =>
      raw(
        ctx,
        "tenancy.erasure.approve",
        `insert into tenancy.erasure_approval (erasure_id, tenant_id, person_id, via, role, proof_at)
         values ($1, $2, $3, $4, $5, now())`,
        [id, GONE, ctx.principal.id, via, role],
      );
    expect(await approve(at(GONE_CHECK), x.id, "tenant", "ORG_CHECKER")).toMatch(/product's staff/);
    expect(
      await raw(
        staff(DESK),
        "tenancy.erasure.tell",
        "update tenancy.erasure set left_sha256 = $2 where id = $1",
        [x.id, "b".repeat(64)],
      ),
    ).toMatch(/nothing else/);
    // An open hold stops the approval and every write of a purge, whatever the services say.
    const hold = (ctx: KernelContext, via: string) =>
      raw(
        ctx,
        "tenancy.legal_hold.place",
        `insert into tenancy.legal_hold (id, tenant_id, holds, why, placed_by, placed_via)
         values ($1, $2, 'all', 'a letter', $3, $4)`,
        [newId("hld"), GONE, ctx.principal.id, via],
      );
    expect(await hold(staff(HEAD), "platform")).toMatch(/security officer/);
    expect(await hold(staff(OFFICER), "tenant")).toMatch(/security officer/);
    expect(await hold(at(GONE_OWNER), "platform")).toMatch(/security officer/);
    expect(await hold(staff(OFFICER), "platform")).toBeNull();
    expect(await approve(staff(HEAD), x.id, "platform", "UDF_EXIT_HEAD")).toMatch(/legal hold/);
    expect(
      await raw(
        staff(OFFICER2),
        "tenancy.legal_hold.lift_ask",
        "update tenancy.legal_hold set lift_asked_by = $2, lift_asked_at = now(), lift_why = 'over' where tenant_id = $1",
        [GONE, OFFICER2],
      ),
    ).toMatch(/nobody lifts/);
    await erasures.cancel(at(DESK), x);
    expect(await insert(staff(DESK), good)).toMatch(/legal hold/);
    await unhold();
    expect(await insert(staff(DESK), [yes.key, yes.sha256, "1999-01-01"])).toMatch(/older than/);
    const own = await erasures.request(at(GONE_OWNER), claims(GONE_OWNER), {
      kind: "workspace",
      tenantId: GONE,
      targets: [GONE],
    });
    expect(await approve(staff(HEAD), own.id, "platform", "UDF_EXIT_HEAD")).toMatch(
      /only for a workspace that has left/,
    );
    // Who approved as the platform's own and lost that role does not close it with a named role.
    const o = { id: own.id, tenantId: GONE };
    await yesOf(ROOT, o);
    await erasures.approve(at(GONE_CHECK), claims(GONE_CHECK), o);
    await week(own.id);
    const lost = { ...staff(ROOT), principal: { ...at(ROOT).principal } };
    lost.principal.roles = ["PLT_GRIEVANCE_OFFICER", "UDF_EXIT_HEAD"] as never;
    expect(
      await raw(
        lost,
        "tenancy.erasure.close",
        "update tenancy.erasure set closed_at = now(), closed_by = $2, purge_at = now() + interval '30 days' where id = $1",
        [own.id, ROOT],
      ),
    ).toMatch(/only for a workspace that has left/);
    await erasures.cancel(at(GONE_OWNER), o);
  });
});

describe("into a closed workspace, for the start alone (PR-UDF-180)", () => {
  /** Asked for by the workspace itself, closed and ripe. */
  const due = async () => {
    await seed(GONE, "own", 2);
    const e = await erasures.request(at(GONE_OWNER), claims(GONE_OWNER), {
      kind: "workspace",
      tenantId: GONE,
      targets: [GONE],
    });
    const x = { id: e.id, tenantId: GONE };
    await erasures.approve(at(GONE_CHECK), claims(GONE_CHECK), x);
    await erasures.approve(at(ROOT), claims(ROOT), x);
    await week(x.id);
    await erasures.close(at(GONE_CHECK), claims(GONE_CHECK), x);
    await age(x.id, 28 * 24);
    await erasures.run(job(GONE));
    return x;
  };
  const enter = (by: string, x: { id: string; tenantId: string }, over = {}) =>
    erasures.letIn(claims(by, over), x);
  afterEach(async () => {
    for (const e of await erasures.list(at(OFFICER), GONE))
      if (!e.endedAt && !e.startedAt) await erasures.cancel(at(OFFICER), e, claims(OFFICER));
    await db.admin.query("delete from docs.file where owner = 'own'");
  });

  it("lets in who approved, after the 30 days, for 15 minutes and one step", async () => {
    const x = await due();
    expect(await refusal(enter(GONE_CHECK, x))).toBe("wait");
    await age(x.id, 2 * 24);
    told = [];
    reached = false;
    expect(await refusal(enter(GONE_CHECK, x))).toBe("not_told");
    [reached, told] = [true, []];
    const { visit, erasure } = await enter(GONE_CHECK, x);
    expect(visit).toMatchObject({
      erasureId: x.id,
      tenantId: GONE,
      personId: GONE_CHECK,
      may: ["start"],
    });
    expect(Math.round((+visit.until - Date.now()) / 60_000)).toBe(15);
    expect(erasure.state).toBe("closed");
    expect(told.map((m) => m.notice)).toEqual(["checker_signed_in"]);
    expect(await ledger(x.id)).toContain("let_in");

    expect(await refusal(erasures.visit(visit, claims(GONE_CHECK), "cancel"))).toBe("visit");
    expect(await refusal(erasures.visit(visit, claims(GONE_OWNER), "start"))).toBe("visit");
    const past = { ...visit, until: new Date(Date.now() - 1) };
    expect(await refusal(erasures.visit(past, claims(GONE_CHECK), "start"))).toBe("visit");
    // Not even a visit that says more than it was given goes past the rules.
    expect(
      await refusal(erasures.visit({ ...visit, may: ["cancel"] }, claims(GONE_CHECK), "cancel")),
    ).toBe("role");
    expect(
      await refusal(erasures.visit(visit, claims(GONE_CHECK, { auth_time: 1000 }), "start")),
    ).toBe("fresh_sign_in");
    expect((await erasures.visit(visit, claims(GONE_CHECK), "start")).state).toBe("running");
    // Once only, and nobody comes in any more.
    expect(await refusal(erasures.visit(visit, claims(GONE_CHECK), "start"))).toMatch(/cannot be/);
    expect(await refusal(enter(GONE_CHECK, x))).toMatch(/nothing to start/);
    await erasures.run(job(GONE));
    expect((await erasures.get(at(OFFICER), GONE, x.id)).state).toBe("done");
  });

  it("keeps out everybody else, and opens nothing of the workspace", async () => {
    const x = await due();
    await age(x.id, 2 * 24);
    expect(await refusal(enter(GONE_OWNER, x))).toBe("not_a_checker");
    expect(await refusal(enter(ROOT, x))).not.toBeNull();
    expect(await refusal(enter(CHECK, { ...x, tenantId: A }))).not.toBeNull();
    expect(await refusal(enter(CHECK, x))).not.toBeNull();
    expect(await refusal(enter(GONE_CHECK, x, { auth_time: 1000 }))).toBe("fresh_sign_in");
    expect(await refusal(enter(GONE_CHECK, x, { typ: "agent" }))).not.toBeNull();
    // Closed for the kernel as well, which the handler of these tests leaves out.
    const look = () =>
      kernel
        .read(at(GONE_CHECK), (tx) => tx.query("select 1"))
        .then(
          () => null,
          (e: { meta?: { reason?: string } }) => e.meta?.reason,
        );
    expect(await look()).toBeNull();
    await db.admin.query(`alter table tenancy.workspace_closure disable trigger user;
      insert into tenancy.workspace_closure (tenant_id, erasure_id) values ('${GONE}', '${x.id}');
      alter table tenancy.workspace_closure enable trigger user`);
    expect(await look()).toBe("workspace_closed");
    answers.hold = "stop";
    const { visit } = await enter(GONE_CHECK, x);
    expect(await refusal(erasures.visit(visit, claims(GONE_CHECK), "start"))).toBe("hold");
    expect(await look()).toBe("workspace_closed");
    await db.admin.query("delete from tenancy.workspace_closure where erasure_id = $1", [x.id]);
    answers.hold = "clear";
    await db.admin.query(
      "update tenancy.membership set roles = '{ORG_MEMBER}' where user_id = $1",
      [GONE_CHECK],
    );
    expect(await refusal(enter(GONE_CHECK, x))).toBe("people_changed");
    expect(await refusal(erasures.visit(visit, claims(GONE_CHECK), "start"))).toBe(
      "people_changed",
    );
    await db.admin.query(`alter table tenancy.membership disable trigger membership_roles_since;
      update tenancy.membership set roles = '{ORG_CHECKER}', roles_since = '{}' where user_id = '${GONE_CHECK}';
      alter table tenancy.membership enable trigger membership_roles_since`);
    decisions = [];
    expect(await refusal(enter(GONE_CHECK, x))).toBe("switched_off");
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
        `${set} started_at = now(), started_by = '${CHECK}', cutoff = now() where id = $1`,
      ],
      [job_, "register", `${set} register_no = 1 where id = $1`],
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

  it("a purge that runs ends only with its report, when every place was gone through", async () => {
    const x = await ripe();
    // Who only carries the id of a checker is none.
    const start =
      "update tenancy.erasure set started_at = now(), started_by = $2, cutoff = now() where id = $1";
    const posing = { ...at(CHECK), principal: { ...at(CHECK).principal, roles: [] } };
    expect(await raw(posing, "tenancy.erasure.start", start, [x.id, CHECK])).toBe("42501");
    await erasures.start(at(CHECK), claims(CHECK), x);
    const end = `update tenancy.erasure set ended_at = now(), ended_by = 'x', end_state = 'done', report = $2::jsonb where id = $1`;
    const report = (places: unknown[]) =>
      JSON.stringify({ report: { erasure_id: x.id, state: "done", places } });
    for (const p of ["{}", report([])])
      expect(await raw(job(A), "tenancy.erasure.end", end, [x.id, p])).toBe("42501");
    await erasures.run(job(A), { batches: 1, size: 2 });
    expect(
      await raw(job(A), "tenancy.erasure.end", end, [
        x.id,
        report([{ place: "docs.file", does: "erase", left: 1 }]),
      ]),
    ).toBe("42501");
    await erasures.run(job(A));
    expect((await erasures.get(at(OWNER), A, x.id)).state).toBe("done");
  });

  it("the date of a role is read from the list, also when nobody states it", async () => {
    const x = await asked();
    await db.admin.query(
      "update tenancy.membership set roles = '{ORG_MEMBER,ORG_CHECKER}' where user_id = $1",
      [MEMBER],
    );
    const now = withTenant(A, ["ORG_CHECKER"], { principal: { id: MEMBER } });
    const sql = `insert into tenancy.erasure_approval (erasure_id, tenant_id, person_id, via, role, proof_at)
                 values ($1, '${A}', '${MEMBER}', 'tenant', 'ORG_CHECKER', now())`;
    expect(await raw(now, "tenancy.erasure.approve", sql, [x.id])).toBe("42501");
    // A membership that is given to somebody else does not hand on its dates.
    const other = newId("usr");
    await db.admin.query('insert into tenancy."user" (id, idp_subject) values ($1, $1)', [other]);
    await db.admin.query("update tenancy.membership set roles_since = '{}' where user_id = $1", [
      MEMBER,
    ]);
    const r = await db.admin.query<{ roles_since: Record<string, string> }>(
      "update tenancy.membership set user_id = $2 where user_id = $1 returning roles_since",
      [MEMBER, other],
    );
    expect(Object.keys(r.rows[0]!.roles_since).sort()).toEqual(["ORG_CHECKER", "ORG_MEMBER"]);
    await db.admin.query(
      "update tenancy.membership set user_id = $1, roles = '{ORG_MEMBER}' where user_id = $2",
      [MEMBER, other],
    );
    await erasures.cancel(at(ADMIN), x);
  });

  it("the rules answer also when their owner is under row-level security itself", async () => {
    const fns = [
      "tenancy.erasure_register_entry(bigint, text, text)",
      "tenancy.erasure_restoring()",
      "tenancy.erasure_role_held(text, text, timestamptz)",
    ];
    await db.admin.query(`create role erasure_owner nologin nosuperuser nobypassrls;
      grant usage, create on schema tenancy to erasure_owner;
      grant select on tenancy.erasure_register, tenancy.erasure_restore, tenancy.membership, tenancy."user" to erasure_owner;`);
    const was = (await db.admin.query<{ o: string }>("select current_user as o")).rows[0]!.o;
    for (const f of fns) await db.admin.query(`alter function ${f} owner to erasure_owner`);
    const x = await ripe();
    await erasures.start(at(CHECK), claims(CHECK), x);
    expect(await erasures.run(job(A))).toEqual([{ id: x.id, state: "done", batches: 1 }]);
    for (const f of fns) await db.admin.query(`alter function ${f} owner to "${was}"`);
    await db.admin.query("drop owned by erasure_owner; drop role erasure_owner");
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
  const tables = [
    "tenancy.erasure",
    "tenancy.erasure_approval",
    "tenancy.erasure_round_approval",
    "tenancy.erasure_step",
    "tenancy.erasure_register",
    "tenancy.erasure_restore",
    "docs.file",
  ];
  const copy = (t: string) => `public.${t.replace(".", "_")}_bak`;
  const backup = async () => {
    for (const t of tables)
      await db.admin.query(
        `drop table if exists ${copy(t)}; create table ${copy(t)} as table ${t}`,
      );
  };
  const restored = async () => {
    await db.admin.query("set session_replication_role = replica");
    for (const t of [...tables].reverse()) await db.admin.query(`delete from ${t}`);
    for (const t of tables) await db.admin.query(`insert into ${t} select * from ${copy(t)}`);
    await db.admin.query("set session_replication_role = origin");
  };
  const gate = () =>
    new ErasureRestore({
      kernel,
      audit: db.audit,
      register,
      erasures,
      officers: [OFFICER, `sub-${OFFICER2}`],
    });
  const user = { id: OWNER, platform: false };
  const left = async (x: { target: string }) =>
    (await files(A)).filter((f) => f.startsWith(`${x.target}-`));
  const repeat = () => gate().repeat(at(OFFICER), claims(OFFICER));

  it("lets nobody in but the two officers until what was erased is erased again", async () => {
    let g = gate();
    expect(await g.signInAllowed(user)).toBe(true);
    // Not restored: there is nothing to repeat, and nothing is marked.
    expect(await refusal(repeat())).toBe("not_restored");
    expect(await g.signInAllowed(user)).toBe(true);
    const [gone, held, kept] = [await ripe(), await ripe(), await ripe()];
    await backup();
    for (const x of [gone, held]) await erasures.start(at(CHECK), claims(CHECK), x);
    await erasures.run(job(A));
    await erasures.cancel(at(OWNER), kept, claims(OWNER));
    await restored();
    expect(await left(gone)).toHaveLength(3);

    // Without any mark: the files are ahead of the database. The same process notices it too.
    expect(await register.state()).toBe("ahead");
    for (const each of [g, gate()]) {
      g = each;
      expect(await g.signInAllowed(user)).toBe(false);
      expect(await g.signInAllowed({ id: ROOT, platform: true })).toBe(false);
      expect(await g.signInAllowed({ id: OFFICER, platform: true })).toBe(true);
      expect(await g.signInAllowed({ id: "x", subject: `sub-${OFFICER2}`, platform: true })).toBe(
        true,
      );
      expect(await g.signInAllowed({ id: OFFICER, platform: false })).toBe(false);
    }
    expect(await refusal(asked())).toBe("register_ahead");
    expect(await g.settle(job)).toBe(true); // no mark yet; the register itself keeps the door shut
    expect(await g.signInAllowed(user)).toBe(false);

    expect(await refusal(g.repeat(at(ROOT), claims(ROOT)))).toBe("IPB-SEC-005");
    expect(await refusal(g.repeat(at(OFFICER), claims(OFFICER, { amr: ["pwd"] })))).toBe("passkey");
    // Something newer than the erasure, made with the same id after the restore.
    await db.admin.query("insert into docs.file (tenant_id, id, owner) values ($1, $2, $3)", [
      A,
      `${gone.target}-new`,
      gone.target,
    ]);
    expect(await repeat()).toMatchObject({
      repeated: [gone.id, held.id],
      withoutTenant: [],
      failed: [],
    });
    expect(await repeat()).toMatchObject({ repeated: [] });
    expect(await g.signInAllowed(user)).toBe(false);
    expect(await g.settle(job)).toBe(false);
    expect(await refusal(asked())).toBe("restored");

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
    expect(await left(gone)).toEqual([`${gone.target}-new`]);
    expect(await g.settle(job)).toBe(true);
    expect(await g.signInAllowed(user)).toBe(true);
    const e: Erasure = await erasures.get(at(OWNER), A, held.id);
    expect(e).toMatchObject({ state: "held", repeated: true, approvals: [{ by: CHECK }] });
    const f = await db.admin.query("select closed from docs.file where owner = $1", [held.target]);
    expect(f.rows).toEqual([{ closed: true }, { closed: true }, { closed: true }]);
    // `kept` was never started: it is closed as in the backup, and can be cancelled again.
    expect((await erasures.get(at(OWNER), A, kept.id)).state).toBe("closed");
    await erasures.cancel(at(OWNER), kept, claims(OWNER));
    erasures = build();
    await erasures.run(job(A));
  });

  it("nothing lapses and nobody cancels before it is known what was purged", async () => {
    const x = await ripe();
    await backup();
    await erasures.start(at(CHECK), claims(CHECK), x);
    await erasures.run(job(A));
    await restored();
    await age(x.id, 20 * 24);
    expect((await erasures.run(job(A))).find((r) => r.id === x.id)?.state).toBe("waiting");
    expect(await refusal(erasures.cancel(at(OWNER), x, claims(OWNER)))).toBe("restored");
    await gate().mark();
    expect((await erasures.run(job(A))).find((r) => r.id === x.id)?.state).toBe("waiting");
    // Ended all the same, as when the register did not answer: the register knows better.
    await db.admin.query(`alter table tenancy.erasure disable trigger erasure_rules;
      update tenancy.erasure set ended_at = now(), ended_by = 'x', end_state = 'cancelled' where id = '${x.id}';
      alter table tenancy.erasure enable trigger erasure_rules`);
    await gate().repeat(at(OFFICER), claims(OFFICER));
    expect(await gate().settle(job)).toBe(false);
    await erasures.run(job(A));
    expect(await left(x)).toEqual([]);
    expect(await gate().settle(job)).toBe(true);
    expect(await gate().signInAllowed(user)).toBe(true);
  });

  it("a backup taken while an entry was being written can be opened again", async () => {
    const [x, y] = [await ripe(), await ripe()];
    const put = storage.putWithRetention;
    storage.putWithRetention = async () => {
      throw new Error("no bucket");
    };
    await erasures.start(at(CHECK), claims(CHECK), x);
    storage.putWithRetention = put;
    await backup();
    // In the life after the backup the number went to another entry.
    await db.admin.query(`set session_replication_role = replica;
      delete from tenancy.erasure_register where written_at is null;
      set session_replication_role = origin`);
    await erasures.start(at(CHECK), claims(CHECK), y);
    await erasures.run(job(A));
    await restored();
    expect(await register.state()).toBe("ahead");
    expect(await repeat()).toMatchObject({ repeated: [y.id], failed: [] });
    await erasures.run(job(A));
    expect([await left(x), await left(y)]).toEqual([[], []]);
    expect(await gate().settle(job)).toBe(true);
    expect(await register.state()).toBe("in_step");
  });

  it("one that cannot be repeated or erased does not hold up the others", async () => {
    const [bad, good] = [await ripe(), await ripe()];
    await backup();
    for (const x of [bad, good]) await erasures.start(at(CHECK), claims(CHECK), x);
    await erasures.run(job(A));
    await restored();
    const breaks = (step: "close" | "eraseBatch") =>
      build({
        handlers: {
          objects: handler, // of the files whose period was over, which the register holds as well
          workspace: handler, // of the workspace that had left, likewise
          account: {
            ...handler,
            [step]: async (tx: Tx, w: { id: string }) => {
              if (w.id === bad.id) throw new Error("broken");
              return (handler[step] as (t: Tx, w: unknown) => Promise<unknown>)(tx, w);
            },
          } as typeof handler,
        },
      });
    erasures = breaks("close");
    expect(await repeat()).toMatchObject({
      repeated: [good.id],
      failed: [{ erasureId: bad.id, why: "error" }],
    });
    await erasures.run(job(A));
    // Its data is open again, so nobody comes in before the cause is mended.
    expect(await gate().settle(job)).toBe(false);
    erasures = breaks("eraseBatch");
    expect(await repeat()).toMatchObject({ repeated: [bad.id], failed: [] });
    expect(await refusal(erasures.run(job(A)))).toBe("broken");
    // Closed and held: the others can sign in.
    expect((await erasures.get(at(OWNER), A, bad.id)).state).toBe("held");
    expect(await gate().settle(job)).toBe(true);
    erasures = build();
    await erasures.run(job(A));
    expect(await left(bad)).toEqual([]);
  });

  it("one that stayed closed comes back with the round in which it was approved (PR-UDF-172)", async () => {
    const option = { staysClosed: { firstDay: async () => null } };
    erasures = build(option);
    const x = await closed();
    await backup();
    await age(x.id, 45 * 24);
    await erasures.run(job(A));
    for (const id of [ADMIN, CHECK2]) await erasures.approve(at(id), claims(id), x);
    await erasures.run(job(A));
    await age(x.id, 72);
    await erasures.start(at(ADMIN), claims(ADMIN), x);
    await erasures.run(job(A));
    await restored();
    expect((await erasures.get(at(OWNER), A, x.id)).round).toBe(1);
    // The job repeats it even where the product has taken the option away since.
    erasures = build();
    expect((await repeat()).failed).toEqual([]);
    const e = await erasures.get(at(OWNER), A, x.id);
    expect(e).toMatchObject({ state: "running", round: 2, checkers: 2, staysClosed: true });
    expect(e.approvals.map((a) => a.by).sort()).toEqual([ADMIN, CHECK2].sort());
    await erasures.run(job(A));
    expect((await erasures.get(at(OWNER), A, x.id)).state).toBe("done");
    expect(await gate().settle(job)).toBe(true);
  });

  it("one whose period was over comes back as such, whether it was known or not (PR-LD-75)", async () => {
    const OVER = "R1-D-905";
    decisions.push(`docs:objects:${OVER}`);
    // The product's mark of the deletion is not in the backup; `close` puts it back.
    const deleted = new Set<string>();
    erasures = build({
      handlers: {
        objects: {
          ...handler,
          close: async (tx, w) => {
            if (w.periodOver) for (const t of w.targets) deleted.add(t);
            await handler.close(tx, w);
          },
        },
      },
      periodOver: {
        decision: OVER,
        over: async (_tx, w) => (w.targets.every((t) => deleted.has(t)) ? "clear" : "stop"),
      },
    });
    for (const known of [true, false]) {
      const target = `gone${++n}`;
      await seed(A, target, 3);
      if (!known) await backup();
      deleted.add(target);
      const e = await erasures.request(at(DPO), claims(DPO), {
        kind: "objects",
        tenantId: A,
        targets: [target],
        periodOver: true,
      });
      const x = { id: e.id, tenantId: A, target };
      await erasures.approve(at(ROOT), claims(ROOT), x);
      await erasures.run(job(A));
      await age(x.id, 72);
      await erasures.close(at(ROOT), claims(ROOT), x);
      await age(x.id, 28 * 24);
      await erasures.run(job(A));
      await age(x.id, 2 * 24);
      if (known) await backup();
      await erasures.start(at(ROOT), claims(ROOT), x);
      await erasures.run(job(A));
      expect(await left(x)).toEqual([]);
      await restored();
      expect((await left(x)).length).toBe(3);
      deleted.clear();
      await gate().mark();
      await repeat();
      await erasures.run(job(A));
      expect(await gate().settle(job)).toBe(true);
      expect(await erasures.get(at(OWNER), A, x.id)).toMatchObject({
        state: "done",
        periodOver: true,
        repeated: true,
      });
      expect(await left(x)).toEqual([]);
    }
  });

  it("a workspace that had left comes back as such, with the client's yes (PR-UDF-180)", async () => {
    const LEFT = "R1-D-906";
    decisions.push(`docs:workspace:${LEFT}`);
    await db.admin
      .query(`select tenancy.erasure_names_left_role('UDF_EXIT_DESK', true, false, 'the exit of a client'),
      tenancy.erasure_names_left_role('UDF_EXIT_HEAD', false, true, 'the exit of a client')`);
    erasures = build({
      leftWorkspace: {
        decision: LEFT,
        agreed: async (_tx, w) => (w.left ? "clear" : "stop"),
        exitComplete: async () => "clear",
      },
    });
    const today = new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
    const yes = { key: "exit/2026/yes.pdf", sha256: "e".repeat(64), on: today };
    await seed(GONE, "again", 2);
    await backup();
    const e = await erasures.request(at(DESK), claims(DESK), {
      kind: "workspace",
      tenantId: GONE,
      targets: [GONE],
      left: yes,
    });
    const x = { id: e.id, tenantId: GONE };
    for (const by of [HEAD, HEAD2]) await erasures.approve(at(by), claims(by), x);
    await week(x.id);
    await erasures.close(at(HEAD), claims(HEAD), x);
    await age(x.id, 28 * 24);
    await erasures.run(job(GONE));
    await age(x.id, 2 * 24);
    await erasures.start(at(HEAD), claims(HEAD), x);
    await erasures.run(job(GONE));
    expect(await files(GONE)).toEqual([]);
    await restored();
    expect(await files(GONE)).toHaveLength(2);
    await gate().mark();
    await repeat();
    await erasures.run(job(GONE));
    expect(await gate().settle(job)).toBe(true);
    expect(await erasures.get(at(OFFICER), GONE, x.id)).toMatchObject({
      state: "done",
      left: yes,
      repeated: true,
    });
    expect(await files(GONE)).toEqual([]);
    await db.admin.query("delete from tenancy.erasure_left_role");
  });

  it("PostgreSQL repeats only what the register holds, to the letter, and only after a restore", async () => {
    const x = await ripe();
    await backup();
    await erasures.start(at(CHECK), claims(CHECK), x);
    await erasures.run(job(A));
    const { register: no } = (await erasures.get(at(OWNER), A, x.id)).report!.report;
    await restored();
    const entry = (await register.read(no))!;
    const ev = entry.evidence as { closed: Record<string, string>; started: { by: string } };
    const officer = { ...at(OFFICER), tenantId: A };
    const sql = `update tenancy.erasure set opens_at = $2, closed_at = $3, purge_at = $4, started_by = $5,
      register_no = $6, cutoff = $7, started_at = clock_timestamp(), repeated = true where id = $1`;
    const values = (over: Record<number, unknown> = {}) =>
      [
        x.id,
        ev.closed.opens_at,
        ev.closed.at,
        ev.closed.purge_at,
        ev.started.by,
        no,
        entry.cutoff,
      ].map((v, i) => over[i] ?? v);
    const write = (v: unknown[]) =>
      refusal(
        kernel.mutate(
          officer,
          async (tx) => {
            await tx.query(sql, v);
            await db.audit.record(tx, { action: "test.raw", resourceType: "x", resourceId: "x" });
            throw new Error("allowed");
          },
          { action: "tenancy.erasure.repeat" },
        ),
      );
    const takeOver = async () =>
      kernel.mutate(
        at(OFFICER),
        async (tx) => {
          await register.takeOver(tx, await register.ahead());
          await db.audit.record(tx, { action: "test.raw", resourceType: "x", resourceId: "x" });
        },
        { action: "tenancy.erasure.register.read" },
      );
    expect(await write(values())).toBe("42501"); // the register does not know it yet
    await takeOver();
    expect(await write(values())).toBe("42501"); // no restore is marked
    await gate().mark();
    for (const over of [
      { 3: new Date(Date.parse(ev.closed.purge_at!) - 1000) },
      { 4: OWNER },
      { 5: no - 1 },
      { 6: new Date(Date.parse(entry.cutoff!) + 1000) },
    ] as Record<number, unknown>[])
      expect([over, await write(values(over))]).toEqual([over, "42501"]);
    expect(await write(values())).toBe("allowed");
    await repeat();
    await erasures.run(job(A));
    expect(await gate().settle(job)).toBe(true);
  });

  it("a false entry in the database is found by its file, and the register is not opened anew", async () => {
    await gate().mark();
    const all = new Map(storage.objects);
    const last = [...all.keys()].sort().at(-1)!;
    storage.objects.clear();
    expect(await gate().settle(job)).toBe(false);
    await backup();
    await db.admin.query(
      "set session_replication_role = replica; delete from tenancy.erasure_register; set session_replication_role = origin",
    );
    expect(await refusal(register.open(at(OFFICER)))).toBe("register_not_known");
    await restored();
    storage.objects.set(last, all.get(last)!);
    expect(await refusal(repeat())).toBe("register_not_known");
    for (const [k, v] of all) storage.objects.set(k, v);
    expect(await gate().settle(job)).toBe(true);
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

  it("a later file without the next one is a gap, and not in step", async () => {
    const keys = [...storage.objects.keys()].sort();
    const no = keys.length;
    const key = keys
      .at(-1)!
      .replace(String(no - 1).padStart(26, "0"), String(no + 1).padStart(26, "0"));
    expect(keys).not.toContain(key);
    storage.objects.set(key, storage.objects.get(keys.at(-1)!)!);
    expect(await register.state()).toBe("not_known");
    storage.objects.delete(key);
    expect(await register.state()).toBe("in_step");
  });

  it("a new signing key reads the old files only when the old key is named", async () => {
    const of = (o: { earlierKeyIds?: string[]; retainDays?: number }) =>
      new ErasureRegister({
        kernel,
        audit: db.audit,
        storage,
        kms,
        signingKeyId: "local:sign:erasure-2",
        retainDays: 125,
        ...o,
      });
    expect(await of({}).state()).toBe("not_known");
    expect(await of({ earlierKeyIds: [LOCAL_KMS_KEYS.anchorSigning] }).state()).toBe("in_step");
    // Its files outlive every backup.
    expect(() => build({ register: of({ retainDays: 124 }) })).toThrow(/90 days longer/);
  });
});
void ROOT2;
