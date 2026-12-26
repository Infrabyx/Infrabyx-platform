// PR-LD-20 (R1-D-674; @IPB-02-AT-12 @IPB-02-AT-13): what a second reader tried on the erasure of a whole
// workspace. Rows and files that must stay, in the shapes that could take them along.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemoryStorage } from "@infrabyx/testing";
import type { AccountErasureIdp } from "../identity/account-erasure.js";
import { workspaceErasure, type WorkspaceErasureOptions } from "../storage/workspace-erasure.js";
import { erasureBench } from "./erasures.js";

const NONE = { none: "this product has nothing of the kind" };
type Bench = Awaited<ReturnType<typeof erasureBench>>;
let b: Bench;
const use = (o: Partial<WorkspaceErasureOptions> = {}) =>
  b.use({
    workspace: workspaceErasure({
      storage: NONE,
      search: NONE,
      accounts: NONE,
      own: NONE,
      ...o,
    }),
  });
const table = (name: string, more: string, after = "") =>
  b.db.admin.query(`
    create table shop.${name} (tenant_id text not null, ${more}) ${after};
    alter table shop.${name} enable row level security;
    alter table shop.${name} force row level security;
    create policy p on shop.${name} for all using (tenant_id = current_setting('app.tenant_id', true));
    grant select, insert, update, delete on shop.${name} to app_rw;`);
const ids = async (name: string) =>
  (await b.db.admin.query<{ id: string }>(`select id from shop.${name} order by 1`)).rows.map(
    (r) => r.id,
  );
const file = (name: string) => `tenant/${b.A}/docs/01JAAAAAAAAAAAAAAAAAAAA${name}`;

describe("what stays of a workspace, stays @IPB-02-AT-12 @IPB-02-AT-13", () => {
  beforeAll(async () => {
    b = await erasureBench();
    await b.db.admin.query("create schema shop; grant usage on schema shop to app_rw");
  }, 180_000);
  afterAll(() => b?.db.end());

  it("in partitions, with a cascade, in both regions, and an account that nobody used goes", async () => {
    // Three partitions: every first row of one has the same place (`ctid`) as that of the others.
    await table("event", "id text, day int, keep_until timestamptz", "partition by list (day)");
    for (const d of [1, 2, 3])
      await b.db.admin.query(
        `create table shop.event_${d} partition of shop.event for values in (${d})`,
      );
    await table("deal", "id text primary key");
    await table(
      "contract",
      "id text primary key, deal text references shop.deal (id) on delete cascade, keep_until timestamptz",
    );
    await b.db.admin.query(`
      select tenancy.erasure_covers('erase', array['shop.event', 'shop.contract'],
        'must be kept until its date', p_keep_if => 'keep_until > now()');
      select tenancy.erasure_covers('erase', array['shop.deal']);
      insert into shop.event values ('${b.A}', 'gone', 1, now()), ('${b.A}', 'kept', 2, now() + interval '5 years'),
        ('${b.B}', 'other', 3, now());
      insert into shop.deal values ('${b.A}', 'd1'), ('${b.A}', 'd2'), ('${b.B}', 'd3');
      insert into shop.contract values ('${b.A}', 'kept', 'd1', now() + interval '5 years'), ('${b.A}', 'gone', 'd2', now());
      insert into connectors.customer_unused_account (tenant_id, user_id) values ('${b.A}', 'never');
      insert into connectors.web_snapshot (id, tenant_id, requested_url, final_url, http_status, content_type,
          content_encoding, bytes, sha256, storage_key, bucket_class, fetched_at, state, scan_verdict, scanned_at,
          requested_by, retain_until)
        select 'wsn_01JAAAAAAAAAAAAAAAAAAAAAA' || n, '${b.A}', 'https://a.example', 'https://a.example', 200, 'text/html',
          'identity', 1, repeat('0', 64), '${file("AA")}' || n, 'GENERAL', now(), 'RELEASED', 'clean', now(), 'usr', k
          from (values ('1', now() + interval '1 year'), ('2', now() - interval '1 day')) v (n, k);`);

    const storage = new MemoryStorage(() => new Date(), { erasure: true } as never);
    for (const k of [file("AA1"), file("AA2"), file("AB1")])
      await storage.put(k, new Uint8Array([1]), {
        bucketClass: "DOCUMENTS",
        contentType: "text/plain",
      } as never);
    const odd = `tenant/${b.A}/not a key`;
    storage.objects.set(odd, storage.objects.get(file("AB1"))!);
    // As S3 with a replica: the keys come once for each region.
    const once = storage.erasableKeys.bind(storage);
    storage.erasableKeys = async (tenant, o = {}) => {
      const [region, cursor] = (o.cursor ?? "0:").split(/:(.*)/s) as [string, string];
      const p = await once(tenant, { ...o, cursor });
      const next = p.cursor
        ? `${region}:${p.cursor}`
        : region === "0" && p.keys.length
          ? "1:"
          : undefined;
      return { keys: p.keys, ...(next ? { cursor: next } : {}) };
    };
    const accounts = new Map([["never", true]]);
    const idp: AccountErasureIdp = {
      account: async (_t, u) =>
        accounts.has(u) ? { enabled: accounts.get(u)!, createdAt: new Date() } : undefined,
      disable: async (_t, u) => void accounts.set(u, false),
      remove: async (_t, u) => void accounts.delete(u),
      endSession: async () => undefined,
      untouched: async () => false,
    };
    use({
      storage: { port: storage, keeps: async () => [] },
      accounts: { idp, next: async () => [] },
    });

    await expect(b.requestWorkspace()).rejects.toThrow("shop.contract to shop.deal");
    await b.db.admin.query(`select tenancy.erasure_covers('erase', array['shop.deal'],
      'the deal of a contract that must be kept', p_keep_if => 'id = ''none''')`);
    // A rule that forgets the kept contract: the deal is not taken away under it.
    const x = await b.closedWorkspace();
    await b.started(x);
    await expect(
      (async () => {
        for (let i = 0; i < 3; i++) await b.run();
      })(),
    ).rejects.toThrow("not_a_storage_key");
    storage.objects.delete(odd);
    await b.db.admin.query(`
      alter table connectors.workspace_erasure_part disable trigger user;
      update connectors.workspace_erasure_part set paused_at = paused_at - interval '61 minutes';
      alter table connectors.workspace_erasure_part enable trigger user;`);
    for (let i = 0; i < 4; i++) await b.run();
    expect([await ids("event"), await ids("contract")]).toEqual([["kept", "other"], ["kept"]]);
    expect(await ids("deal")).toEqual(["d1", "d3"]);
    const s = await b.state(x);
    // It is told, not left out.
    expect(s.state).toBe("incomplete");
    expect(b.places(s.report)).toMatchObject({
      "shop.event": [1, 0],
      "shop.event:kept": [0, 1],
      "shop.contract": [1, 0],
      "shop.contract:kept": [0, 1],
      "shop.deal": [1, 1],
      "storage:files": [2, 0],
      "storage:kept": [0, 1],
      "identity:account": [1, 0],
      "connectors.web_snapshot": [1, 0],
      "connectors.web_snapshot:kept": [0, 1],
    });
    expect([...storage.objects.keys()]).toEqual([file("AA1")]);
    expect(accounts.size).toBe(0);
  }, 120_000);
});

describe("a table in partitions of partitions @IPB-02-AT-12", () => {
  beforeAll(async () => {
    b = await erasureBench();
    await b.db.admin.query("create schema shop; grant usage on schema shop to app_rw");
  }, 180_000);
  afterAll(() => b?.db.end());

  it("keeps the state of each guard, and a foreign key of one partition counts", async () => {
    await table("deal", "id text primary key");
    await table("line", "id text, day int, half int, deal text", "partition by list (day)");
    await b.db.admin.query(`
      create table shop.line_1 partition of shop.line for values in (1) partition by list (half);
      create table shop.line_1a partition of shop.line_1 for values in (1);
      create table shop.line_1b partition of shop.line_1 for values in (2);
      create table shop.line_2 partition of shop.line for values in (2);
      alter table shop.line_2 add foreign key (deal) references shop.deal (id) on delete cascade;
      alter table shop.line_1a add foreign key (deal) references shop.deal (id);
      create function shop.no() returns trigger language plpgsql as $$ begin raise exception 'append-only'; end $$;
      create trigger guard before delete on shop.line for each row execute function shop.no();
      alter table shop.line_1 disable trigger guard;
      alter table shop.line_1b enable replica trigger guard;
      alter table shop.line_2 enable always trigger guard;`);
    const guards = async () =>
      (
        await b.db.admin.query<{ g: string }>(
          `select tgrelid::regclass || ' ' || tgenabled::text as g from pg_trigger where tgname = 'guard' order by tgrelid::regclass::text collate "C"`,
        )
      ).rows.map((r) => r.g);
    const before = await guards();
    expect(before).toEqual([
      "shop.line O",
      "shop.line_1 D",
      "shop.line_1a D",
      "shop.line_1b R",
      "shop.line_2 A",
    ]);
    const name = "select tenancy.erasure_covers('erase', array['shop.deal', 'shop.line'])";
    await b.db.admin.query(name);
    expect(await guards()).toEqual(before);
    await b.db.admin.query(name);
    expect(await guards()).toEqual(before);

    use();
    await b.db.admin.query(`
      insert into shop.deal values ('${b.A}', 'd1'), ('${b.A}', 'd3'), ('${b.B}', 'd2');
      insert into shop.line values ('${b.A}', 'gone', 2, 1, 'd1'),
        ('${b.A}', 'gone too', 1, 1, 'd3'), ('${b.B}', 'other', 2, 1, 'd2')`);
    const x = await b.closedWorkspace();
    await b.started(x);
    for (let i = 0; i < 3; i++) await b.run();
    expect([await ids("deal"), await ids("line")]).toEqual([["d2"], ["other"]]);
    expect(b.places((await b.state(x)).report)).toMatchObject({
      "shop.deal": [2, 0],
      "shop.line": [2, 0],
    });
    // Another workspace's row under a row that goes: the guard is in the partition with the key.
    const has = await b.db.admin.query(
      "select 1 from pg_trigger where tgname = 'workspace_erasure_other' and tgrelid = 'shop.line_2'::regclass",
    );
    expect(has.rowCount).toBe(1);
  }, 120_000);
});

describe("files that stay are counted @IPB-02-AT-12", () => {
  beforeAll(async () => {
    b = await erasureBench();
  }, 180_000);
  afterAll(() => b?.db.end());

  it("a kept file counts once wherever it lies, and one that came late is told", async () => {
    const [both, copy, late] = ["CA1", "CA2", "CA3"].map(file) as [string, string, string];
    // Two buckets of the first region, then the replica.
    const lists = [[both], [both], [copy]];
    const port = new MemoryStorage(() => new Date(), { erasure: true } as never);
    port.erasableKeys = async (_t, o = {}) => {
      const i = Number(o.cursor ?? 0);
      return { keys: lists[i]!, ...(i + 1 < lists.length ? { cursor: String(i + 1) } : {}) };
    };
    const cache = (count: number) => [{ place: "shop.cache", does: "erase" as const, count }];
    use({
      storage: { port, keeps: async (_tx, keys) => keys.filter((k) => k !== late) },
      own: {
        plan: async () => cache(1),
        close: async () => undefined,
        reopen: async () => undefined,
        // After the files: somebody puts another one there.
        eraseBatch: async () => {
          if (!lists[2]!.includes(late)) lists[2]!.push(late);
          return { erased: 1, finished: true };
        },
        remaining: async () => cache(0),
      },
    });
    const x = await b.closedWorkspace();
    await b.started(x);
    for (let i = 0; i < 4; i++) await b.run();
    const s = await b.state(x);
    expect([
      s.state,
      b.places(s.report)["storage:files"],
      b.places(s.report)["storage:kept"],
    ]).toEqual(["incomplete", [0, 1], [0, 2]]);
  }, 120_000);
});
