// Statutory audit capture on PostgreSQL (PR-FBX-10 item 2; R1-D-25; audit/0003): every insert,
// update and delete on a registered table is captured with its values and context, chained per
// tenant and verified in TypeScript; nobody but the capture function can write it; the guard
// refuses every way of switching it off; and the daily anchor signs its head.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { ObjectMeta, StoragePort } from "@infrabyx/contracts/ports";
import { LOCAL_KMS_KEYS, LocalKms, localDevKey } from "@infrabyx/crypto";
import { PgKernel } from "@infrabyx/tenancy";
import { lintRls } from "@infrabyx/tenancy/rls-lint";
import { StatutoryCapture, verifyCaptureChain } from "./capture.js";
import { AuditService, verifyCaptureAgainstAnchor, type AnchorFile } from "./service.js";
import { PgAuditSink } from "./sink.js";
import { freshDb } from "./__tests__/db.js";

class MemoryStorage {
  readonly objects = new Map<string, { body: Uint8Array }>();
  async putWithRetention(key: string, body: Uint8Array, _r: Date, _m: ObjectMeta): Promise<void> {
    this.objects.set(key, { body });
  }
}

let db: Awaited<ReturnType<typeof freshDb>>;
let kernel: PgKernel;
const sink = new PgAuditSink({ pseudonymKey: localDevKey(LOCAL_KMS_KEYS.auditPseudonym) });
const kms = new LocalKms();
let svc: AuditService;
let capture: StatutoryCapture;
const ctx = (tenantId: string, over: Partial<KernelContext> = {}): KernelContext => ({
  tenantId,
  principal: { id: "usr_acct", type: "user", roles: ["ORG_ADMIN"] },
  traceId: "trace-1",
  entityId: "ent_books",
  ...over,
});

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
  svc = new AuditService({
    kernel,
    sink,
    product: "FBX",
    storage: new MemoryStorage() as unknown as StoragePort,
    kms,
    anchorKeyId: LOCAL_KMS_KEYS.anchorSigning,
  });
  capture = new StatutoryCapture({ kernel, batch: 7 });
  // A product's books-of-account table, registered as its migration would.
  await db.admin.query(`
    create schema books;
    grant usage on schema books to app_rw, app_ro;
    create table books.journal_line (
      id text primary key, tenant_id text not null, account text not null, amount numeric not null
    );
    alter table books.journal_line enable row level security;
    alter table books.journal_line force row level security;
    create policy journal_line_tenant on books.journal_line for all
      using (tenant_id = current_setting('app.tenant_id', true))
      with check (tenant_id = current_setting('app.tenant_id', true));
    grant select, insert, update, delete on books.journal_line to app_rw;
    select audit.register_capture('books.journal_line');
  `);
});
afterAll(async () => db?.end());

const post = (c: KernelContext, sql: string, params: unknown[], reason?: string) =>
  kernel.mutate(
    c,
    async (tx) => {
      await tx.query(sql, params);
      await sink.record(tx, {
        action: "books.journal.post",
        resourceType: "journal",
        resourceId: "j1",
      });
    },
    { action: "books.journal.post", ...(reason !== undefined ? { reason } : {}) },
  );

describe("@IPB-02-51 statutory audit capture (audit/0003, R1-D-25)", () => {
  it("captures insert, update and delete with before and after values, the actor, the database login and role, the transaction and the reason", async () => {
    const c = ctx("tnt_books");
    await post(c, "insert into books.journal_line values ('l1', 'tnt_books', '1001', 100)", []);
    await post(c, "update books.journal_line set amount = 120 where id = 'l1'", [], "rounding fix");
    await post(c, "delete from books.journal_line where id = 'l1'", []);
    const rows = await capture.query(c);
    expect(rows.map((r) => r.op)).toEqual(["insert", "update", "delete"]);
    const [ins, upd, del] = rows;
    expect(JSON.parse(ins!.after_values!)).toMatchObject({ id: "l1", amount: 100 });
    expect(ins!.before_values).toBeNull();
    expect(JSON.parse(upd!.before_values!).amount).toBe(100);
    expect(JSON.parse(upd!.after_values!).amount).toBe(120);
    expect(del!.after_values).toBeNull();
    expect(JSON.parse(ins!.row_key)).toEqual({ id: "l1" });
    expect(upd).toMatchObject({
      table_name: "books.journal_line",
      actor_id: "usr_acct",
      entity_id: "ent_books",
      trace_id: "trace-1",
      action: "books.journal.post",
      reason: "rounding fix",
      db_role: "app_rw",
    });
    expect(upd!.db_user.length).toBeGreaterThan(0);
    expect(Number(upd!.txid)).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => r.txid)).size).toBe(3);
    expect(await svc.verifyCapture(c)).toMatchObject({ ok: true, checked: 3, problems: [] });
    // A reason is 1 to 500 characters, checked before the transaction starts.
    await expect(post(c, "select 1", [], "")).rejects.toThrow(RangeError);
    await expect(post(c, "select 1", [], "x".repeat(501))).rejects.toThrow(RangeError);
  });

  it("chains per tenant and verifies in batches; another tenant sees none of it", async () => {
    for (let i = 0; i < 20; i++)
      await post(
        ctx("tnt_two"),
        "insert into books.journal_line values ($1, 'tnt_two', '2001', $2)",
        [`m${i}`, i],
      );
    const r = await capture.verify(ctx("tnt_two"));
    const all = await capture.query(ctx("tnt_two"), { limit: 50 });
    expect(r).toMatchObject({ ok: true, checked: 20, head: { seq: all.at(-1)!.seq } });
    // Twenty transactions one after another, spread over lanes; positions sum to the entries.
    expect(r.lanes.reduce((n, l) => n + l.seq, 0)).toBe(20);
    expect((await capture.query(ctx("tnt_books"))).every((x) => x.tenant_id === "tnt_books")).toBe(
      true,
    );
    expect(verifyCaptureChain(await capture.query(ctx("tnt_two"), { limit: 50 })).ok).toBe(true);
  });

  it("is append-only for everyone: the application cannot write, change or delete it, nor become its owner", async () => {
    const c = ctx("tnt_books");
    for (const sql of [
      "insert into audit.capture (tenant_id) values ('tnt_books')",
      "update audit.capture set reason = 'x'",
      "delete from audit.capture",
      "update audit.capture_head set seq = 0",
      "update audit.capture_lane set lane_seq = 0",
      "set local role capture_writer",
    ])
      await expect(
        kernel.mutate(c, async (tx) => {
          await tx.query(sql, []);
          await sink.record(tx, { action: "test.tamper.try", resourceType: "x", resourceId: "x" });
        }),
      ).rejects.toThrow();
    for (const sql of [
      "update audit.capture set reason = 'x'",
      "delete from audit.capture",
      "truncate audit.capture",
    ])
      await expect(db.admin.query(sql)).rejects.toThrow(/append-only/);
    await expect(
      post(c, "truncate books.journal_line", []).catch(async () => {
        throw new Error("refused");
      }),
    ).rejects.toThrow();
    await expect(db.admin.query("truncate books.journal_line")).rejects.toThrow(/TRUNCATE/);
  });

  it("cannot be disabled: the guard refuses dropping or disabling triggers, replacing the owner and dropping the table", async () => {
    for (const sql of [
      "drop trigger ipb_capture on books.journal_line",
      "alter table books.journal_line disable trigger ipb_capture",
      "alter table books.journal_line enable trigger ipb_capture",
      "alter table books.journal_line disable trigger all",
      "alter table audit.capture disable trigger capture_no_update",
      "drop trigger capture_no_update on audit.capture",
      "alter function audit.capture_row() owner to app_migrate",
      "drop function audit.capture_row() cascade",
      "drop table books.journal_line",
      "drop table audit.capture",
      "drop schema books cascade",
    ])
      await expect(db.admin.query(sql), sql).rejects.toThrow(/cannot be disabled/);
    // Ordinary schema changes still work, and the capture follows them.
    await db.admin.query("alter table books.journal_line add column memo text");
    await post(
      ctx("tnt_books"),
      "insert into books.journal_line values ('l2', 'tnt_books', '1002', 5, 'm')",
      [],
    );
    expect(JSON.parse((await capture.query(ctx("tnt_books"))).at(-1)!.after_values!).memo).toBe(
      "m",
    );
    expect(await svc.verifyCapture(ctx("tnt_books"))).toMatchObject({ ok: true, problems: [] });
  });

  it("registration needs tenant_id and forced RLS; a registered table is registered once", async () => {
    await db.admin.query("create table books.no_tenant (id text primary key)");
    await expect(
      db.admin.query("select audit.register_capture('books.no_tenant')"),
    ).rejects.toThrow(/tenant_id/);
    await db.admin.query("create table books.no_rls (id text primary key, tenant_id text)");
    await expect(db.admin.query("select audit.register_capture('books.no_rls')")).rejects.toThrow(
      /row-level security/,
    );
    await db.admin.query("select audit.register_capture('books.journal_line')");
    const n = await db.admin.query(
      "select count(*)::int as n from audit.capture_table where rel_name like 'books.%'",
    );
    expect(n.rows[0].n).toBe(1);
    await db.admin.query("drop table books.no_tenant, books.no_rls");
  });

  it("the gap detector reports a changed row, and a disabled guard", async () => {
    const c = ctx("tnt_tamper");
    for (let i = 0; i < 5; i++)
      await post(c, "insert into books.journal_line values ($1, 'tnt_tamper', '3001', 1)", [
        `t${i}`,
      ]);
    expect((await svc.verifyCapture(c)).ok).toBe(true);
    // Replica mode does not help: the refusal fires always.
    await db.admin.query("set session_replication_role = replica");
    await expect(
      db.admin.query("update audit.capture set reason = 'x' where tenant_id = 'tnt_tamper'"),
    ).rejects.toThrow(/append-only/);
    await db.admin.query("set session_replication_role = origin");
    // Only a superuser who first switches the guard off can touch a row; the chain still shows it.
    await db.admin.query("alter event trigger ipb_capture_guard_ddl disable");
    try {
      await db.admin.query("alter table audit.capture disable trigger capture_no_update");
      await db.admin.query(
        "update audit.capture set after_values = jsonb_set(after_values, '{amount}', '9') where tenant_id = 'tnt_tamper' and seq = (select seq from audit.capture where tenant_id = 'tnt_tamper' order by seq offset 2 limit 1)",
      );
      await db.admin.query("alter table audit.capture enable always trigger capture_no_update");
    } finally {
      await db.admin.query("alter event trigger ipb_capture_guard_ddl enable");
    }
    const third = (await capture.query(c))[2]!;
    expect((await svc.verifyCapture(c)).break).toEqual({
      seq: third.seq,
      lane: third.lane,
      laneSeq: Number(third.lane_seq),
      reason: "hash-mismatch",
    });
    const ledger = await db.admin.query(
      "select count(*)::int as n from audit.ledger where tenant_id = 'tnt_tamper' and action = 'audit.capture.break_detected'",
    );
    expect(ledger.rows[0].n).toBe(1);
    await db.admin.query("alter event trigger ipb_capture_guard_ddl disable");
    try {
      const r = await capture.verify(ctx("tnt_two"));
      expect(r.ok).toBe(false);
      expect(r.problems).toEqual(["event trigger ipb_capture_guard_ddl is missing or disabled"]);
    } finally {
      await db.admin.query("alter event trigger ipb_capture_guard_ddl enable");
    }
  });

  it("the daily anchor signs every capture lane head of the day (format 3), and an auditor verifies against it", async () => {
    const c = ctx("tnt_two");
    const day = new Date().toISOString().slice(0, 10);
    const file: AnchorFile = await svc.writeAnchor(c, day);
    const captured = await capture.query(c, { limit: 100 });
    expect(file).toMatchObject({
      format: "infrabyx-audit-anchor/3",
      capture_seq: captured.at(-1)!.seq,
    });
    expect(file.capture_lanes!.reduce((n, l) => n + l.seq, 0)).toBe(20);
    const pub = await kms.getPublicKey(LOCAL_KMS_KEYS.anchorSigning);
    const entries = await capture.query(c, { limit: 100 });
    expect(verifyCaptureAgainstAnchor(entries, file, pub)).toMatchObject({
      ok: true,
      signatureValid: true,
    });
    const forged = entries.map((e) => (e.seq === entries[3]!.seq ? { ...e, reason: "edited" } : e));
    expect(verifyCaptureAgainstAnchor(forged, file, pub).ok).toBe(false);
    // Dropping a lane's last entry is caught against the signed lane heads.
    const lastOfLane = entries.filter((e) => e.lane === file.capture_lanes![0]!.lane).at(-1)!;
    expect(
      verifyCaptureAgainstAnchor(
        entries.filter((e) => e.seq !== lastOfLane.seq),
        file,
        pub,
      ),
    ).toMatchObject({ ok: false, break: { reason: "head-mismatch" } });
    // A tenant with nothing captured signs no capture lanes.
    const empty = await svc.writeAnchor(ctx("tnt_empty"), day);
    expect(empty.format).toBe("infrabyx-audit-anchor/3");
    expect(empty.capture_lanes).toBeUndefined();
  });

  it("the ledger and the capture record the context's branch; the ledger chain covers it (audit/0004, R1-D-26)", async () => {
    const c = ctx("tnt_branch", { branchId: "br_north", branchIds: ["br_north"] });
    await post(c, "insert into books.journal_line values ('b1', 'tnt_branch', '4001', 7)", []);
    const led = await svc.query(c);
    expect(led.map((e) => e.branch_id)).toEqual(["br_north"]);
    expect(await svc.verify(c)).toMatchObject({ ok: true, checked: 1 });
    expect((await capture.query(c))[0]!.branch_id).toBe("br_north");
    // A ledger entry's branch cannot be changed without breaking the chain.
    await db.admin.query("alter table audit.ledger disable trigger ledger_no_update");
    try {
      await db.admin.query(
        "update audit.ledger set branch_id = 'br_south' where tenant_id = 'tnt_branch'",
      );
    } finally {
      await db.admin.query("alter table audit.ledger enable trigger ledger_no_update");
    }
    expect((await svc.verify(c)).break).toMatchObject({
      seq: led[0]!.seq,
      laneSeq: 1,
      reason: "hash-mismatch",
    });
  });

  it("rls-lint passes with the capture tables", async () => {
    expect(await lintRls(db.admin, { schemas: ["audit", "books"] })).toEqual([]);
  });

  it("reads one row's changes through the index, in the caller's own tenant alone (PR-FBX-116)", async () => {
    const c = ctx("tnt_rows");
    const other = ctx("tnt_rows_b");
    await post(c, "insert into books.journal_line values ('r1', 'tnt_rows', '1001', 1)", []);
    await post(other, "insert into books.journal_line values ('r2', 'tnt_rows_b', '1001', 1)", []);
    for (const n of [2, 3, 4])
      await post(c, "update books.journal_line set amount = $1 where id = 'r1'", [n]);
    const q = { table: "books.journal_line", rowKey: { id: "r1" } };
    const all = await capture.row(c, q);
    expect(all.map((r) => JSON.parse(r.after_values!).amount)).toEqual([4, 3, 2, 1]);
    // The same entries as the general reader's, so their hashes still verify.
    expect([...all].reverse()).toEqual(await capture.query(c, q));
    const page = await capture.row(c, { ...q, limit: 2 });
    const next = await capture.row(c, { ...q, beforeSeq: page[1]!.seq, limit: 2 });
    expect([...page, ...next]).toEqual(all);

    // Another tenant's row, another table, another key and a missing tenant answer nothing.
    expect(await capture.row(other, q)).toEqual([]);
    expect(await capture.row(c, { ...q, rowKey: { id: "r2" } })).toEqual([]);
    expect(await capture.row(c, { ...q, table: "books.other" })).toEqual([]);
    for (const limit of [0, 501, 1.5])
      await expect(capture.row(c, { ...q, limit })).rejects.toThrow(RangeError);
    const direct = db.admin;
    {
      await direct.query("begin");
      await direct.query("set local role app_ro");
      const none = await direct.query(
        `select 1 from audit.row_changes('books.journal_line', '{"id":"r1"}', null, 50)`,
      );
      expect(none.rows).toEqual([]);
      await direct.query("rollback");
      // Nobody but the application's two roles may call it.
      const may = await direct.query<{ rolname: string; ok: boolean }>(
        `select rolname, has_function_privilege(oid, 'audit.row_changes(text, jsonb, bigint, integer)', 'execute') as ok
           from pg_roles where rolname in ('app_rw', 'app_ro', 'app_migrate') order by 1`,
      );
      expect(may.rows).toEqual([
        { rolname: "app_migrate", ok: false },
        { rolname: "app_ro", ok: true },
        { rolname: "app_rw", ok: true },
      ]);
      // As the function's owner the index serves the whole key; under the tenant's policy it does not.
      const plan = async (role: string) => {
        await direct.query("begin");
        await direct.query("set local enable_seqscan = off");
        await direct.query(`set local role ${role}`);
        await direct.query("select set_config('app.tenant_id', 'tnt_rows', true)");
        const r = await direct.query<{ "QUERY PLAN": string }>(
          `explain select * from audit.capture where tenant_id = current_setting('app.tenant_id', true)
             and table_name = 'books.journal_line' and row_key = '{"id":"r1"}'::jsonb`,
        );
        await direct.query("rollback");
        return r.rows.map((x) => x["QUERY PLAN"]).join("\n");
      };
      expect(await plan("capture_writer")).toMatch(/Index Cond:.*row_key/);
      expect(await plan("app_rw")).not.toMatch(/Index Cond:.*row_key/);
    }
  });
});
