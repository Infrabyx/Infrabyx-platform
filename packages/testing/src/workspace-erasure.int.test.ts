// PR-LD-20 (R1-D-674; docs/phases/R1-deletion-plan.md; @IPB-02-AT-12 @IPB-02-AT-13): the tables of a
// whole workspace, erased by `Erasures`. Every table of every package gets a row of two workspaces: one
// is erased, the other is not touched.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { SignedErasureReport } from "@infrabyx/contracts";
import {
  inClosedWorkspaces,
  type KernelContext,
  type MutationKernel,
} from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { LOCAL_KMS_KEYS, LocalKms, newId } from "@infrabyx/crypto";
import { MemoryStorage } from "@infrabyx/fakes";
import { AuditService, AuditSweep } from "@infrabyx/audit";
import {
  ErasureRegister,
  Erasures,
  TenantEntitlements,
  TenantSweep,
  workspaceTables,
} from "@infrabyx/tenancy";
import { platformContext, withTenant } from "./context.js";
import { startPostgres, type TestDatabase } from "./postgres.js";

const [A, B, C, D] = [newId("tnt"), newId("tnt"), newId("tnt"), newId("tnt")];
const PEOPLE: Record<string, [tenant: string, role: string]> = {};
const person = (tenant: string, role: string) => {
  const id = newId("usr");
  PEOPLE[id] = [tenant, role];
  return id;
};
const team = (t: string) => ({
  owner: person(t, "ORG_OWNER"),
  one: person(t, "ORG_CHECKER"),
  two: person(t, "ORG_CHECKER"),
});
const TEAM = { [A]: team(A), [C]: team(C), [D]: team(D) };
const OFFICER = person("tnt_platform", "PLT_SECURITY_OFFICER");

interface ErasureRef {
  id: string;
  tenantId: string;
}
let db: TestDatabase;
let erasures: Erasures;

const at = (id: string): KernelContext => {
  const [tenant, role] = PEOPLE[id]!;
  return tenant === "tnt_platform"
    ? platformContext([role], tenant, id)
    : withTenant(tenant, [role], { principal: { id, subject: `sub-${id}` } });
};
const claims = (id: string): VerifiedClaims => ({
  sub: `sub-${id}`,
  uid: id,
  tid: PEOPLE[id]![0],
  typ: "user",
  roles: [PEOPLE[id]![1]] as never,
  acr: "aal3",
  amr: ["pwd", "hwk"],
  auth_time: Math.floor(Date.now() / 1000),
  iat: 1,
  exp: 9_999_999_999,
});
const job = (tenantId: string): KernelContext => ({
  tenantId,
  principal: { id: "svc_erasure_job", type: "service", roles: [] },
});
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
    update tenancy.erasure_approval set approved_at = approved_at - make_interval(hours => ${hours})
      where erasure_id = '${id}';
    alter table tenancy.erasure_approval enable trigger erasure_approval_rules;`);

const asked = async (t: string): Promise<ErasureRef> => {
  const e = await erasures.request(at(TEAM[t]!.owner), claims(TEAM[t]!.owner), {
    kind: "workspace",
    tenantId: t,
    targets: [t],
  });
  return { id: e.id, tenantId: t };
};
const closed = async (t: string) => {
  const x = await asked(t);
  for (const id of [TEAM[t]!.one, TEAM[t]!.two]) await erasures.approve(at(id), claims(id), x);
  await age(x.id, 120);
  await erasures.run(job(t));
  await age(x.id, 48);
  await erasures.close(at(TEAM[t]!.one), claims(TEAM[t]!.one), x);
  return x;
};
const started = async (x: ErasureRef) => {
  await age(x.id, 28 * 24);
  await erasures.run(job(x.tenantId));
  await age(x.id, 2 * 24);
  await erasures.start(at(TEAM[x.tenantId]!.one), claims(TEAM[x.tenantId]!.one), x);
};
const left = (r: SignedErasureReport | null) =>
  Object.fromEntries((r?.report.places ?? []).map((p) => [p.place, p]));

interface Table {
  name: string;
  does: string;
  tenant_column: string;
}
const tables = async () =>
  (
    await db.admin.query<Table>(
      "select name, does, tenant_column from tenancy.erasure_table where name not like '%.*' order by name",
    )
  ).rows;
const hasTenant = async (t: Table) =>
  (
    await db.admin.query(
      "select 1 from pg_attribute where attrelid = $1::regclass and attname = $2 and attnum > 0",
      [t.name, t.tenant_column],
    )
  ).rows.length > 0;

/** Tables that the erasure and the people of this test fill by themselves. */
const REAL =
  /^(tenancy\.(tenant|user|membership|erasure.*|workspace_closure|staff_key.*)|audit\..*|meta\..*)$/;

/**
 * One row of a workspace in a table: every text is the id of the workspace, so whatever points to another
 * table finds the row there. The checks of the values are taken away in this database.
 */
const value = (type: string, tenant: string): string => {
  if (type.endsWith("[]")) return "'{}'";
  if (/^(text|character varying|name)/.test(type)) return `'${tenant}'`;
  if (/^(bigint|integer|smallint|numeric|double precision|real)/.test(type)) return "1";
  if (/^(timestamp|date)/.test(type)) return "now() - interval '1 year'";
  if (type === "boolean") return "false";
  if (/^jsonb?$/.test(type)) return "'{}'";
  if (type === "tsvector") return "''";
  if (type === "uuid") return `md5('${tenant}')::uuid`;
  if (type === "bytea") return "'\\x00'";
  const vector = /^(?:half)?vec(?:tor)?(?:\((\d+)\))?$/.exec(type);
  if (vector) return `array_fill(1, array[${vector[1] ?? 3}])::${type}`;
  return "null";
};
const fill = async (t: Table, tenant: string) => {
  const columns = (
    await db.admin.query<{ name: string; type: string }>(
      `select quote_ident(attname) as name, format_type(atttypid, atttypmod) as type from pg_attribute
        where attrelid = $1::regclass and attnum > 0 and not attisdropped and attgenerated = '' and attidentity = ''`,
      [t.name],
    )
  ).rows;
  await db.admin.query(
    `insert into ${t.name} (${columns.map((c) => c.name).join(", ")})
     values (${columns.map((c) => value(c.type, tenant)).join(", ")})`,
  );
};
/** What a workspace has in a table: how many rows, and a hash of them. */
const rowsOf = async (t: Table, tenant: string) =>
  (
    await db.admin.query<{ n: number; hash: string | null }>(
      `select count(*)::int as n, md5(string_agg(x::text, '|' order by x::text)) as hash
         from ${t.name} x where ${t.tenant_column} = $1`,
      [tenant],
    )
  ).rows[0]!;
const photo = async (of: readonly Table[], tenant: string) => {
  const out: Record<string, { n: number; hash: string | null }> = {};
  for (const t of of) out[t.name] = await rowsOf(t, tenant);
  return out;
};

let all: Table[];

beforeAll(async () => {
  db = await startPostgres();
  const kms = new LocalKms();
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name) values
       ($1, 'LD', 'A'), ($2, 'LD', 'B'), ($3, 'LD', 'C'), ($4, 'LD', 'D'), ('tnt_platform', 'PLATFORM', 'P')`,
    [A, B, C, D],
  );
  for (const [id, [tenant, role]] of Object.entries(PEOPLE)) {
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

  all = [];
  for (const t of await tables()) if (await hasTenant(t)) all.push(t);
  const unfilled: string[] = [];
  await db.admin.query("set session_replication_role = replica");
  for (const t of all.filter((x) => !REAL.test(x.name))) {
    const checks = await db.admin.query<{ name: string }>(
      "select quote_ident(conname) as name from pg_constraint where conrelid = $1::regclass and contype = 'c' and conislocal",
      [t.name],
    );
    for (const c of checks.rows)
      await db.admin.query(`alter table ${t.name} drop constraint if exists ${c.name}`);
    for (const tenant of [A, B])
      await fill(t, tenant).catch((e: Error) => unfilled.push(`${t.name}: ${e.message}`));
  }
  await db.admin.query("set session_replication_role = origin");
  expect(unfilled).toEqual([]);

  const register = new ErasureRegister({
    kernel: db.kernel,
    audit: db.audit,
    storage: new MemoryStorage(),
    kms,
    signingKeyId: LOCAL_KMS_KEYS.anchorSigning,
    retainDays: 125,
  });
  await register.open(at(OFFICER));
  erasures = new Erasures({
    kernel: db.kernel,
    audit: db.audit,
    product: "docs",
    enabled: { workspace: "R1-D-900" },
    switch: { decisions: async () => ["docs:workspace:R1-D-900"], authors: async () => [] },
    handlers: { workspace: workspaceTables },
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
});
afterAll(() => db?.end());

describe("the tables of a workspace", () => {
  it("every table that erases, strips or keeps has a row of both workspaces", async () => {
    const empty = Object.entries(await photo(all, A)).filter(
      ([name, r]) => !r.n && !REAL.test(name),
    );
    expect(empty).toEqual([]);
    expect(all.length).toBeGreaterThan(150);
  });

  it("nobody works in a closed workspace, and a cancellation opens it again", async () => {
    const x = await closed(C);
    const read = (k: MutationKernel = db.kernel) =>
      k.read(at(TEAM[C]!.owner), (tx) => tx.query("select 1 from tenancy.tenant"));
    await expect(read()).rejects.toMatchObject({
      code: "IPB-SEC-005",
      meta: { reason: "workspace_closed" },
    });
    await expect(read(inClosedWorkspaces(db.kernel))).resolves.toBeDefined();
    const swept = async (includeClosed: boolean) => {
      const kernel = includeClosed ? inClosedWorkspaces(db.kernel) : db.kernel;
      const sweep = new TenantSweep({ kernel, audit: db.audit, includeClosed });
      const done = await sweep.run(async () => 1);
      expect(done.filter((d) => !d.ok)).toEqual([]);
      return done.some((d) => d.tenantId === C);
    };
    expect(await swept(false)).toBe(false);
    expect(await swept(true)).toBe(true);
    await erasures.cancel(at(TEAM[C]!.owner), x, claims(TEAM[C]!.owner));
    await expect(read()).resolves.toBeDefined();
  });

  it("the rows of one go, the evidence stays, and the other is not touched", async () => {
    const other = await photo(all, B);
    const before = await photo(all, A);
    const x = await closed(A);
    const closedOnly = await photo(all, A);
    for (const t of all.filter((y) => !/^(tenancy\.(erasure|workspace_)|audit\.)/.test(y.name)))
      expect(closedOnly[t.name], t.name).toEqual(before[t.name]);
    await started(x);
    // One batch for each table at least, so more than one round of 100.
    const rounds = [];
    for (let i = 0; i < 3; i++) rounds.push(...(await erasures.run(job(A))).map((r) => r.state));
    expect(rounds).toEqual(["running", "done"]);
    const e = await erasures.get(at(OFFICER), A, x.id);
    const after = await photo(all, A);
    const wrong: string[] = [];
    for (const t of all) {
      const [was, is] = [before[t.name]!, after[t.name]!];
      if (t.does === "erase" && is.n) wrong.push(`${t.name} has ${is.n} left`);
      if (t.does === "strip" && (is.n !== was.n || is.hash === was.hash)) wrong.push(t.name);
      if (t.does === "stay" && !/^(tenancy\.(erasure|workspace_)|audit\.)/.test(t.name))
        if (is.hash !== was.hash) wrong.push(`${t.name} changed`);
    }
    expect(wrong).toEqual([]);
    expect(await photo(all, B)).toEqual(other);
    expect(e.state).toBe("done");
    for (const t of all.filter((y) => y.does === "erase" || y.does === "strip"))
      expect(left(e.report)[t.name], t.name).toMatchObject({ left: 0 });
  });

  it("nobody else erases a row, in or out of a closed workspace", async () => {
    const x = await closed(C);
    const sql = (text: string, values: unknown[] = [], action = "tenancy.erasure.batch") =>
      inClosedWorkspaces(db.kernel).mutate(job(C), (tx) => tx.query(text, values), { action });
    // Before the start.
    await expect(
      sql("select tenancy.erasure_rows($1, 'tenancy.membership', 10)", [x.id]),
    ).rejects.toMatchObject({ code: "42501" });
    const member = await db.admin.query(
      `select r.rolname from pg_roles r where pg_has_role(r.oid, 'svc_workspace_eraser', 'member')
          and not r.rolsuper and r.rolname like any (array['app_%', 'svc_%']) and r.rolname <> 'svc_workspace_eraser'`,
    );
    expect(member.rows).toEqual([]);
    await expect(
      sql("update tenancy.workspace_closure set opened_at = now()", [], "tenancy.erasure.cancel.x"),
    ).rejects.toMatchObject({ code: "42501" });
    await expect(sql("select tenancy.closed_workspaces()")).rejects.toMatchObject({
      code: "42501",
    });
    await started(x);
    // After it: only a place of its plan, and only its own workspace's.
    await expect(
      sql("select tenancy.erasure_rows($1, 'tenancy.erasure', 10)", [x.id]),
    ).rejects.toMatchObject({ code: "42501" });
    const other = await photo(all, B);
    await sql("select tenancy.erasure_rows($1, 'tenancy.membership', 10)", [x.id]).catch(() => 0);
    expect(await photo(all, B)).toEqual(other);
  });

  it("a lapsed licence of a closed workspace stops nobody's notice, and its ledger is still checked", async () => {
    // C is closed since the test before.
    for (const [t, n] of [
      [C, "A"],
      [B, "B"],
    ])
      await db.admin.query(
        `insert into tenancy.entitlement (id, tenant_id, sku, version, kind, valid_from, valid_until,
           reason, requested_by, approved_by, approval_id)
         values ($1, $2, 'LAPSED', 1, 'GRANT', current_date - 90, current_date - 9, 'a licence that ended', 'a', 'b', 'c')`,
        [`lic_01JAAAAAAAAAAAAAAAAAAAAAA${n}`, t],
      );
    const licences = new TenantEntitlements({ kernel: db.kernel, audit: db.audit });
    expect(
      await licences.recordLapses(
        platformContext(["PLT_SUPER_ADMIN"], "tnt_platform", "svc_lapse"),
      ),
    ).toBe(1);
    const sweep = new AuditSweep({
      service: new AuditService({ kernel: db.kernel, sink: db.audit, product: "LD" }),
      tenants: new TenantSweep({ kernel: db.kernel, audit: db.audit }),
    });
    const done = await sweep.verifyAll();
    expect(done.failed).toEqual([]);
    expect(done.results.map((r) => r.tenantId)).toContain(C);
  });

  describe("tables of a product", () => {
    const make = (table: string, more: string) =>
      db.admin.query(`
        create table docs.${table} (tenant_id text not null, id text primary key, ${more});
        alter table docs.${table} enable row level security;
        alter table docs.${table} force row level security;
        create policy t on docs.${table} using (tenant_id = current_setting('app.tenant_id', true))
          with check (tenant_id = current_setting('app.tenant_id', true));
        grant select, insert on docs.${table} to app_rw;`);
    const plan = () =>
      db.kernel.read(at(TEAM[D]!.owner), (tx) =>
        workspaceTables.plan(tx, { targets: [D] } as never),
      );
    beforeAll(async () => {
      await db.admin.query("create schema docs; grant usage on schema docs to app_rw");
      await make("folder", "parent text references docs.folder (id)");
      await make(
        "paper",
        "folder text references docs.folder (id), keep_until timestamptz not null default now()",
      );
      for (const t of [B, D])
        await db.admin.query(
          `insert into docs.folder select $1, $1 || '-' || g, case when g > 1 then $1 || '-' || (g - 1) end
             from generate_series(1, 4) g`,
          [t],
        );
      await db.admin.query(
        `insert into docs.paper values ($1, 'old', $1 || '-4', now() - interval '1 day'),
           ($1, 'due', null, now() + interval '1 year')`,
        [D],
      );
    });

    it("a guard is as it was for everybody else: always on, for a statement, or switched off", async () => {
      await make("guarded", "note text");
      await db.admin.query(`
        create function docs.no() returns trigger language plpgsql as $$ begin raise exception 'never'; end $$;
        create trigger a before delete on docs.guarded for each row execute function docs.no();
        create trigger b before delete on docs.guarded for each statement execute function docs.no();
        create trigger c before delete on docs.guarded for each row execute function docs.no();
        alter table docs.guarded enable always trigger a, disable trigger c;
        select tenancy.erasure_covers('erase', array['docs.guarded'])`);
      const { rows } = await db.admin.query(
        `select tgname, tgenabled, pg_get_triggerdef(oid) ~ 'svc_workspace_eraser' as lets_by
           from pg_trigger where tgrelid = 'docs.guarded'::regclass order by 1`,
      );
      expect(rows).toEqual([
        { tgname: "a", tgenabled: "A", lets_by: true },
        { tgname: "b", tgenabled: "O", lets_by: true },
        { tgname: "c", tgenabled: "D", lets_by: true },
      ]);
      await expect(db.admin.query("delete from docs.guarded")).rejects.toThrow("never");
      await db.admin.query("drop table docs.guarded");
      await db.admin.query("delete from tenancy.erasure_table where name = 'docs.guarded'");
    });

    it("a partition's own guard lets the erasure by, and a state of its own stays", async () => {
      await db.admin.query(`
        create table docs.log (tenant_id text not null, day int not null) partition by list (day);
        create table docs.log_1 partition of docs.log for values in (1);
        create table docs.log_2 partition of docs.log for values in (2);
        create trigger a before delete on docs.log for each row execute function docs.no();
        create trigger b before delete on docs.log_1 for each row execute function docs.no();
        alter table docs.log_2 enable always trigger a;
        select tenancy.erasure_covers('erase', array['docs.log'])`);
      const { rows } = await db.admin.query(
        `select tgrelid::regclass::text as t, tgname, tgenabled, pg_get_triggerdef(oid) ~ 'svc_workspace_eraser' as lets_by
           from pg_trigger where tgrelid = any (array['docs.log', 'docs.log_1', 'docs.log_2']::regclass[]) order by 1, 2`,
      );
      expect(rows.map((r) => [r.t, r.tgname, r.tgenabled, r.lets_by])).toEqual([
        ["docs.log", "a", "O", true],
        ["docs.log_1", "a", "O", true],
        ["docs.log_1", "b", "O", true],
        ["docs.log_2", "a", "A", true],
      ]);
      await db.admin.query("drop table docs.log");
      await db.admin.query("delete from tenancy.erasure_table where name = 'docs.log'");
    });

    it("another workspace's row does not go by a foreign key that crosses over", async () => {
      await make("shelf", "note text");
      await make("book", "shelf text");
      await db.admin.query(`
        select tenancy.erasure_covers('erase', array['docs.shelf', 'docs.book']);
        alter table docs.book add foreign key (shelf) references docs.shelf (id) on delete cascade`);
      await db.admin.query("insert into docs.shelf values ($1, 's')", [D]);
      await db.admin.query("insert into docs.book values ($1, 'b', 's')", [B]);
      const remove = () =>
        db.admin
          .query(`begin; set local app.tenant_id = '${D}'; set local app.action = 'tenancy.erasure.batch';
          delete from docs.shelf; commit`);
      await db.admin.query(
        `select tenancy.erasure_covers('erase', array['docs.folder', 'docs.paper'])`,
      );
      // The key came after the table was named.
      await expect(plan()).rejects.toThrow("name docs.book again");
      await db.admin.query("select tenancy.erasure_covers('erase', array['docs.book'])");
      await expect(plan()).resolves.toBeDefined();
      await expect(remove()).rejects.toThrow("a row of another workspace in docs.book");
      await db.admin.query("rollback");
      await db.admin.query("update docs.book set tenant_id = $1", [D]);
      await remove();
      expect((await db.admin.query("select 1 from docs.book")).rows).toEqual([]);
      await db.admin.query("drop table docs.book, docs.shelf");
      await db.admin.query(
        "delete from tenancy.erasure_table where name in ('docs.book', 'docs.shelf', 'docs.folder', 'docs.paper')",
      );
      for (const t of ["folder", "paper"])
        await db.admin.query(`drop policy workspace_eraser_read on docs.${t};
          drop policy workspace_eraser_erase on docs.${t}`);
    });

    it("one that nobody named stops the request, and so does a row that stays and points to one that goes", async () => {
      await expect(plan()).rejects.toThrow(/docs\.folder, docs\.paper: name them/);
      await db.admin.query(`select tenancy.erasure_covers('erase', array['docs.folder']);
        select tenancy.erasure_covers('stay', array['docs.paper'], 'a paper that must be kept')`);
      await expect(plan()).rejects.toThrow("docs.paper to docs.folder");
      await expect(
        db.admin.query("select tenancy.erasure_covers('erase', array['docs.nothing'])"),
      ).rejects.toThrow("there is no table docs.nothing");
    });

    it("rows that point to rows of the same table go level by level, and a row with a date stays until then", async () => {
      await db.admin.query(`select tenancy.erasure_covers('erase', array['docs.paper'],
        'a paper that must be kept until its date', p_keep_if => 'keep_until > now()')`);
      // A kept paper would hold its folder for ever, or go with it.
      await expect(plan()).rejects.toThrow("docs.paper to docs.folder");
      await db.admin.query(`select tenancy.erasure_covers('erase', array['docs.folder'],
        'the folder of a paper that must be kept',
        p_keep_if => 'exists (select 1 from docs.paper p where p.folder = folder.id and p.keep_until > now())')`);
      const places = await plan();
      expect(places.filter((p) => p.place.startsWith("docs."))).toEqual([
        { place: "docs.paper", does: "erase", count: 1 },
        {
          place: "docs.paper:kept",
          does: "stay",
          count: 1,
          why: "a paper that must be kept until its date",
        },
        { place: "docs.folder", does: "erase", count: 4 },
        {
          place: "docs.folder:kept",
          does: "stay",
          count: 0,
          why: "the folder of a paper that must be kept",
        },
      ]);
      const x = await closed(D);
      await started(x);
      for (let i = 0; i < 3; i++) await erasures.run(job(D));
      const e = await erasures.get(at(OFFICER), D, x.id);
      expect(e.state).toBe("done");
      expect(left(e.report)).toMatchObject({
        "docs.paper": { erased: 1, left: 0 },
        "docs.paper:kept": { left: 1 },
        "docs.folder": { erased: 4, left: 0 },
      });
      const { rows } = await db.admin.query(
        "select tenant_id, id from docs.folder union all select tenant_id, id from docs.paper order by id",
      );
      expect(rows.map((r) => r.id).sort()).toEqual(
        [1, 2, 3, 4]
          .map((g) => `${B}-${g}`)
          .concat("due")
          .sort(),
      );
    });
  });
});
