// @IPB-02-AT-24 the restore drill on PostgreSQL (common part C2; R1-D-728): a whole copy passes, and each
// thing that a restore can lose is found: a row, a value, a rule of row-level security, a right, a trigger,
// a file, and an entry of the ledger.
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { lanePosition, lanesRoot, type LaneHead, type LedgerEntry } from "@infrabyx/audit";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { canonicalDigest, newId, randomBytes, toHex, ulid } from "@infrabyx/crypto";
import { MemoryStorage } from "@infrabyx/fakes";
import pg from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withTenant } from "../context.js";
import { PG_TEST_IMAGE, startPostgres, type TestDatabase } from "../postgres.js";
import { main } from "./cli.js";
import {
  checkLedger,
  checkRestored,
  compareFingerprints,
  fingerprintDatabase,
  restoreDrill,
  toolErrors,
  type DatabaseFingerprint,
  type DrillReport,
} from "./index.js";

let db: TestDatabase;
let root: pg.Client;
let workDir: string;
let expected: DatabaseFingerprint;
let copyUrl: string;
let first: DrillReport;
const copies: string[] = [];
const files = new MemoryStorage();
const prefix = "tenant/tnt_a/";
// Two ids made in the same millisecond may come in either order, and the drill lists by name.
const keys = Array.from({ length: 5 }, () => `${prefix}letters/${ulid()}.pdf`).sort();

/** The tools of the server's own version, from its image. */
const tool = (name: string) => [
  ...[
    "docker",
    "run",
    "--rm",
    "-i",
    "--network",
    "host",
    "--user",
    String(process.getuid?.() ?? 0),
  ],
  ...["-v", `${workDir}:${workDir}`, "--entrypoint", name, PG_TEST_IMAGE],
];
const empty = async () => {
  const name = `drill_${toHex(randomBytes(6))}`;
  await root.query(`create database ${name}`);
  copies.push(name);
  const u = new URL(db.url);
  u.pathname = `/${name}`;
  return u.toString();
};
const drill = (targetUrl: string, over = {}) =>
  restoreDrill({
    sourceUrl: db.url,
    targetUrl,
    tools: { dump: tool("pg_dump"), restore: tool("pg_restore"), workDir },
    ...over,
  });
/** Change the copy, look, and put it back. */
const damaged = async (sql: string, back: string) => {
  const c = new pg.Client({ connectionString: copyUrl });
  await c.connect();
  try {
    await c.query(sql);
    const r = await checkRestored({ targetUrl: copyUrl, expected });
    await c.query(back);
    return r;
  } finally {
    await c.end();
  }
};

beforeAll(async () => {
  workDir = await mkdtemp(join(tmpdir(), "drill-test-"));
  db = await startPostgres({ template: false });
  root = db.admin;
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B')",
  );
  for (const t of ["tnt_a", "tnt_b"]) {
    const ctx: KernelContext = withTenant(t, ["ORG_ADMIN"]);
    for (let i = 0; i < 4; i++)
      await db.kernel.mutate(
        ctx,
        async (tx: Tx) => {
          await db.audit.record(tx, {
            action: "test.entry",
            resourceType: "test",
            resourceId: newId("tst"),
          });
        },
        { action: "test.entry" },
      );
  }
  for (const [i, k] of keys.entries())
    await files.put(k, new TextEncoder().encode(`letter ${i}`), { bucketClass: "CONFIDENTIAL" });
  copyUrl = await empty();
  const target = new MemoryStorage();
  first = await drill(copyUrl, {
    files: { source: files, target, prefixes: [prefix], copy: true },
    allowedSeconds: 600,
    smoke: async ({ targetUrl }: { targetUrl: string }) => {
      const c = new pg.Client({ connectionString: targetUrl });
      await c.connect();
      const r = await c.query("select 1 from tenancy.tenant");
      await c.end();
      if (r.rowCount !== 2) throw new Error("not all tenants");
    },
  });
  expected = await fingerprintDatabase(db.admin);
}, 240_000);
afterAll(async () => {
  for (const c of copies) await root?.query(`drop database if exists ${c} with (force)`);
  await db?.end();
  await rm(workDir, { recursive: true, force: true });
});

describe("a copy that is whole", () => {
  it("passes: every table, the ledger, the files and the product's own test", async () => {
    expect(first.database.differences).toEqual([]);
    expect(first.problems).toEqual([]);
    expect(first).toMatchObject({
      ok: true,
      database: { compared: true, differences: [] },
      ledger: { tenants: 2, entries: 8, broken: [] },
      files: { listed: 5, compared: 5, copied: 5, differences: [] },
      smoke: "passed",
      allowedSeconds: 600,
    });
    expect(first.database.tables).toBeGreaterThan(50);
    expect(first.seconds.copy).toBeGreaterThan(0);
    expect(first.seconds.total).toBeGreaterThanOrEqual(first.seconds.copy!);
    // Counts and hashes, and no value of a row; the password file is gone.
    expect(expected.objects.length).toBeGreaterThan(500);
    expect(JSON.stringify([first, expected])).not.toContain("test.entry");
    expect(await readdir(workDir)).toEqual([]);
  });

  it("does not write over a database that holds something, and names what stops it", async () => {
    await expect(drill(copyUrl)).rejects.toThrow(/not empty/);
    const bad = new URL(await empty());
    bad.searchParams.set("host", "other.example.test");
    await expect(drill(bad.toString())).rejects.toThrow(/not taken: host/);
    await expect(drill("https://db.example.test/x")).rejects.toThrow(RangeError);
  });

  it("a tool that fails ends the drill, without the password and without a row", async () => {
    const e = await drill(await empty(), {
      tools: {
        dump: tool("pg_dump"),
        restore: [
          "sh",
          "-c",
          "cat >/dev/null; echo 'pg_restore: error: no'; echo 'pg_restore: error: a reason' >&2; echo 'DETAIL: a row' >&2; exit 1",
        ],
        workDir,
      },
    }).catch((x: Error) => x);
    expect(String(e)).toMatch(/ended with 1: pg_restore: error: a reason$/);
    expect(await readdir(workDir)).toEqual([]);
  });
});

describe("what a restore can lose", () => {
  const cases: [string, string, string, string][] = [
    [
      "a row",
      "delete from tenancy.tenant where id = 'tnt_b'",
      "insert into tenancy.tenant select * from kept",
      "rows tenancy.tenant",
    ],
    [
      "a value",
      "update tenancy.tenant set name = 'C' where id = 'tnt_b'",
      "update tenancy.tenant set name = 'B' where id = 'tnt_b'",
      "content tenancy.tenant",
    ],
    [
      "row-level security",
      "alter table tenancy.membership no force row level security",
      "alter table tenancy.membership force row level security",
      "object table tenancy.membership",
    ],
    [
      "a right",
      "grant select on tenancy.tenant to public",
      "revoke select on tenancy.tenant from public",
      "object table tenancy.tenant",
    ],
    [
      "a trigger",
      "alter table audit.ledger disable trigger user",
      "alter table audit.ledger enable trigger user",
      "object trigger audit.ledger",
    ],
    [
      "a table",
      "alter table config.saved_view rename to saved_view_2",
      "alter table config.saved_view_2 rename to saved_view",
      "table_missing config.saved_view",
    ],
  ];
  it.each(cases)("finds %s", async (_name, sql, back, what) => {
    const keep =
      "drop table if exists kept; create temp table kept as select * from tenancy.tenant where id = 'tnt_b';";
    const r = await damaged(`${keep} set session_replication_role = replica; ${sql}`, back);
    expect(r.ok).toBe(false);
    const found = r.database.differences.map((d) => `${d.kind} ${d.what}`);
    expect(found.some((f) => f.startsWith(what))).toBe(true);
  });

  it("finds a ledger whose newest entry is gone, or one that was changed", async () => {
    const replica = "set session_replication_role = replica;";
    const gone = await damaged(
      `create temp table e as select * from audit.ledger where tenant_id = 'tnt_a' order by seq desc limit 1;
       ${replica} delete from audit.ledger where id = (select id from e)`,
      "insert into audit.ledger select * from e",
    );
    expect(gone.ledger?.broken).toEqual([{ tenantId: "tnt_a", reason: "head-mismatch" }]);
    const changed = await damaged(
      `create temp table e as select * from audit.ledger where tenant_id = 'tnt_b' order by seq limit 1;
       ${replica} update audit.ledger set action = 'test.other' where id = (select id from e)`,
      "update audit.ledger set action = 'test.entry' where id = (select id from e)",
    );
    expect(changed.ledger?.broken).toEqual([{ tenantId: "tnt_b", reason: "hash-mismatch" }]);
    // The copy is whole again after all of it.
    const c = new pg.Client({ connectionString: copyUrl });
    await c.connect();
    expect(compareFingerprints(expected, await fingerprintDatabase(c))).toEqual([]);
    await c.end();
  });

  it("finds a file that is missing and one with other bytes; a sample takes the same ones each time", async () => {
    const target = new MemoryStorage();
    for (const k of keys.slice(1))
      await target.put(k, (await files.get(k)).body, { bucketClass: "CONFIDENTIAL" });
    await target.put(keys[1]!, new TextEncoder().encode("another"), {
      bucketClass: "CONFIDENTIAL",
    });
    const o = { targetUrl: copyUrl, files: { source: files, target, prefixes: [prefix] } };
    const r = await checkRestored(o);
    expect(r.files?.differences).toEqual([
      { key: keys[0], problem: "missing" },
      { key: keys[1], problem: "content" },
    ]);
    const some = () => checkRestored({ ...o, files: { ...o.files, oneIn: 2 } });
    const [a, b] = [await some(), await some()];
    expect(a.files).toEqual(b.files);
    expect(a.files!.listed).toBe(5);
    await expect(checkRestored({ ...o, files: { ...o.files, target: files } })).rejects.toThrow(
      /the same one/,
    );
    await expect(checkRestored({ ...o, files: { ...o.files, copy: true } })).rejects.toThrow(
      /overwrites nothing/,
    );
  });

  it("says that it took too long, how much work is lost, and that the product's test failed", async () => {
    const newest = Date.parse(first.ledger!.newestEntryAt!);
    const r = await checkRestored({
      targetUrl: copyUrl,
      begunAt: new Date(Date.now() - 7_200_000),
      allowedSeconds: 3600,
      failedAt: new Date(newest + 300_000),
      smoke: () => Promise.reject(new Error("a name on the page")),
    });
    expect(r).toMatchObject({ ok: false, lostSeconds: 300, smoke: "failed" });
    expect(r.database.compared).toBe(false);
    expect(r.problems).toHaveLength(2);
    expect(JSON.stringify(r)).not.toContain("a name on the page");
  });

  it("the program writes what a database holds, and compares a restored one with it", async () => {
    const dir = await mkdtemp(join(tmpdir(), "drill-cli-"));
    try {
      const at = (name: string) => join(dir, name);
      const plan = async (name: string, body: string) => {
        await writeFile(
          at(name),
          `import { readFileSync } from "node:fs"; export default ${body};`,
        );
        return at(name);
      };
      const [source, copy, held] = [db.url, copyUrl, at("held.json")].map((x) => JSON.stringify(x));
      const before = await plan("a.mjs", `{ fingerprint: { url: ${source}, file: ${held} } }`);
      expect(await main([before])).toBe(0);
      const look = `{ check: { targetUrl: ${copy}, expected: JSON.parse(readFileSync(${held}, "utf8")) } }`;
      expect(await main([await plan("b.mjs", look), "--out", at("r.json")])).toBe(0);
      expect(JSON.parse(await readFile(at("r.json"), "utf8"))).toMatchObject({
        ok: true,
        database: { compared: true },
      });
      expect(await main([await plan("c.mjs", "{ other: 1 }")])).toBe(2);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  it("a user who does not see every row gets an error, and not a part", async () => {
    const c = new pg.Client({ connectionString: copyUrl });
    await c.connect();
    await c.query("set role app_rw");
    await expect(fingerprintDatabase(c)).rejects.toThrow(/row-level security|permission denied/);
    await c.end();
    expect(toolErrors('pg_dump: error: a\nCONTEXT: COPY x, line 1: "a row"')).toBe(
      "pg_dump: error: a",
    );
  });
});

describe("a ledger whose oldest part has ended (PR-UDF-178)", () => {
  it("is checked from its last cut on, and a cut that is not its anchor's is found", async () => {
    const c = new pg.Client({ connectionString: copyUrl });
    await c.connect();
    try {
      await c.query("set session_replication_role = replica");
      const all = (
        await c.query<LedgerEntry>(
          "select * from audit.ledger where tenant_id = 'tnt_b' order by seq",
        )
      ).rows;
      const gone = all.slice(0, 2);
      const heads = new Map<number, LaneHead>();
      for (const e of gone) {
        const { lane, pos } = lanePosition(e);
        heads.set(lane, { lane, seq: pos, hash: e.entry_hash });
      }
      const lanes = [...heads.values()].sort((a, b) => a.lane - b.lane);
      const file = {
        format: "infrabyx-audit-anchor/3",
        tenant_id: "tnt_b",
        anchor_date: "2020-01-01",
        seq: Number(gone[1]!.seq),
        head_hash: lanesRoot(lanes),
        lanes,
        signature: { alg: "ecdsa-p256-sha256", value: "s", key_id: "k" },
      };
      const [anchor, cut] = [newId("anc"), newId("lct")];
      await c.query(
        `insert into audit.anchor (id, tenant_id, anchor_date, seq, head_hash, signature, alg, key_id, storage_key)
         values ($1, 'tnt_b', '2020-01-01', $2, $3, 's', 'ecdsa-p256-sha256', 'k', 'x')`,
        [anchor, file.seq, file.head_hash],
      );
      await c.query(
        `insert into audit.ledger_cut (id, tenant_id, decision, keep_years, through_day, anchor_id, anchor_seq,
           anchor_hash, anchor_file, lanes, entries, gone, last_at, requested_by, approved_by, approved_at, begun_at, signature)
         values ($1, 'tnt_b', 'D', 8, '2020-01-01', $2, $3, $4, $5, $6, 2, 1, now(), 'a', 'b', now(), now(), '{}')`,
        [cut, anchor, file.seq, file.head_hash, JSON.stringify(file), JSON.stringify(lanes)],
      );
      /** What the ledger says about the cut, and what its row counts. */
      const say = async (n: number) => {
        await c.query("update audit.ledger_cut set gone = $1", [n]);
        await c.query("set session_replication_role = origin");
        await c.query("select set_config('app.tenant_id', 'tnt_b', false)");
        await c.query(
          `insert into audit.ledger (id, tenant_id, seq, actor_id, actor_type, action, resource_type, resource_id,
             after_digest, occurred_at, prev_hash, entry_hash)
           values ($1, 'tnt_b', 0, 'svc_ledger_cut', 'service', 'audit.ledger_cut.batch', 'ledger_cut', $2, $3, now(), $4, $4)`,
          [newId("led"), cut, canonicalDigest({ gone: n, left: 2 - n }), "0".repeat(64)],
        );
        await c.query("set session_replication_role = replica");
      };
      // A hold keeps the second line: it is checked too.
      await c.query("delete from audit.ledger where id = $1", [gone[0]!.id]);
      // The ledger says nothing yet about the line that went.
      expect((await checkLedger(c))!.broken).toEqual([
        { tenantId: "tnt_b", reason: "cut-mismatch" },
      ]);
      await say(1);
      expect((await checkLedger(c))!.broken).toEqual([]);
      await c.query("update audit.ledger set resource_id = 'x' || resource_id where id = $1", [
        gone[1]!.id,
      ]);
      expect((await checkLedger(c))!.broken).toMatchObject([{ tenantId: "tnt_b" }]);
      await c.query("delete from audit.ledger where id = $1", [gone[1]!.id]);
      await say(2);
      const before = await checkLedger(c);
      expect(before!.broken).toEqual([]);
      await c.query("update audit.ledger_cut set anchor_seq = anchor_seq + 1");
      expect((await checkLedger(c))!.broken).toEqual([
        { tenantId: "tnt_b", reason: "cut-mismatch" },
      ]);
      // A row that somebody made up, in a form that no cut has: a break, and the drill goes on.
      for (const [col, v] of [
        ["lanes", "[5]"],
        ["anchor_file", '{"lanes": 5}'],
      ]) {
        await c.query(`update audit.ledger_cut set ${col} = $1`, [v]);
        expect((await checkLedger(c))!.broken).toEqual([
          { tenantId: "tnt_b", reason: "cut-mismatch" },
        ]);
      }
      await c.query("delete from audit.ledger_cut");
      expect((await checkLedger(c))!.broken).toMatchObject([{ tenantId: "tnt_b" }]);
    } finally {
      await c.end();
    }
  });
});
