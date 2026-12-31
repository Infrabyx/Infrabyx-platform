// The clean-ups of messages and of sent envelopes (PR-UDF-179; R1-D-806), on PostgreSQL with every
// migration applied.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { PROVISIONING_REQUESTED_TYPE } from "@infrabyx/contracts/events";
import type { LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { CLEANUP_SETTING, OutboxCleanup, type CleanupOptions } from "@infrabyx/tenancy";
import { lintRls } from "@infrabyx/tenancy/rls-lint";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { MessageCleanup, type MessageCleanupOptions } from "../cleanup.js";

let db: TestDatabase;
let decisions: unknown;
let hold: LegalHoldCheck;
let asked: Array<{ resource: string; ids: string[]; refs: string[] }>;
const A = "tnt_a";
const B = "tnt_b";
const DECISION = "R1-D-900";
const sql = async <T extends object = { n: number }>(q: string, p: unknown[] = []) =>
  (await db.admin.query<T>(q, p)).rows;
const count = async (table: string, where = "true") =>
  (await sql(`select count(*)::int as n from ${table} where ${where}`))[0]!.n;

const options = (over: Partial<CleanupOptions> = {}): CleanupOptions => ({
  kernel: db.kernel,
  audit: db.audit,
  settings: {
    get: async (_c: unknown, key: string) => (key === CLEANUP_SETTING ? decisions : undefined),
  } as unknown as CleanupOptions["settings"],
  product: "docs",
  keepDays: 400,
  decision: DECISION,
  legalHoldCheck: async (q, tx) => {
    asked.push({
      resource: q.resourceType,
      ids: q.records.map((r) => r.id),
      refs: q.records.flatMap((r) => [...r.subjectRefs]),
    });
    return hold(q, tx);
  },
  ...over,
});
const outbox = (over: Partial<CleanupOptions> = {}) => new OutboxCleanup(options(over));
const messages = (over: Partial<MessageCleanupOptions> = {}) => new MessageCleanup(options(over));
/** The report's clock runs on for so many hours. */
const pass = (hours: number) =>
  db.admin.query(
    `begin; set local session_replication_role = replica;
     update tenancy.cleanup_report set reported_at = reported_at - make_interval(hours => ${hours}); commit`,
  );
const days = (n: number) => `now() - interval '${n} days'`;

let k = 0;
/** One envelope; `sent` is how many days ago it went, null: it has not. */
async function envelope(schema: string, tenant: string, sent: number | null, subject = "cus_1") {
  const id = `evt_${++k}`;
  await db.admin.query(
    `insert into ${schema}.outbox (id, tenant_id, type, envelope, created_at, dispatched_at)
     values ($1, $2, 'x.y.v1', $3, ${days(900)}, ${sent === null ? "null" : days(sent)})`,
    [id, tenant, { id, subject, data: { phone: "secret" } }],
  );
  return id;
}
/** One message with a delivery, an in-app message, a reply token and a reply. */
async function message(
  tenant: string,
  o: {
    age?: number;
    state?: string;
    updated?: number;
    replied?: number;
    open?: boolean;
    file?: string;
  } = {},
) {
  const age = o.age ?? 500;
  const [n, d] = [newId("ntf"), newId("dlv")];
  const token = (++k).toString(16).padStart(64, "0");
  await db.admin.query(
    `insert into notify.notification (id, tenant_id, class_id, idempotency_key, deep_link, created_by, created_at, reply_thread_ref)
     values ($1, $2, 'loan.due', $1, '/x', 'svc', ${days(age)}, 'thr_1')`,
    [n, tenant],
  );
  await db.admin.query(
    `insert into notify.delivery (id, tenant_id, notification_id, recipient_ref, channel, state, created_at, updated_at)
     values ($1, $2, $3, 'user:usr_1', 'email', $4, ${days(age)}, ${days(o.updated ?? age)})`,
    [d, tenant, n, o.state ?? "delivered"],
  );
  await db.admin.query(
    `insert into notify.inapp_message (id, tenant_id, user_ref, notification_id, class_id, title, deep_link, created_at)
     values ($1, $2, 'usr_1', $3, 'loan.due', 'T', '/x', ${days(age)})`,
    [newId("inm"), tenant, n],
  );
  await db.admin.query(
    `insert into notify.reply_token (token_hash, tenant_id, thread_ref, recipient_ref, address_hash, delivery_id, expires_at, created_at)
     values ($1, $2, 'thr_1', 'user:usr_1', $1, $3, ${o.open ? "now() + interval '1 day'" : days(age - 30)}, ${days(age)})`,
    [token, tenant, d],
  );
  await db.admin.query(
    `insert into notify.reply (id, tenant_id, token_hash, thread_ref, recipient_ref, sender_hash, adapter, vendor_message_id, text, attachments, received_at)
     values ($1, $2, $3, 'thr_1', 'user:usr_1', $3, 'fake', $3, 'my words', $4, ${days(o.replied ?? age - 1)})`,
    [newId("rpl"), tenant, token, JSON.stringify(o.file ? [{ storageKey: o.file }] : [])],
  );
  return n;
}
const NOTIFY = ["reply", "reply_token", "inapp_message", "delivery", "notification"];

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'OH', 'A'), ('tnt_b', 'OH', 'B') on conflict do nothing",
  );
}, 120_000);
afterAll(async () => db?.end());
beforeEach(async () => {
  asked = [];
  hold = async () => [];
  decisions = [`docs:outbox:400:${DECISION}`, `docs:messages:400:${DECISION}`];
  await db.admin.query("begin; set local session_replication_role = replica");
  for (const t of NOTIFY) await db.admin.query(`delete from notify.${t}`);
  for (const s of ["notify", "consent", "tenancy"]) await db.admin.query(`delete from ${s}.outbox`);
  await db.admin.query("delete from tenancy.cleanup_report; commit");
});

describe("what every clean-up shares", () => {
  it("is off until the setting names the same product, days and decision", async () => {
    await envelope("notify", A, 900);
    const off = { on: false, deleted: 0, held: 0, reported: [], waiting: [] };
    for (const list of [
      [],
      undefined,
      "docs:outbox:400:R1-D-900",
      [`docs:messages:400:${DECISION}`],
      [`docs:outbox:365:${DECISION}`],
      [`other:outbox:400:${DECISION}`],
      ["docs:outbox:400:R1-D-901"],
    ]) {
      decisions = list;
      expect(await outbox().sweep()).toEqual(off);
    }
    expect(await count("tenancy.cleanup_report")).toBe(0);
  });

  it("refuses less than a year, no decision and nobody who says what stays", () => {
    expect(() => outbox({ keepDays: 364 })).toThrow(RangeError);
    expect(() => outbox({ keepDays: 400.5 })).toThrow(RangeError);
    expect(() => outbox({ decision: " " })).toThrow(TypeError);
    expect(() => outbox({ product: "a:b" })).toThrow(TypeError);
    expect(() => outbox({ legalHoldCheck: undefined as never })).toThrow(TypeError);
    expect(() => outbox({ batch: 0 })).toThrow(RangeError);
  });

  it("counts first, waits 72 hours, and begins anew for other days", async () => {
    await envelope("notify", A, 900);
    expect((await outbox().sweep()).reported).toEqual([{ tenantId: A, due: 1 }]);
    expect(await outbox().sweep()).toMatchObject({ deleted: 0, waiting: [A] });
    await pass(71);
    expect(await outbox().sweep()).toMatchObject({ deleted: 0, waiting: [A] });
    decisions = [`docs:outbox:365:${DECISION}`];
    expect((await outbox({ keepDays: 365 }).sweep()).reported).toEqual([{ tenantId: A, due: 1 }]);
    await pass(71);
    expect((await outbox({ keepDays: 365 }).sweep()).waiting).toEqual([A]);
    await pass(1);
    expect(await outbox({ keepDays: 365 }).sweep()).toMatchObject({ on: true, deleted: 1 });
    expect(await count("notify.outbox")).toBe(0);
  });

  it("PostgreSQL refuses to delete earlier, whatever the code says", async () => {
    const id = await envelope("notify", A, 900);
    const n = await message(A);
    const ctx: KernelContext = withTenant(A, ["ORG_ADMIN"], { principal: { id: "usr_x" } });
    const remove = (table: string, which: string) =>
      db.kernel.mutate(
        ctx,
        async (tx) => {
          const r = await tx.query(`delete from ${table} where id = $1`, [which]);
          await db.audit.record(tx, { action: "a.b", resourceType: "x", resourceId: "x" });
          return r.rowCount;
        },
        { action: "a.b" },
      );
    expect(await remove("notify.outbox", id)).toBe(0);
    expect(await remove("notify.notification", n)).toBe(0);
    await outbox().sweep();
    expect(await remove("notify.outbox", id)).toBe(0);
    // The moment of the report is the database's own.
    await expect(
      db.kernel.mutate(
        ctx,
        async (tx) => {
          await tx.query(
            "update tenancy.cleanup_report set reported_at = now() - interval '9 days'",
          );
        },
        { action: "a.b" },
      ),
    ).rejects.toThrow(/permission denied/);
    await expect(
      db.kernel.mutate(
        ctx,
        async (tx) => {
          await tx.query("update tenancy.cleanup_report set keep_days = 30");
        },
        { action: "a.b" },
      ),
    ).rejects.toThrow(/keep_days/);
    await pass(72);
    expect(await remove("notify.outbox", id)).toBe(1);
    expect(await lintRls(db.admin)).toEqual([]);
  });

  it("a tenant that fails does not stop the others, and nothing goes when the product cannot say", async () => {
    await envelope("notify", A, 900);
    await envelope("notify", B, 900);
    await outbox().sweep();
    await pass(72);
    hold = async (q) => {
      if (q.tenantId === A) throw new Error("no answer");
      return [];
    };
    await expect(outbox().sweep()).rejects.toMatchObject({
      name: "CleanupFailed",
      cause: { message: "no answer" },
      result: { on: true, deleted: 1 },
    });
    expect(await count("notify.outbox", "tenant_id = 'tnt_a'")).toBe(1);
    expect(await count("notify.outbox", "tenant_id = 'tnt_b'")).toBe(0);
  });

  it("an outbox that fails does not stop the ones after it", async () => {
    await envelope("consent", A, 900);
    await envelope("notify", A, 900);
    await outbox().sweep();
    await pass(72);
    hold = async (q, tx) => {
      const r = await tx.query("select 1 from consent.outbox where id = any($1)", [
        q.records.map((x) => x.id),
      ]);
      if (r.rows.length) throw new Error("no answer");
      return [];
    };
    await expect(outbox().sweep()).rejects.toMatchObject({ result: { deleted: 1 } });
    expect([await count("consent.outbox"), await count("notify.outbox")]).toEqual([1, 0]);
  });

  it("begins no 72 hours after it was switched off, nor where nothing is due", async () => {
    await envelope("notify", A, 900);
    await envelope("notify", B, 900);
    let reads = 0;
    const settings = {
      get: async () => (++reads <= 2 ? decisions : []),
    } as unknown as CleanupOptions["settings"];
    expect((await outbox({ settings }).sweep()).reported).toEqual([{ tenantId: A, due: 1 }]);
    expect(await count("tenancy.cleanup_report")).toBe(1);
    await message(B, { age: 10 });
    expect((await messages().sweep()).reported).toEqual([]);
    expect(await count("tenancy.cleanup_report")).toBe(1);
  });

  it("no change of a record makes it older", async () => {
    const sent = await envelope("notify", A, 5);
    const parked = await envelope("notify", A, null);
    await envelope("notify", A, 900);
    await message(A);
    const n = await message(A, { age: 5 });
    const queued = await message(A, { age: 5, state: "queued" });
    await outbox().sweep();
    await messages().sweep();
    await pass(72);
    const run = (q: string, p: unknown[]) =>
      db.kernel.mutate(
        withTenant(A, ["ORG_ADMIN"], { principal: { id: "usr_x" } }),
        async (tx) => {
          const r = await tx.query(q, p);
          await db.audit.record(tx, { action: "a.b", resourceType: "x", resourceId: "x" });
          return r.rowCount;
        },
        { action: "a.b" },
      );
    const both = [sent, parked];
    expect(
      await run("update notify.outbox set dispatched_at = '2020-01-01' where id = any($1)", [both]),
    ).toBe(2);
    expect(await run("delete from notify.outbox where id = any($1)", [both])).toBe(0);
    const which = "where notification_id = any($1)";
    await run(`update notify.inapp_message set created_at = '2020-01-01' ${which}`, [[n, queued]]);
    expect(await run(`delete from notify.inapp_message ${which}`, [[n, queued]])).toBe(0);
    await run(`update notify.delivery set state = 'sent', updated_at = '2020-01-01' ${which}`, [
      [n, queued],
    ]);
    expect(await run(`delete from notify.delivery ${which}`, [[n, queued]])).toBe(0);
  });

  it("stops between two batches when it is switched off", async () => {
    for (let i = 0; i < 4; i++) await envelope("notify", A, 900);
    await outbox().sweep();
    await pass(72);
    hold = async () => {
      decisions = [];
      return [];
    };
    expect((await outbox({ batch: 1 }).sweep()).deleted).toBe(1);
    expect(await count("notify.outbox")).toBe(3);
  });
});

describe("sent envelopes", () => {
  it("go in every package's outbox; what was not sent, is young or is held stays", async () => {
    const old = [await envelope("notify", A, 431), await envelope("consent", A, 431)];
    const stay = [
      await envelope("notify", A, 429), // 400 days and 30 more
      await envelope("notify", A, null),
      await envelope("tenancy", A, 800, "cus_held"),
    ];
    const other = await envelope("notify", B, 429);
    expect((await outbox().sweep()).reported).toEqual([{ tenantId: A, due: 3 }]);
    await pass(72);
    hold = async (q) =>
      q.records.some((r) => r.subjectRefs.includes("cus_held")) ? [stay[2]!] : [];
    expect(await outbox({ batch: 1 }).sweep()).toMatchObject({ deleted: 2, held: 1 });
    const left = await sql<{ id: string }>(
      "select id from notify.outbox union all select id from consent.outbox union all select id from tenancy.outbox order by 1",
    );
    expect(left.map((r) => r.id).sort()).toEqual([...stay, other].sort());
    expect(left.some((r) => old.includes(r.id))).toBe(false);
    const lines = await sql<{ action: string; resource_id: string }>(
      "select action, resource_id from audit.ledger where action like 'tenancy.outbox.cleanup%' and tenant_id = 'tnt_a' order by seq desc limit 3",
    );
    expect(lines.map((l) => l.action)).toEqual([
      "tenancy.outbox.cleanup",
      "tenancy.outbox.cleanup",
      "tenancy.outbox.cleanup_report",
    ]);
  });

  it("every registered outbox is covered, and one with a way of its own is left alone", async () => {
    const [all, covered] = await Promise.all(
      ["outbox_relay_discover", "outbox_cleanup"].map((p) =>
        sql<{ t: string }>(
          "select polrelid::regclass::text as t from pg_policy where polname = $1 order by 1",
          [p],
        ),
      ),
    );
    expect(all!.length).toBeGreaterThan(10);
    expect(covered).toEqual(all);
    const table = (s: string) => `create schema ${s};
      create table ${s}.outbox (id text primary key, tenant_id text not null, type text not null,
        envelope jsonb not null, created_at timestamptz not null default now(), dispatched_at timestamptz, attempts integer not null default 0);
      alter table ${s}.outbox enable row level security; alter table ${s}.outbox force row level security;`;
    await db.admin.query(
      `${table("own_way")} grant delete on own_way.outbox to app_rw; select tenancy.register_outbox('own_way');
       ${table("later")} select tenancy.register_outbox('later'); select tenancy.register_outbox('later');`,
    );
    expect(
      await sql<{ t: string }>(
        "select polrelid::regclass::text as t from pg_policy where polname = 'outbox_cleanup' and polrelid::regclass::text in ('own_way.outbox', 'later.outbox')",
      ),
    ).toEqual([{ t: "later.outbox" }]);
    // A right to delete that comes after the registration: the product says so.
    await db.admin.query("select tenancy.outbox_own_cleanup('later')");
    expect(
      await sql(
        "select 1 from pg_policy where polname = 'outbox_cleanup' and polrelid = 'later.outbox'::regclass",
      ),
    ).toEqual([]);
    await db.admin.query("drop schema own_way cascade; drop schema later cascade");
  });

  it("one with a rule for each verb is emptied too; a request to the Hub stays", async () => {
    await db.admin.query(`create schema verbs;
      create table verbs.outbox (id text primary key, tenant_id text not null, type text not null,
        envelope jsonb not null, created_at timestamptz not null default now(), dispatched_at timestamptz, attempts integer not null default 0);
      alter table verbs.outbox enable row level security; alter table verbs.outbox force row level security;
      create policy r on verbs.outbox for select using (tenant_id = current_setting('app.tenant_id', true));
      grant usage on schema verbs to app_rw; grant select on verbs.outbox to app_rw;
      select tenancy.register_outbox('verbs');`);
    await envelope("verbs", A, 900);
    const request = await envelope("notify", A, 900);
    await db.admin.query("update notify.outbox set type = $1 where id = $2", [
      PROVISIONING_REQUESTED_TYPE,
      request,
    ]);
    expect((await outbox().sweep()).reported).toEqual([{ tenantId: A, due: 1 }]);
    await pass(72);
    expect(await outbox().sweep()).toMatchObject({ deleted: 1 });
    expect([await count("verbs.outbox"), await count("notify.outbox")]).toEqual([0, 1]);
    await db.admin.query("drop schema verbs cascade");
  });
});

describe("messages", () => {
  it("go as a whole, and only what is over in every part", async () => {
    await message(A);
    const stay = [
      await message(A, { age: 429 }),
      await message(A, { state: "queued" }),
      await message(A, { state: "held" }),
      await message(A, { updated: 10 }),
      await message(A, { replied: 10 }),
      await message(A, { open: true }),
    ];
    const other = await message(B, { age: 10 });
    expect((await messages().sweep()).reported).toEqual([{ tenantId: A, due: 1 }]);
    await pass(72);
    expect(await messages().sweep()).toMatchObject({ deleted: 1, held: 0 });
    const left = await sql<{ id: string }>("select id from notify.notification");
    expect(left.map((r) => r.id).sort()).toEqual([...stay, other].sort());
    for (const t of NOTIFY) expect(await count(`notify.${t}`)).toBe(7);
  });

  it("a message without a delivery is found too", async () => {
    await db.admin.query(
      `insert into notify.notification (id, tenant_id, class_id, idempotency_key, deep_link, created_by, created_at)
       values ($1, $2, 'loan.due', $1, '/x', 'svc', ${days(900)})`,
      [newId("ntf"), B],
    );
    expect((await messages().sweep()).reported).toEqual([{ tenantId: B, due: 1 }]);
    await pass(72);
    expect(await messages().sweep()).toMatchObject({ deleted: 1 });
  });

  it("files that came with a reply go through the product, or the message stays", async () => {
    const key = "tenant/tnt_a/notify/01.bin";
    const n = await message(A, { file: key });
    await message(A);
    expect((await messages().sweep()).reported).toEqual([{ tenantId: A, due: 1 }]);
    await pass(72);
    expect(await messages().sweep()).toMatchObject({ deleted: 1 });
    expect(await sql("select id from notify.notification")).toEqual([{ id: n }]);
    const broken = async () => {
      throw new Error("storage is away");
    };
    await expect(messages({ removeFiles: broken }).sweep()).rejects.toMatchObject({
      cause: { message: "storage is away" },
    });
    expect(await count("notify.notification")).toBe(1);
    const removed: string[] = [];
    const removeFiles = async (keys: readonly string[]) => void removed.push(...keys);
    expect(await messages({ removeFiles }).sweep()).toMatchObject({ deleted: 1 });
    expect(removed).toEqual([key]);
    expect(await count("notify.notification")).toBe(0);
  });

  it("the product names what stays, by the person, the thread or what it reads itself", async () => {
    const held = await message(A);
    await message(A);
    await messages().sweep();
    await pass(72);
    hold = async (q, tx) => {
      const r = await tx.query<{ id: string }>(
        "select id from notify.notification where id = any($1) and id = $2",
        [q.records.map((x) => x.id), held],
      );
      return r.rows.map((x) => x.id);
    };
    expect(await messages().sweep()).toMatchObject({ deleted: 1, held: 1 });
    expect(asked[0]).toMatchObject({ resource: "notify.notification" });
    expect(new Set(asked[0]!.refs)).toEqual(new Set(["user:usr_1", "usr_1", "thr_1"]));
    expect(await sql("select id from notify.notification")).toEqual([{ id: held }]);
    hold = async () => [];
    expect(await messages().sweep()).toMatchObject({ deleted: 1, held: 0 });
  });
});
