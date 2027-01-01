// LDC-1001, LDC-1002 and LDC-1004 (R1-D-838) on PostgreSQL: the files of records in a restricted
// folder, inside the sealed part only; the relationships of a view; and incrementals of a table whose
// rows change in place, with the ids that say which rows are gone.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ExportMap } from "@infrabyx/contracts/export";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { storageKey } from "@infrabyx/contracts/ports";
import { LocalKms, localTenantKeyId, newId, SecretKey, sha256Hex } from "@infrabyx/crypto";
import { ApprovalsEngine } from "@infrabyx/tenancy";
import { MemoryStorage, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { defineFolderProfile } from "../profiles.js";
import {
  ExportService,
  kmsArchiveSigner,
  type ExportJob,
  type ExportServiceOptions,
} from "../service.js";
import { readSnapshot } from "../snapshot.js";
import { readZip } from "../zip.js";

const T = "tnt_01M5XQT0PRXMKBEGFFSHNHTE01";
const kms = new LocalKms();
const mem = new MemoryStorage();
const tmp = mkdtempSync(join(tmpdir(), "ipb-export-changes-"));
let db: TestDatabase;
let base: ExportServiceOptions;

const ctx = (n: number, roles: string[]): KernelContext =>
  withTenant(T, roles, {
    principal: { id: `usr_01M5XQT0PRXMKBEGFFSHNHTE0${n}`, type: "user" },
  } as never);
const owner = ctx(1, ["ORG_OWNER", "FN:EXPORT_RESTRICTED_HR"]);
const owner2 = ctx(2, ["ORG_OWNER", "FN:EXPORT_RESTRICTED_HR"]);
const mfa = () => ({ mfa: true, iat: Math.floor(Date.now() / 1000) });

const PROFILE = defineFolderProfile({
  id: "changes_v1",
  folders: [{ name: "01 Data" }, { name: "07 People", restricted: "hr" }],
  datasets: { letter: "07 People" },
});
const entity = (source: string, fields: string[], more: object = {}) => ({
  source,
  id: "id",
  fields,
  views: [],
  files: [],
  ...more,
});
const attach = { key: "file_key", name: "title", bytes: "file_bytes", folder: "03 Documents" };
const map = (entities: ExportMap["entities"]): ExportMap => ({
  map_version: "REF-EXPORT-1.0",
  entities,
  manifest: "manifest.json",
  normalisers: [],
});
const MAP = map({
  letter: entity("export_chg.letter", ["id", "title"], { attach }),
  paper: entity("export_chg.paper", ["id", "title"], { attach }),
  task: entity("export_chg.task_open", ["id", "title", "client_id"], {
    changedAt: { column: "changed_at" },
    standsFor: "export_chg.task",
  }),
  client: entity("export_chg.client_mine", ["id"], { standsFor: "export_chg.client" }),
});
const make = (o: Partial<ExportServiceOptions> = {}) =>
  new ExportService({
    ...base,
    approvals: new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "REF" }),
    ...o,
  });

const put = async (body: string): Promise<[string, number]> => {
  const key = storageKey(T, "papers", newId("doc").slice(4), "pdf");
  await mem.put(key, Buffer.from(body), { bucketClass: "CONFIDENTIAL" });
  return [key, Buffer.byteLength(body)];
};
const sql = (q: string, p: unknown[] = []) => db.admin.query(q, p);

/** The archive's bytes, its files, and its folder on disk. */
async function open(job: ExportJob) {
  const r = await sql("select storage_key, data_class from export.archive where id = $1", [
    job.archiveId,
  ]);
  const { storage_key, data_class } = r.rows[0] as { storage_key: string; data_class: string };
  const zip = readZip((await mem.get(storage_key)).body);
  const dir = mkdtempSync(join(tmp, "v-"));
  let root = "";
  for (const [p, b] of zip) {
    root = join(dir, p.split("/")[0]!);
    mkdirSync(join(dir, dirname(p)), { recursive: true });
    writeFileSync(join(dir, p), b);
  }
  const files = new Map([...zip].map(([p, b]) => [p.slice(p.indexOf("/") + 1), b] as const));
  return { root, files, dataClass: data_class, text: (p: string) => String(files.get(p) ?? "") };
}
type Opened = Awaited<ReturnType<typeof open>>;
function script(at: Opened, name: string, ...args: string[]) {
  const r = spawnSync(process.execPath, [join(at.root, "00 Start Here", "verify", name), ...args], {
    encoding: "utf8",
  });
  return { ok: r.status === 0, out: `${r.stdout}${r.stderr}` };
}
const jsonl = (s: string) =>
  s
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);

beforeAll(async () => {
  db = await startPostgres();
  await sql(`
    create schema export_chg;
    create table export_chg.client (id text primary key, tenant_id text not null);
    create table export_chg.task (
      id text primary key, tenant_id text not null, title text not null,
      client_id text references export_chg.client (id), hidden boolean not null default false,
      changed_at timestamptz default now());
    create table export_chg.letter (
      id text primary key, tenant_id text not null, title text, file_key text, file_bytes bigint);
    create table export_chg.paper (
      id text primary key, tenant_id text not null, title text, file_key text, file_bytes bigint);
    create view export_chg.client_mine with (security_invoker = true) as
      select * from export_chg.client;
    create view export_chg.task_open with (security_invoker = true) as
      select * from export_chg.task where not hidden;
  `);
  for (const t of ["client", "task", "letter", "paper"])
    await sql(`
      alter table export_chg.${t} enable row level security;
      create policy p on export_chg.${t} for all
        using (tenant_id = current_setting('app.tenant_id', true));`);
  await sql(`
    grant usage on schema export_chg to public;
    grant select on all tables in schema export_chg to public;`);
  await sql("insert into tenancy.tenant (id, product, name) values ($1, 'LD', 'Demo Finance')", [
    T,
  ]);
  await kms.createTenantKey(T);
  await sql("insert into export_chg.client values ('cli_1', $1)", [T]);
  for (const [table, id, body] of [
    ["letter", "let_1", "wage slip of one"],
    ["letter", "let_2", "wage slip of two"],
    ["paper", "pap_1", "an open paper"],
  ] as const)
    await sql(`insert into export_chg.${table} values ($1, $2, $3, $4, $5)`, [
      id,
      T,
      `${id} title.pdf`,
      ...(await put(body)),
    ]);
  await sql("insert into export_chg.letter values ('let_3', $1, 'lost letter.pdf', $2, 5)", [
    T,
    storageKey(T, "papers", newId("doc").slice(4), "pdf"),
  ]);
  base = {
    kernel: db.kernel,
    audit: db.audit,
    storage: mem,
    product: "REF",
    release: "0.1.0",
    map: MAP,
    signer: await kmsArchiveSigner(kms, "local:sign:export"),
    pseudonymKey: new SecretKey("test:pseudonym", "hmac-sha-256", new Uint8Array(32).fill(7)),
    ecosystemEvent: async () => null,
    profile: PROFILE,
    kms,
    restrictedKeyId: async (t) => localTenantKeyId(t),
  };
});
afterAll(async () => {
  await db?.end();
  rmSync(tmp, { recursive: true, force: true });
});

describe("files in a sealed folder (LDC-1001)", () => {
  const scope = { type: "DATASET", ref: "letter,paper" };
  const sealedJob = async (s: ExportService) => {
    const { approvalId, jobId } = await s.submit(owner, { scope, restricted: ["hr"] });
    await s.decide(owner2, approvalId, "approve", mfa());
    return s.run(T, jobId);
  };

  it("are inside the sealed part, and nothing outside it names them", async () => {
    const s = make({ attachmentParts: { bytes: 64 * 1024 * 1024 } });
    const job = await sealedJob(s);
    expect(job).toMatchObject({ state: "completed", filesAttached: 3, filesLeftOut: 1 });
    const a = await open(job);
    expect(a.dataClass).toBe("REGULATED");
    expect([...a.files.keys()].filter((p) => p.startsWith("07 People/"))).toEqual([
      "07 People/restricted-hr.zip.enc",
    ]);
    expect(a.text("03 Documents/pap_1/pap_1 title.pdf")).toBe("an open paper");
    expect(a.files.has("00 Start Here/files-left-out.csv")).toBe(false);
    for (const b of a.files.values())
      for (const word of ["wage slip", "let_1", "lost letter"])
        expect(b.includes(Buffer.from(word))).toBe(false);
    expect(script(a, "verify.mjs", a.root).ok).toBe(true);
    expect(a.text("00 Start Here/README.txt")).toContain("are inside it");

    const r = await s.requestKeyRelease(owner, job.archiveId!, "hr");
    await s.decideKeyRelease(owner2, r.approvalId, "approve");
    const { key } = await s.releaseKey(owner, r.releaseId);
    const out = join(a.root, "..", "opened");
    const v = script(a, "verify.mjs", a.root, "--key", key, "--out", out);
    expect(v.out).toContain("opened and verified");
    const inside = (p: string) => readFileSync(join(out, "07 People", ...p.split("/")), "utf8");
    expect(inside("03 Documents/let_1/let_1 title.pdf")).toBe("wage slip of one");
    expect(inside("file-list.csv")).toContain(
      `03 Documents/let_2/let_2 title.pdf,${sha256Hex("wage slip of two")},16,application/pdf,letter,let_2`,
    );
    expect(inside("files-left-out.csv")).toContain("letter,let_3,lost letter.pdf,missing,");
    // Nothing of a finished job stays staged.
    const left = await sql(
      "select 1 from export.job_part where job_id = $1 and stage_key is not null",
      [job.id],
    );
    expect(left.rowCount).toBe(0);
  });

  it("stay out with their records when the folder is not asked for", async () => {
    const s = make();
    const job = await s.request(owner, { scope });
    const a = await open(await s.run(T, job.id));
    expect([...a.files.keys()].some((p) => p.includes("let_") || p.includes("07"))).toBe(false);
    expect((await s.checkFiles(owner, { scope })).files).toBe(1);
  });

  it("have a limit of their own, never a part outside the seal, and the count says so", async () => {
    const s = make({ attachmentsMaxBytes: 20, attachmentParts: { bytes: 64 * 1024 * 1024 } });
    expect(await s.checkFiles(owner, { scope, restricted: ["hr"] })).toMatchObject({
      files: 4,
      fits: false,
      sealedMaxBytes: 20,
    });
    const job = await sealedJob(s);
    expect(job).toMatchObject({ filesAttached: 2, filesLeftOut: 2, parts: 0 });
  });
});

describe("the relationships of a view (LDC-1002)", () => {
  it("are those of the table it stands for", async () => {
    const s = make();
    const job = await s.request(owner, { scope: { type: "DATASET", ref: "task,client" } });
    const a = await open(await s.run(T, job.id));
    expect(a.text("00 Start Here/relationships.csv")).toContain("task,client_id,client,id");
  });
  it("a name of a table that the view does not read is refused", async () => {
    const wrong = map({
      task: entity("export_chg.task_open", ["id"], { standsFor: "export_chg.letter" }),
    });
    await expect(readSnapshot(db.kernel, owner, wrong, ["task"])).rejects.toThrow(
      "export_chg.task_open is not a view that reads export_chg.letter",
    );
    const self = map({ task: entity("export_chg.task", ["id"], { standsFor: "export_chg.task" }) });
    await expect(readSnapshot(db.kernel, owner, self, ["task"])).rejects.toThrow("is not a view");
  });
});

describe("incrementals of rows that change in place (LDC-1004)", () => {
  const scope = { type: "DATASET", ref: "task" };
  const chain: Opened[] = [];
  const next = async (kind: "FULL" | "DAILY") => {
    // A change inside the window's overlap is carried twice; here the rows are older than it.
    const s = make();
    const a = await open(await s.run(T, (await s.request(owner, { scope, kind })).id));
    chain.push(a);
    return a;
  };
  const add = (id: string, ago: string | null) =>
    sql(
      `insert into export_chg.task (id, tenant_id, title, client_id, changed_at)
       values ($1, $2, $1, 'cli_1', now() - $3::interval)`,
      [id, T, ago],
    );

  it("carry what changed, every row without a time, and the ids of all that are there", async () => {
    for (const id of ["tsk_same", "tsk_edit", "tsk_gone", "tsk_hide"]) await add(id, "2 hours");
    await add("tsk_null", null);
    const full = await next("FULL");
    expect(jsonl(full.text("01 Data/task.jsonl"))).toHaveLength(5);
    expect(full.files.has("00 Start Here/verify/verify-changes.mjs")).toBe(false);

    await sql("update export_chg.task set title = 'new', changed_at = now() where id = 'tsk_edit'");
    await sql("update export_chg.task set hidden = true, changed_at = now() where id = 'tsk_hide'");
    await sql("delete from export_chg.task where id = 'tsk_gone'");
    await add("tsk_new", "0 seconds");
    const a = await next("DAILY");
    expect(a.files.has("01 Data/task.jsonl")).toBe(false);
    expect(jsonl(a.text("changes/task.jsonl")).map((r) => [r.id, r.title])).toEqual([
      ["tsk_edit", "new"],
      ["tsk_new", "tsk_new"],
      ["tsk_null", "tsk_null"],
    ]);
    expect(a.text("changes/task-ids.csv").replace("\ufeff", "").trim().split("\r\n")).toEqual([
      "id",
      "tsk_edit",
      "tsk_new",
      "tsk_null",
      "tsk_same",
    ]);
    expect(a.text("00 Start Here/README.txt")).toContain("was deleted since");
    expect(a.text("00 Start Here/export-manifest.csv")).toMatch(
      /changes\/task-ids\.csv,[0-9a-f]{64},\d+,text\/csv,4,,task,/,
    );
    const roots = chain.map((c) => c.root);
    expect(script(a, "verify.mjs", "--chain", ...roots)).toMatchObject({ ok: true });
    const v = script(a, "verify-changes.mjs", ...roots);
    expect(v.out).toContain("task: 4 row(s) now, 2 deleted since the first archive");
    expect(v.ok).toBe(true);
  });

  it("the check tells of a row that was added without its time", async () => {
    await add("tsk_late", "3 hours");
    const a = await next("DAILY");
    const v = script(a, "verify-changes.mjs", ...chain.map((c) => c.root));
    expect(v.ok).toBe(false);
    expect(v.out).toContain("1 row(s) of task are in no archive of the chain");
  });

  it("a past instant stays refused, and a column that is not there is told", async () => {
    const past = new Date(Date.now() - 1000);
    await expect(
      readSnapshot(db.kernel, owner, MAP, ["task"], { asOf: past }),
    ).rejects.toMatchObject({ code: "IPB-EXP-007" });
    const wrong = map({
      task: entity("export_chg.task", ["id"], { changedAt: { column: "nope" } }),
    });
    await expect(readSnapshot(db.kernel, owner, wrong, ["task"])).rejects.toThrow(
      "task.nope does not exist",
    );
  });
});
