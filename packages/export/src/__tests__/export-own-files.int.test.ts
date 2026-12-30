// PR-LD-25, PR-LD-27 and PR-OH-35 (R1-D-605) on PostgreSQL: a map that opens sealed values, a map that
// carries the files its records keep in STORAGE, and a product's own map for one subject's records.
import { execFileSync, spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  ExportMap as ExportMapSchema,
  requiredMapBump,
  type ExportMap,
} from "@infrabyx/contracts/export";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { storageKey, type BucketClass, type ObjectMeta } from "@infrabyx/contracts/ports";
import { LocalKms, newId, SecretKey, sha256Hex } from "@infrabyx/crypto";
import { ApprovalsEngine, fieldCryptoForTenant } from "@infrabyx/tenancy";
import { MemoryStorage, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { fieldOpener, type SealedValue } from "../attachments.js";
import { goldenArchive } from "../golden.js";
import {
  ExportService,
  kmsArchiveSigner,
  type ExportJob,
  type ExportServiceOptions,
  type OwnExportMap,
} from "../service.js";
import { readSnapshot } from "../snapshot.js";
import { readZip } from "../zip.js";

const kms = new LocalKms();
const mem = new MemoryStorage();
const tmp = mkdtempSync(join(tmpdir(), "ipb-export-own-"));
let db: TestDatabase;
let base: ExportServiceOptions;

const T = "tnt_01M5XQT0PRXMKBEGFFSHNHTA01";
const OTHER = "tnt_01M5XQT0PRXMKBEGFFSHNHTA02";
const user = (n: number) => `usr_01M5XQT0PRXMKBEGFFSHNHTB${String(n).padStart(2, "0")}`;
const ctx = (id: string, roles: string[], tenantId = T): KernelContext =>
  withTenant(tenantId, roles, { principal: { id, type: "user" } });
const owner = ctx(user(1), ["ORG_OWNER"]);
const owner2 = ctx(user(2), ["ORG_OWNER"]);
const seller = ctx(user(3), ["CRM_AGENT_LEAD"]);
const lead = ctx(user(4), ["CRM_HEAD"]);
const both = ctx(user(5), ["CRM_AGENT_LEAD", "CRM_HEAD"]);
const mfa = (age = 0) => ({ mfa: true, iat: Math.floor(Date.now() / 1000) - age });
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; message?: string }) => e.code ?? e.message,
  );

const view = { views: [], files: [] };
const contact = {
  source: "export_own.contact",
  id: "id",
  fields: ["id", "company_id", "name"],
  opens: [
    { field: "address", column: "address_enc", keyIdColumn: "address_key", as: "text" as const },
    { field: "answers", column: "answers_enc", as: "json" as const },
  ],
  ...view,
};
const paper = {
  source: "export_own.paper",
  id: "id",
  fields: ["id", "company_id", "title"],
  attach: { key: "file_key", sha256: "file_sha", name: "title", folder: "03 Documents" },
  ...view,
};
const plain = { source: "export_own.paper", id: "id", fields: ["id", "title"], ...view };
const map = (name: string, entities: ExportMap["entities"]): ExportMap => ({
  map_version: `${name}-EXPORT-1.0`,
  entities,
  manifest: "manifest.json",
  normalisers: [],
});
const MAIN = map("REF", {
  contact,
  paper,
  plain,
});
const subject = { subject: { column: "company_id" } };
const CRM: OwnExportMap = {
  map: map("CRM", { contact: { ...contact, ...subject }, paper: { ...paper, ...subject } }),
  askRoles: ["CRM_AGENT_LEAD"],
  approveRoles: ["CRM_HEAD"],
};
const make = async (o: Partial<ExportServiceOptions> = {}) => {
  const approvals = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "REF" });
  return new ExportService({ ...base, approvals, ownMaps: [CRM], ...o });
};
let svc: ExportService;

const put = async (
  tenant: string,
  body: string,
  meta: Partial<ObjectMeta> & { bucketClass?: BucketClass } = {},
) => {
  const key = storageKey(tenant, "papers", newId("doc").slice(4), "pdf");
  await mem.put(key, Buffer.from(body), { bucketClass: "CONFIDENTIAL", ...meta });
  return key;
};
const addPaper = (
  id: string,
  tenant: string,
  company: string,
  title: string,
  key: string,
  sha?: string,
) =>
  db.admin.query(
    "insert into export_own.paper (id, tenant_id, company_id, title, file_key, file_sha) values ($1,$2,$3,$4,$5,$6)",
    [id, tenant, company, title, key, sha ?? null],
  );
const addContact = async (id: string, tenant: string, company: string, address: string) => {
  const crypto = fieldCryptoForTenant(kms, tenant);
  const at = (column: string) => ({ table: "export_own.contact", column, rowId: id });
  const a = await crypto.encryptField(tenant, "REGULATED", address, at("address_enc"));
  const b = await crypto.encryptField(
    tenant,
    "CONFIDENTIAL",
    JSON.stringify({ q1: address.length }),
    at("answers_enc"),
  );
  await db.admin.query(
    `insert into export_own.contact (id, tenant_id, company_id, name, address_enc, address_key, answers_enc)
     values ($1,$2,$3,$4,$5,$6,$7)`,
    [id, tenant, company, `Contact ${id}`, Buffer.from(a.enc), a.keyId, Buffer.from(b.enc)],
  );
};

async function read(job: ExportJob) {
  const r = await db.admin.query<{ storage_key: string }>(
    "select storage_key from export.archive where id = $1",
    [job.archiveId],
  );
  const zip = readZip((await mem.get(r.rows[0]!.storage_key)).body);
  const files = new Map([...zip].map(([p, b]) => [p.slice(p.indexOf("/") + 1), b] as const));
  const dir = mkdtempSync(join(tmp, "v-"));
  let root = "";
  for (const [p, b] of zip) {
    root = join(dir, p.split("/")[0]!);
    mkdirSync(join(dir, dirname(p)), { recursive: true });
    writeFileSync(join(dir, p), b);
  }
  // The archive's own verifier, as a customer runs it.
  const out = execFileSync(
    process.execPath,
    [join(root, "00 Start Here", "verify", "verify.mjs"), root],
    { encoding: "utf8" },
  );
  const text = (p: string) => files.get(p)?.toString("utf8") ?? "";
  const rows = (p: string) =>
    text(p)
      .split("\n")
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Record<string, unknown>);
  return {
    root,
    files,
    out,
    text,
    rows,
    all: [...zip.values()].map((b) => b.toString("latin1")).join(),
  };
}
const approved = async (
  s: ExportService,
  asker: KernelContext,
  req: Parameters<ExportService["submitOwn"]>[1],
) => {
  const { approvalId, jobId } = await s.submitOwn(asker, req);
  await s.decide(lead, approvalId, "approve", mfa());
  return s.run(T, jobId);
};

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(`
    create schema export_own;
    create table export_own.contact (
      id text primary key, tenant_id text not null, company_id text not null, name text not null,
      address_enc bytea, address_key text, answers_enc bytea);
    create table export_own.paper (
      id text primary key, tenant_id text not null, company_id text not null, title text,
      file_key text, file_sha text);
    comment on column export_own.contact.id is 'dataclass:INTERNAL';
    comment on column export_own.contact.name is 'dataclass:CONFIDENTIAL';
    comment on column export_own.contact.address_enc is 'dataclass:REGULATED';
    comment on column export_own.contact.answers_enc is 'dataclass:CONFIDENTIAL';
    alter table export_own.contact enable row level security;
    alter table export_own.paper enable row level security;
    create policy c on export_own.contact for all using (tenant_id = current_setting('app.tenant_id', true));
    create policy p on export_own.paper for all using (tenant_id = current_setting('app.tenant_id', true));
    grant usage on schema export_own to public;
    grant select on all tables in schema export_own to public;
  `);
  for (const t of [T, OTHER]) {
    await db.admin.query("insert into tenancy.tenant (id, product, name) values ($1, 'LD', $1)", [
      t,
    ]);
    await kms.createTenantKey(t);
  }
  await addContact("con_a1", T, "cmp_a", "12 Lotus Street");
  await addContact("con_b1", T, "cmp_b", "99 Banyan Road");
  await addContact("con_x1", OTHER, "cmp_a", "1 Foreign Lane");
  const good = await put(T, "paper of a");
  await addPaper("pap_a1", T, "cmp_a", "Offer/..\\2026\u202e.pdf", good, sha256Hex("paper of a"));
  await addPaper("pap_b1", T, "cmp_b", "Secret of b.pdf", await put(T, "paper of b"));
  await addPaper("pap_a2", T, "cmp_a", "Gone.pdf", storageKey(T, "papers", newId("doc").slice(4)));
  await addPaper("pap_a3", T, "cmp_a", "Changed.pdf", await put(T, "now"), sha256Hex("then"));
  await addPaper("pap_a4", T, "cmp_a", "Foreign.pdf", await put(OTHER, "other tenant's paper"));
  await addPaper(
    "pap_a5",
    T,
    "cmp_a",
    "Virus.pdf",
    await put(T, "eicar", { bucketClass: "QUARANTINE" }),
  );
  await addPaper(
    "pap_a6",
    T,
    "cmp_a",
    "Board.pdf",
    await put(T, "board", { compartment: "BOARD_CONFIDENTIAL" }),
  );
  base = {
    kernel: db.kernel,
    audit: db.audit,
    storage: mem,
    product: "REF",
    release: "0.1.0",
    map: MAIN,
    signer: await kmsArchiveSigner(kms, "local:sign:export"),
    pseudonymKey: new SecretKey("test:pseudonym", "hmac-sha-256", new Uint8Array(32).fill(7)),
    ecosystemEvent: async () => null,
    openSealed: fieldOpener((t) => fieldCryptoForTenant(kms, t), kms),
  };
  svc = await make();
});
afterAll(async () => {
  await db?.end();
  rmSync(tmp, { recursive: true, force: true });
});

describe("a product's own map (PR-OH-35)", () => {
  it("is asked and approved by the product's roles, never by one person", async () => {
    const req = { map: "CRM", subject: "cmp_a" };
    for (const who of [owner, lead, ctx(user(9), ["ORG_ADMIN"])])
      expect(await code(svc.submitOwn(who, req))).toBe("IPB-EXP-005");
    const mine = await svc.submitOwn(both, req);
    expect(await code(svc.decide(both, mine.approvalId, "approve", mfa()))).toBe("IPB-EXP-011");
    // Neither the asker's role nor ORG_OWNER decides it.
    expect(await code(svc.decide(seller, mine.approvalId, "approve", mfa()))).toBe("IPB-EXP-005");
    expect(await code(svc.decide(owner, mine.approvalId, "approve", mfa()))).toBe("IPB-EXP-005");
    // It opens sealed values, so the approver's second factor must be fresh.
    expect(await code(svc.decide(lead, mine.approvalId, "approve"))).toBe("IPB-EXP-010");
    expect(await code(svc.decide(lead, mine.approvalId, "approve", mfa(400)))).toBe("IPB-EXP-010");
    // Nothing runs before the approval.
    expect((await svc.run(T, mine.jobId)).state).toBe("requested");
    expect(await svc.decide(lead, mine.approvalId, "reject")).toMatchObject({ state: "rejected" });
  });

  it("names one subject by its id, and only a map it knows", async () => {
    expect(await code(svc.submitOwn(seller, { map: "CRM" }))).toBe("IPB-EXP-002");
    expect(await code(svc.submitOwn(seller, { map: "CRM", subject: "A Company Ltd" }))).toBe(
      "IPB-EXP-002",
    );
    expect(await code(svc.submitOwn(seller, { map: "REF", subject: "cmp_a" }))).toBe("IPB-EXP-002");
  });

  it("holds one subject's records only: nothing of another subject or another tenant", async () => {
    const job = await approved(svc, seller, { map: "CRM", subject: "cmp_a" });
    expect(job).toMatchObject({
      state: "completed",
      ownMap: "CRM",
      subjectRef: "cmp_a",
      filesAttached: 1,
      filesLeftOut: 5,
    });
    const a = await read(job);
    expect(a.out).toMatch(/^OK/);
    expect(a.rows("01 Data/contact.jsonl")).toEqual([
      {
        id: "con_a1",
        company_id: "cmp_a",
        name: "Contact con_a1",
        address: "12 Lotus Street",
        answers: { q1: 15 },
      },
    ]);
    for (const no of ["Banyan", "Foreign Lane", "con_b1", "pap_b1", "paper of b", "other tenant's"])
      expect(a.all).not.toContain(no);
    expect(a.text("00 Start Here/README.txt")).toContain("only the records of cmp_a");
    expect(a.text("00 Start Here/README.txt")).toContain("contact.address, contact.answers");
    expect(a.text("00 Start Here/data-dictionary.csv")).toMatch(
      /contact,address,text,Y,REGULATED.*address_enc \(kept sealed; opened here\)/,
    );
    // The asker and an ORG_OWNER download it; a colleague or a person who lost the role does not.
    expect((await svc.download(seller, job.archiveId!)).sha256).toMatch(/^[0-9a-f]{64}$/);
    expect((await svc.download(owner, job.archiveId!)).sha256).toMatch(/^[0-9a-f]{64}$/);
    for (const who of [lead, ctx(user(3), ["ORG_ADMIN"]), ctx(user(6), ["CRM_AGENT_LEAD"])])
      expect(await code(svc.download(who, job.archiveId!))).toBe("IPB-EXP-005");
    // Nothing staged is left, and the ledger names what was opened.
    expect((await mem.list(`tenant/${T}/export_stage/`)).keys).toEqual([]);
  });

  it("PR-LD-61: leaves out the rows a rule names, with their number and the reason", async () => {
    const [locked, moved] = [
      "Kept for one more year in a separate store, because a law asks for it.",
      "The file of this record was moved to the locked store.",
    ];
    const withRules: OwnExportMap = {
      ...CRM,
      map: map("CRM", {
        paper: {
          ...paper,
          ...subject,
          leaveOut: [
            { column: "id", values: ["pap_a2", "pap_a3", "pap_b1"], reason: locked },
            { column: "id", values: ["pap_a3", "pap_none"], reason: moved },
          ],
        },
        // `set`: a row with any value there; here only the rows whose sealed address exists.
        contact: {
          source: "export_own.contact",
          id: "id",
          fields: ["id", "name"],
          ...subject,
          ...view,
          leaveOut: [{ column: "address_key", set: true, reason: locked }],
        },
      }),
    };
    await db.admin.query(
      "insert into export_own.contact (id, tenant_id, company_id, name) values ('con_a9', $1, 'cmp_a', 'Open contact')",
      [T],
    );
    const own = await make({ ownMaps: [withRules] });
    const job = await approved(own, seller, { map: "CRM", subject: "cmp_a" });
    await db.admin.query("delete from export_own.contact where id = 'con_a9'");
    expect(job).toMatchObject({ state: "completed", filesAttached: 1, filesLeftOut: 3 });
    const a = await read(job);
    expect(a.out).toMatch(/^OK/);
    expect(a.rows("01 Data/paper.jsonl").map((x) => x.id)).toEqual([
      "pap_a1",
      "pap_a4",
      "pap_a5",
      "pap_a6",
    ]);
    expect(a.rows("01 Data/contact.jsonl")).toEqual([{ id: "con_a9", name: "Open contact" }]);
    // A row counts once, for the first rule it meets; another subject's rows are not counted.
    const csv = a
      .text("00 Start Here/rows-left-out.csv")
      .replace(/^\uFEFF/, "")
      .trim()
      .split("\r\n");
    expect(csv).toEqual([
      "dataset,rows,reason",
      `contact,1,"${locked}"`,
      `paper,2,"${locked}"`,
      `paper,0,${moved}`,
    ]);
    expect(a.text("00 Start Here/README.txt")).toContain("3 record(s) are NOT in this archive");
    expect(a.all).not.toContain("pap_a2");
  });

  it("PR-LD-61: refuses a rule over the audit trail or a column that is not there", async () => {
    const rule = { column: "id", values: ["x"], reason: "Kept in a separate store." };
    const entity = (e: object) => ExportMapSchema.safeParse(map("REF", { x: { ...plain, ...e } }));
    expect(entity({ leaveOut: [rule] }).success).toBe(true);
    for (const bad of [
      { source: "audit.ledger", leaveOut: [rule] },
      { leaveOut: [{ ...rule, set: true }] },
      { leaveOut: [{ column: "id", reason: rule.reason }] },
      { leaveOut: [{ ...rule, reason: "short" }] },
      { leaveOut: [{ ...rule, reason: "One line\nand a second one." }] },
      { leaveOut: [] },
    ])
      expect(entity(bad).success).toBe(false);
    const before = map("REF", { x: plain });
    expect(requiredMapBump(before, map("REF", { x: { ...plain, leaveOut: [rule] } }))).toBe(
      "minor",
    );
    const lost = map("REF", { x: { ...plain, leaveOut: [{ ...rule, column: "nowhere" }] } });
    await expect(readSnapshot(db.kernel, owner, lost, ["x"])).rejects.toThrow("does not exist");
  });

  it("lists a person's own requests with the archive, its last day and what it can still do (PR-LD-49)", async () => {
    const third = ctx(user(7), ["CRM_AGENT_LEAD"]);
    expect(await svc.listOwn(third)).toEqual([]);
    const done = await approved(svc, third, { map: "CRM", subject: "cmp_a" });
    const open = await svc.submitOwn(third, { map: "CRM", subject: "cmp_b" });
    const list = await svc.listOwn(third);
    expect(list.map((x) => x.id)).toEqual([open.jobId, done.id]);
    expect(list[0]!.archive).toBeNull();
    expect(list[1]).toMatchObject({
      filesLeftOut: 5,
      archive: { id: done.archiveId, deletedAt: null, downloadable: true },
    });
    // What the person has on their device (PR-LD-57).
    const { rows } = await db.admin.query<{ storage_key: string }>(
      "select storage_key from export.archive where id = $1",
      [done.archiveId],
    );
    const file = (await mem.get(rows[0]!.storage_key)).body;
    expect(list[1]!.archive!.sha256).toBe(sha256Hex(file));
    expect((await svc.download(third, done.archiveId!)).sha256).toBe(sha256Hex(file));
    const days = (list[1]!.archive!.availableUntil.getTime() - Date.now()) / 86_400_000;
    expect(Math.round(days)).toBe(30);
    // Page by page.
    expect((await svc.listOwn(third, { limit: 1 })).map((x) => x.id)).toEqual([open.jobId]);
    expect(await svc.listOwn(third, { before: open.jobId })).toHaveLength(1);
    expect(await svc.listOwn(third, { before: done.id })).toEqual([]);
    expect(await code(svc.listOwn(third, { limit: 0 }))).toBe("IPB-EXP-002");
    // Nobody else's, whoever asks, nor by another's id; and a role that is lost ends the download.
    for (const who of [owner, seller])
      expect((await svc.listOwn(who)).some((x) => x.id === done.id)).toBe(false);
    expect(await svc.listOwn(seller, { before: done.id })).toEqual([]);
    expect((await svc.listOwn(ctx(user(7), [])))[1]!.archive!.downloadable).toBe(false);
    const agent = { ...third, principal: { ...third.principal, type: "agent" as const } };
    expect(await code(svc.listOwn(agent))).toBe("IPB-EXP-005");
    // Once the last day is over, and once the sweep has deleted it.
    await db.admin.query(
      "update export.archive set created_at = now() - interval '31 days', expires_at = now() - interval '1 day' where id = $1",
      [done.archiveId],
    );
    expect((await svc.listOwn(third))[1]!.archive!.downloadable).toBe(false);
    await db.admin.query(
      "insert into export.archive_deletion (archive_id, tenant_id, reason) values ($1, $2, 'expired')",
      [done.archiveId, T],
    );
    const gone = (await svc.listOwn(third))[1]!.archive!;
    expect(gone.deletedAt).toBeInstanceOf(Date);
    expect(gone.downloadable).toBe(false);
  });

  it("makes a golden archive of a map that opens a column (PR-LD-49)", async () => {
    const o = {
      kernel: db.kernel,
      map: map("REF", { contact }),
      signer: base.signer,
      tenantId: T,
      product: "REF",
    };
    expect(await code(goldenArchive(o))).toMatch(/no openSealed/);
    const built = await goldenArchive({ ...o, openSealed: base.openSealed! });
    const all = [...built.files.values()].map((b) => Buffer.from(b).toString("latin1")).join();
    expect(all).toContain("12 Lotus Street");
    expect(all).not.toContain("Foreign Lane");
  });

  it("lists every file that was left out, with the reason, and carries the others", async () => {
    const job = await approved(svc, seller, { map: "CRM", subject: "cmp_a" });
    const a = await read(job);
    const left = a.text("00 Start Here/files-left-out.csv").split("\r\n").slice(1).filter(Boolean);
    expect(left.map((l) => l.split(",").slice(1, 4))).toEqual([
      ["pap_a2", "Gone.pdf", "missing"],
      ["pap_a3", "Changed.pdf", "changed"],
      ["pap_a4", "Foreign.pdf", "not_ours"],
      ["pap_a5", "Virus.pdf", "quarantined"],
      ["pap_a6", "Board.pdf", "compartment"],
    ]);
    const docs = [...a.files.keys()].filter((p) => p.startsWith("03 Documents/"));
    expect(docs).toEqual(["03 Documents/pap_a1/Offer . 2026.pdf"]);
    expect(a.text(docs[0]!)).toBe("paper of a");
    expect(a.text("00 Start Here/export-manifest.csv")).toContain(
      `${docs[0]},${sha256Hex("paper of a")},10,application/pdf,`,
    );
    expect(a.text("00 Start Here/README.txt")).toContain("5 file(s) are NOT in this archive");
    // No place in STORAGE is told to whoever receives the archive.
    expect(a.all).not.toContain(`tenant/${T}/papers`);
  });

  it("runs under no other map when its own is gone", async () => {
    const { approvalId, jobId } = await svc.submitOwn(seller, { map: "CRM", subject: "cmp_a" });
    await svc.decide(lead, approvalId, "approve", mfa());
    expect(await code((await make({ ownMaps: [] })).run(T, jobId))).toBe("IPB-EXP-002");
    expect(await svc.get(owner, jobId)).toMatchObject({ state: "failed", archiveId: null });
  });

  it("is refused when it is made, if it could carry more than its subject", async () => {
    const own = (m: ExportMap, o: Partial<OwnExportMap> = {}) =>
      code(make({ ownMaps: [{ ...CRM, map: m, ...o }] }));
    expect(await own(map("CRM", { contact, paper: { ...paper, ...subject } }))).toMatch(
      /every entity names its subject/,
    );
    const trail = { source: "audit.ledger", id: "id", fields: ["id"], ...view };
    expect(await own(map("CRM", { audit_event: trail }))).toMatch(/audit trail/);
    expect(await own({ ...CRM.map, map_version: "REF-EXPORT-2.0" })).toMatch(/name is taken/);
    expect(await own(CRM.map, { approveRoles: [] })).toMatch(/roles that approve/);
    expect(await code(make({ openSealed: undefined as never }))).toMatch(/no openSealed/);
  });
});

describe("sealed values and files in the customer's archive (PR-LD-25, PR-LD-27)", () => {
  it("needs a second owner with a fresh factor for any scope that opens a value", async () => {
    const scope = { type: "DATASET", ref: "contact" };
    expect(await code(svc.request(owner, { scope }))).toBe("IPB-EXP-010");
    const { approvalId, jobId } = await svc.submit(owner, { scope });
    expect(await code(svc.decide(owner2, approvalId, "approve"))).toBe("IPB-EXP-010");
    await svc.decide(owner2, approvalId, "approve", mfa());
    const a = await read(await svc.run(T, jobId));
    expect(a.rows("01 Data/contact.jsonl").map((r) => r.address)).toEqual([
      "12 Lotus Street",
      "99 Banyan Road",
    ]);
    expect(a.all).not.toContain("Foreign Lane");
    // A scope without one is asked for as before.
    const plain = await svc.request(owner, { scope: { type: "DATASET", ref: "plain" } });
    expect(await svc.run(T, plain.id)).toMatchObject({ state: "completed", filesAttached: null });
  });

  it("makes no archive when a value cannot be opened, and names no value in the failure", async () => {
    const seen: SealedValue[] = [];
    const s = await make({
      openSealed: async (v) => {
        seen.push(v);
        throw new Error("the key is gone");
      },
    });
    const { approvalId, jobId } = await s.submitOwn(seller, { map: "CRM", subject: "cmp_b" });
    await s.decide(lead, approvalId, "approve", mfa());
    for (let i = 0; i < 3; i++) await code(s.run(T, jobId));
    expect(await s.get(owner, jobId)).toMatchObject({
      state: "failed",
      failedDataset: "contact",
      failedStep: "render",
      archiveId: null,
    });
    expect(seen[0]).toMatchObject({ tenantId: T, column: "address_enc", rowId: "con_b1" });
  });

  it("asks again when the map changed after the approval", async () => {
    const { approvalId, jobId } = await svc.submitOwn(seller, { map: "CRM", subject: "cmp_b" });
    await svc.decide(lead, approvalId, "approve", mfa());
    const next = { ...CRM, map: { ...CRM.map, map_version: "CRM-EXPORT-1.1" } };
    expect(await code((await make({ ownMaps: [next] })).run(T, jobId))).toBe("IPB-EXP-004");
  });

  it("never opens a SECRET or unclassified column", async () => {
    await db.admin.query("comment on column export_own.contact.answers_enc is 'dataclass:SECRET'");
    const { approvalId, jobId } = await svc.submitOwn(seller, { map: "CRM", subject: "cmp_b" });
    await svc.decide(lead, approvalId, "approve", mfa());
    expect(await code(svc.run(T, jobId))).toBe("IPB-EXP-004");
    await db.admin.query("comment on column export_own.contact.answers_enc is null");
    const again = await svc.submitOwn(seller, { map: "CRM", subject: "cmp_b" });
    await svc.decide(lead, again.approvalId, "approve", mfa());
    expect(await code(svc.run(T, again.jobId))).toBe("IPB-EXP-004");
    await db.admin.query(
      "comment on column export_own.contact.answers_enc is 'dataclass:CONFIDENTIAL'",
    );
  });

  it("keeps to its limit of bytes, and says which files it left out for it", async () => {
    const s = await make({ attachmentsMaxBytes: 12 });
    const { approvalId, jobId } = await s.submit(owner, { scope: { type: "FULL_TENANT" } });
    await s.decide(owner2, approvalId, "approve", mfa());
    const job = await s.run(T, jobId);
    expect(job).toMatchObject({ state: "completed", filesAttached: 1, filesLeftOut: 6 });
    expect((await read(job)).text("00 Start Here/files-left-out.csv")).toMatch(
      /pap_b1,Secret of b\.pdf,too_many/,
    );
  });

  it("tries again when STORAGE does not answer, and leaves nothing out for it", async () => {
    let down = true;
    const flaky = new Proxy(mem, {
      get(target, prop, receiver) {
        if (prop === "get")
          return async (key: string) => {
            if (down && key.includes("/papers/")) throw new Error("storage unavailable");
            return target.get(key);
          };
        const v = Reflect.get(target, prop, receiver) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    const s = await make({ storage: flaky });
    const { approvalId, jobId } = await s.submitOwn(seller, { map: "CRM", subject: "cmp_b" });
    await s.decide(lead, approvalId, "approve", mfa());
    expect(await code(s.run(T, jobId))).toBe("storage unavailable");
    down = false;
    expect(await s.run(T, jobId)).toMatchObject({ filesAttached: 1, filesLeftOut: 0 });
  });
});

describe("an archive in numbered parts (PR-LD-70)", () => {
  const S = "tnt_01M5XQT0PRXMKBEGFFSHNHTA03";
  const mine = ctx(user(20), ["ORG_OWNER"], S);
  const second = ctx(user(21), ["ORG_OWNER"], S);
  const text = (n: number) => `letter ${n} `.padEnd(10, "x");
  const full = async (s: ExportService) => {
    const { approvalId, jobId } = await s.submit(mine, { scope: { type: "FULL_TENANT" } });
    await s.decide(second, approvalId, "approve", mfa());
    return jobId;
  };
  const sized = map("REF", {
    paper: { ...paper, attach: { ...paper.attach, bytes: "file_bytes" } },
  });
  const keysOf = async (jobId: string) =>
    (
      await db.admin.query<{ storage_key: string; dropped_at: Date | null }>(
        "select storage_key, dropped_at from export.archive_part where job_id = $1 order by number",
        [jobId],
      )
    ).rows;
  const there = async (key: string) => (await mem.list(key)).keys.includes(key);

  beforeAll(async () => {
    await db.admin.query("alter table export_own.paper add column file_bytes bigint");
    await db.admin.query("insert into tenancy.tenant (id, product, name) values ($1, 'LD', $1)", [
      S,
    ]);
    await kms.createTenantKey(S);
    for (let n = 1; n <= 7; n++)
      await addPaper(`pap_p${n}`, S, "cmp_s", `Letter ${n}.pdf`, await put(S, text(n)));
    await db.admin.query("update export_own.paper set file_bytes = 10 where tenant_id = $1", [S]);
  });

  it("says before the start whether everything fits", async () => {
    const all = { scope: { type: "FULL_TENANT" } } as const;
    const small = await make({ attachmentsMaxBytes: 25, map: sized });
    expect(await small.checkFiles(mine, all)).toEqual({
      files: 7,
      bytes: 70,
      fits: false,
      maxFiles: 20_000,
      maxBytes: 25,
    });
    expect((await (await make({ map: sized })).checkFiles(mine, all)).fits).toBe(true);
    // Without a column for the size, or with a row that has none, it does not guess.
    expect(await (await make({ map: map("REF", { paper }) })).checkFiles(mine, all)).toMatchObject({
      files: 7,
      bytes: null,
      fits: null,
    });
    const parts = { attachmentsMaxBytes: 25, map: sized, attachmentParts: { bytes: 25 } };
    expect(await (await make(parts)).checkFiles(mine, all)).toEqual({
      files: 7,
      bytes: 70,
      fits: true,
      maxFiles: null,
      maxBytes: null,
    });
    // A copy to a storage target is made without parts.
    expect(
      (await (await make(parts)).checkFiles(mine, { ...all, destination: { targetId: "stg_x" } }))
        .fits,
    ).toBe(false);
    // Only whoever may ask for that export, and only that subject's files.
    expect(await code(svc.checkFiles(seller, all))).toBe("IPB-EXP-005");
    expect(await code(svc.checkFiles(owner, { map: "CRM", subject: "cmp_a" }))).toBe("IPB-EXP-005");
    expect(await code(svc.checkFiles(seller, { map: "CRM" }))).toBe("IPB-EXP-002");
    expect((await svc.checkFiles(seller, { map: "CRM", subject: "cmp_b" })).files).toBe(1);
    expect(await code(make({ attachmentParts: { bytes: 0 } }))).toMatch(/attachmentParts/);
  });

  it("carries every file, goes on behind a stored part, and deletes the parts with the archive", async () => {
    let failAt = 0;
    let read6 = 0;
    const keys = (
      await db.admin.query<{ id: string; file_key: string }>(
        "select id, file_key from export_own.paper where tenant_id = $1",
        [S],
      )
    ).rows;
    const of = (id: string) => keys.find((k) => k.id === id)!.file_key;
    const flaky = new Proxy(mem, {
      get(target, prop, receiver) {
        if (prop === "get")
          return async (key: string) => {
            if (key === of("pap_p3")) read6++;
            if (failAt && key === of(`pap_p${failAt}`)) throw new Error("storage unavailable");
            return target.get(key);
          };
        const v = Reflect.get(target, prop, receiver) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    const events: Array<Record<string, unknown>> = [];
    const s = await make({
      storage: flaky,
      map: map("REF", { paper }),
      attachmentsMaxBytes: 25,
      attachmentParts: { bytes: 25 },
      ecosystemEvent: async (_tx, _name, data) => {
        events.push(data);
        return null;
      },
    });
    const jobId = await full(s);
    // Two files go into the archive, two into part 1; the run stops at the sixth.
    failAt = 6;
    expect(await code(s.run(S, jobId))).toBe("storage unavailable");
    expect(await keysOf(jobId)).toHaveLength(1);
    const reads = read6;
    failAt = 0;
    const job = await s.run(S, jobId);
    expect(read6).toBe(reads);
    expect(job).toMatchObject({ state: "completed", filesAttached: 7, filesLeftOut: 0, parts: 3 });

    const parts = await s.listParts(mine, job.archiveId!);
    expect(parts.map((p) => [p.number, p.files])).toEqual([
      [1, 2],
      [2, 2],
      [3, 1],
    ]);
    const main = await read(job);
    expect(main.out).toMatch(/^OK/);
    const manifest = JSON.parse(main.text("00 Start Here/manifest.json")) as {
      parts: Array<{ file: string; sha256: string; bytes: number }>;
    };
    expect(manifest.parts.map((p) => p.sha256)).toEqual(parts.map((p) => p.sha256));
    expect(events.at(-1)).toMatchObject({
      file_count: main.files.size + 5,
      bytes: job.bytes! + parts.reduce((n, p) => n + p.bytes, 0),
    });
    expect(main.text("00 Start Here/README.txt")).toContain("3 more ZIP file(s)");
    const list = main.text("00 Start Here/files-in-parts.csv");
    expect(list).toMatch(/1,03 Documents\/pap_p3\/Letter 3\.pdf,[0-9a-f]{64},10,application\/pdf/);

    // Each part by its own link or download; together they hold every file once.
    const stored = await keysOf(jobId);
    const names = [...main.files.keys()].filter((p) => p.startsWith("03 "));
    const dir = mkdtempSync(join(tmp, "parts-"));
    for (const [i, p] of stored.entries()) {
      const body = (await mem.get(p.storage_key)).body;
      expect(sha256Hex(body)).toBe(parts[i]!.sha256);
      writeFileSync(join(dir, `any name ${i}.zip`), body);
      for (const [at, b] of readZip(body)) {
        expect(at.startsWith(manifest.parts[i]!.file.replace(/\.zip$/, "/"))).toBe(true);
        names.push(at.slice(at.indexOf("/") + 1));
        expect(b.toString()).toMatch(/^letter \d x+$/);
      }
    }
    expect(names.sort()).toEqual(
      [1, 2, 3, 4, 5, 6, 7].map((n) => `03 Documents/pap_p${n}/Letter ${n}.pdf`),
    );
    expect((await s.download(mine, job.archiveId!, { part: 2 })).sha256).toBe(parts[1]!.sha256);
    const link = await s.createLink(mine, job.archiveId!, { part: 3 });
    expect((await s.redeem(mine, link.token)).sha256).toBe(parts[2]!.sha256);
    expect((await s.download(mine, job.archiveId!)).sha256).not.toBe(parts[0]!.sha256);
    for (const part of [0, 4, 1.5]) {
      expect(await code(s.download(mine, job.archiveId!, { part }))).toMatch(
        /archive part not found/,
      );
      expect(await code(s.createLink(mine, job.archiveId!, { part }))).toMatch(
        /archive part not found/,
      );
    }
    expect(await code(s.listParts(owner, job.archiveId!))).toMatch(/not found/);
    expect(await code(s.download(seller, job.archiveId!, { part: 1 }))).not.toBeNull();

    // The verifier in the archive finds a part under any name, and names one that is not there.
    const verify = () => {
      const r = spawnSync(
        process.execPath,
        [join(main.root, "00 Start Here", "verify", "verify-parts.mjs"), dir],
        { encoding: "utf8" },
      );
      return [r.status, r.stdout + r.stderr] as const;
    };
    expect(verify()).toEqual([0, expect.stringContaining("OK: 3 part(s) with 5 file(s)")]);
    writeFileSync(join(dir, "any name 1.zip"), "changed");
    expect(verify()).toEqual([1, expect.stringContaining("FAIL part 2 is missing")]);

    // Nothing that was staged is left, and the sweep takes the parts with the archive.
    expect((await mem.list(`tenant/${S}/export_stage/`)).keys).toEqual([]);
    await db.admin.query(
      "update export.archive set created_at = now() - interval '31 days', expires_at = now() - interval '1 day' where id = $1",
      [job.archiveId],
    );
    await s.sweep();
    for (const p of await keysOf(jobId)) {
      expect(p.dropped_at).toBeInstanceOf(Date);
      expect(await there(p.storage_key)).toBe(false);
    }
  });

  it("deletes the parts of a job that made no archive", async () => {
    const last = (
      await db.admin.query<{ file_key: string }>(
        "select file_key from export_own.paper where id = 'pap_p7'",
      )
    ).rows[0]!.file_key;
    const broken = new Proxy(mem, {
      get(target, prop, receiver) {
        if (prop === "get")
          return async (key: string) => {
            if (key === last) throw new Error("storage unavailable");
            return target.get(key);
          };
        const v = Reflect.get(target, prop, receiver) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    const s = await make({
      storage: broken,
      map: map("REF", { paper }),
      attachmentsMaxBytes: 15,
      attachmentParts: { bytes: 25 },
    });
    const jobId = await full(s);
    for (let i = 0; i < 3; i++) await code(s.run(S, jobId));
    expect((await s.get(mine, jobId)).state).toBe("failed");
    const parts = await keysOf(jobId);
    expect(parts).toHaveLength(2);
    for (const p of parts) {
      expect(p.dropped_at).toBeInstanceOf(Date);
      expect(await there(p.storage_key)).toBe(false);
    }
    expect((await mem.list(`tenant/${S}/export_stage/`)).keys).toEqual([]);
  });

  it("a part that could not be deleted then goes with a later sweep, however late", async () => {
    const file = (
      await db.admin.query<{ file_key: string }>(
        "select file_key from export_own.paper where id = 'pap_p7'",
      )
    ).rows[0]!.file_key;
    let away = true;
    const flaky = new Proxy(mem, {
      get(target, prop, receiver) {
        if (prop === "get")
          return async (key: string) => {
            if (key === file) throw new Error("storage unavailable");
            return target.get(key);
          };
        if (prop === "delete")
          return async (key: string) => {
            if (away) throw new Error("storage unavailable");
            return target.delete(key);
          };
        const v = Reflect.get(target, prop, receiver) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    const s = await make({
      storage: flaky,
      map: map("REF", { paper }),
      attachmentsMaxBytes: 15,
      attachmentParts: { bytes: 25 },
    });
    const jobId = await full(s);
    for (let i = 0; i < 3; i++) await code(s.run(S, jobId));
    expect((await s.get(mine, jobId)).state).toBe("failed");
    expect((await keysOf(jobId)).map((p) => p.dropped_at)).toEqual([null, null]);
    // Asked for long ago: it waited for its approval.
    await db.admin.query(
      "update export.export_job set created_at = now() - interval '9 days' where id = $1",
      [jobId],
    );
    away = false;
    await s.sweep();
    for (const p of await keysOf(jobId)) {
      expect(p.dropped_at).toBeInstanceOf(Date);
      expect(await there(p.storage_key)).toBe(false);
    }
  });

  it("ends a job as it began when the option is taken away, and leaves no file of a lost lease", async () => {
    const o = { map: map("REF", { paper }), attachmentsMaxBytes: 25 };
    let stop: (key: string) => Promise<void> = async () => undefined;
    const watched = new Proxy(mem, {
      get(target, prop, receiver) {
        if (prop === "put")
          return async (...a: Parameters<typeof mem.put>) => {
            const r = await target.put(...a);
            if (a[0].includes("/export/") && a[2]?.contentType === "application/zip")
              await stop(a[0]);
            return r;
          };
        const v = Reflect.get(target, prop, receiver) as unknown;
        return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
      },
    });
    const s = await make({ ...o, storage: watched, attachmentParts: { bytes: 25 } });
    const jobId = await full(s);
    let n = 0;
    let lost = "";
    // At the second part another worker takes the job over.
    stop = async (key) => {
      if (++n !== 2) return;
      lost = key;
      await db.admin.query(
        "update export.export_job set lease_until = now() + interval '1 hour', lease_token = 'other' where id = $1",
        [jobId],
      );
    };
    await code(s.run(S, jobId));
    expect(lost).not.toBe("");
    expect(await there(lost)).toBe(false);
    await db.admin.query(
      "update export.export_job set lease_until = null, lease_token = null where id = $1",
      [jobId],
    );
    const job = await (await make(o)).run(S, jobId);
    // Without the option the size of a part is the usual one: all the rest goes into the second.
    expect(job).toMatchObject({ state: "completed", filesAttached: 7, filesLeftOut: 0, parts: 2 });
  });

  it("makes the archive as before when everything fits, and without the option", async () => {
    const s = await make({ map: map("REF", { paper }), attachmentParts: {} });
    const job = await s.run(S, await full(s));
    expect(job).toMatchObject({ filesAttached: 7, filesLeftOut: 0, parts: 0 });
    const a = await read(job);
    expect([...a.files.keys()].some((p) => /parts/.test(p))).toBe(false);
    expect(a.text("00 Start Here/manifest.json")).not.toContain('"parts"');
    expect(await s.listParts(mine, job.archiveId!)).toEqual([]);
    const off = await make({ map: map("REF", { paper }), attachmentsMaxBytes: 25 });
    expect(await off.run(S, await full(off))).toMatchObject({ filesAttached: 2, filesLeftOut: 5 });
  });
});
