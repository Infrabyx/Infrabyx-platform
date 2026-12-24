// PR-FBX-913 (R1-fbx-913-plan §5) on PostgreSQL with every platform migration applied: as-of
// exports, the daily and weekly incremental chain, resumable jobs, the second ORG_OWNER with MFA
// for a full-tenant export, and single-use download links.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ExportMap } from "@infrabyx/contracts/export";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { LocalKms, SecretKey, sha256Hex } from "@infrabyx/crypto";
import { ApprovalsEngine, PgOutbox } from "@infrabyx/tenancy";
import { platformSeedModule, runSeed } from "@infrabyx/seed";
import { MemoryStorage, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { main as cli } from "../cli.js";
import { REF_EXPORT_MAP } from "../maps.js";
import type { LegalHoldStatement } from "../archive.js";
import {
  ExportService,
  kmsArchiveSigner,
  type ExportJob,
  type LegalHoldQuery,
} from "../service.js";
import { readZip } from "../zip.js";

const kms = new LocalKms();
const KEY = "local:sign:export";
let db: TestDatabase;
let svc: ExportService;
let approvals: ApprovalsEngine;
const tmp = mkdtempSync(join(tmpdir(), "ipb-export-dp2-"));

// Storage whose writes of staged parts fail while `failStage` is above zero.
const mem = new MemoryStorage();
let failStage = 0;
const storage = new Proxy(mem, {
  get(target, prop, receiver) {
    if (prop === "put")
      return async (key: string, body: Buffer, o: unknown) => {
        if (failStage > 0 && key.includes("export_stage")) {
          failStage--;
          throw new Error("storage unavailable");
        }
        return target.put(key, body, o as never);
      };
    const v = Reflect.get(target, prop, receiver) as unknown;
    return typeof v === "function" ? (v as (...a: unknown[]) => unknown).bind(target) : v;
  },
});

// REF-EXPORT-1.12 plus a dataset with an as-of column and reversal entries, as a lender's ledger has.
const MAP: ExportMap = {
  ...REF_EXPORT_MAP,
  entities: {
    ...REF_EXPORT_MAP.entities,
    ledger_line: {
      source: "export_test.ledger_line",
      id: "id",
      files: ["01 Data/ledger_line.csv", "01 Data/ledger_line.jsonl"],
      fields: ["id", "tenant_id", "amount", "posted_at", "reverses"],
      asOf: { column: "posted_at" },
      reversalOf: { column: "reverses" },
      views: [],
    },
  },
};

const ctx = (id: string, roles: string[], tenantId = "tnt_demo"): KernelContext =>
  withTenant(tenantId, roles, { principal: { id, type: "user" } });
const owner = ctx("usr_01M5XQT0PRXMKBEGFFSHNHTB01", ["ORG_OWNER"]);
const owner2 = ctx("usr_01M5XQT0PRXMKBEGFFSHNHTB02", ["ORG_OWNER"]);
const admin = ctx("usr_01M5XQT0PRXMKBEGFFSHNHTB03", ["ORG_ADMIN"]);
const admin2 = ctx("usr_01M5XQT0PRXMKBEGFFSHNHTB04", ["ORG_ADMIN"]);
const mfa = (ageSeconds = 0, ok = true) => ({
  mfa: ok,
  iat: Math.floor(Date.now() / 1000) - ageSeconds,
});
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; name?: string }) => e.code ?? e.name ?? String(e),
  );
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

const line = (id: string, amount: number, postedAt: string, reverses: string | null = null) =>
  db.admin.query(
    `insert into export_test.ledger_line (id, tenant_id, amount, posted_at, reverses)
     values ($1, 'tnt_demo', $2, $3, $4)`,
    [id, amount, postedAt, reverses],
  );
const record = (action: string) =>
  db.kernel.mutate(owner, async (tx) => {
    await db.audit.record(tx, { action, resourceType: "test", resourceId: action });
  });

/** An archive's files, and its zip written to `tmp`. */
async function archiveOf(job: ExportJob): Promise<{
  zip: string;
  files: Map<string, Buffer>;
  manifest: Record<string, unknown>;
}> {
  const key = (
    await db.admin.query<{ storage_key: string }>(
      "select storage_key from export.archive where id = $1",
      [job.archiveId],
    )
  ).rows[0]!.storage_key;
  const body = (await mem.get(key)).body;
  const zip = join(tmp, `${job.archiveId}.zip`);
  writeFileSync(zip, body);
  const files = new Map(
    [...readZip(body)].map(([p, b]) => [p.slice(p.indexOf("/") + 1), b] as const),
  );
  const manifest = JSON.parse(files.get("00 Start Here/manifest.json")!.toString("utf8")) as Record<
    string,
    unknown
  >;
  return { zip, files, manifest };
}

/** Extract archives and run the newest one's verifier over them; its output and exit code. */
function verifyFolders(zips: string[], chain: boolean): { out: string; ok: boolean } {
  const dir = mkdtempSync(join(tmp, "v-"));
  const roots = zips.map((z, i) => {
    let root = "";
    for (const [p, b] of readZip(readFileSync(z))) {
      root = p.split("/")[0]!;
      mkdirSync(join(dir, String(i), dirname(p)), { recursive: true });
      writeFileSync(join(dir, String(i), p), b);
    }
    return join(dir, String(i), root);
  });
  const verifier = join(roots[roots.length - 1]!, "00 Start Here", "verify", "verify.mjs");
  try {
    const out = execFileSync(
      process.execPath,
      [verifier, ...(chain ? ["--chain"] : []), ...roots],
      {
        encoding: "utf8",
        stdio: "pipe",
      },
    );
    return { out, ok: true };
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string };
    return { out: `${x.stdout ?? ""}${x.stderr ?? ""}`, ok: false };
  }
}

const jsonl = (b: Buffer | undefined) =>
  (b?.toString("utf8") ?? "")
    .split("\n")
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Record<string, unknown>);

beforeAll(async () => {
  db = await startPostgres();
  await runSeed({
    kernel: db.kernel,
    audit: db.audit,
    env: { APP_ENV: "test", SEED_ENABLED: true },
    product: "LD",
    profile: "demo",
    modules: [platformSeedModule],
    randomSeed: 20261211,
    runDate: new Date("2026-12-01T00:00:00Z"),
  } as never);
  await db.admin.query(`
    create schema export_test;
    create table export_test.ledger_line (
      id text primary key,
      tenant_id text not null,
      amount numeric not null,
      posted_at timestamptz not null,
      reverses text
    );
    comment on column export_test.ledger_line.amount is 'dataclass:CONFIDENTIAL';
    alter table export_test.ledger_line enable row level security;
    alter table export_test.ledger_line force row level security;
    create policy ledger_line_tenant on export_test.ledger_line for all
      using (tenant_id = current_setting('app.tenant_id', true));
    grant usage on schema export_test to public;
    grant select on export_test.ledger_line to public;
  `);
  approvals = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "REF" });
  svc = new ExportService({
    approvals,
    kernel: db.kernel,
    audit: db.audit,
    storage,
    product: "REF",
    release: "0.1.0",
    map: MAP,
    signer: await kmsArchiveSigner(kms, KEY),
    pseudonymKey: new SecretKey("test:pseudonym", "hmac-sha-256", new Uint8Array(32).fill(7)),
    outbox: new PgOutbox(),
    ecosystemEvent: async () => null,
  });
});

afterAll(async () => {
  await db?.end();
  rmSync(tmp, { recursive: true, force: true });
});

describe("as-of exports (PR-FBX-913 §3.1)", () => {
  it("an audit pack as of a past instant holds the trail up to it, and verifies", async () => {
    await record("test.before.cut");
    await sleep(50);
    const asOf = new Date();
    await sleep(50);
    await record("test.after.cut");
    const job = await svc.run(
      "tnt_demo",
      (await svc.request(owner, { scope: { type: "AUDIT_PACK" }, asOf })).id,
    );
    expect(job).toMatchObject({ state: "completed", asOf });
    const { zip, files, manifest } = await archiveOf(job);
    expect(manifest.as_of).toBe(asOf.toISOString());
    expect(Date.parse(manifest.snapshot_at as string)).toBeGreaterThan(asOf.getTime());
    const trail = [...files.entries()]
      .filter(([p]) => p.startsWith("02 Audit Trail/"))
      .flatMap(([, b]) => jsonl(b));
    const actions = trail.map((e) => e.action);
    expect(actions).toContain("test.before.cut");
    expect(actions).not.toContain("test.after.cut");
    expect(trail.every((e) => Date.parse(e.occurred_at as string) <= asOf.getTime())).toBe(true);
    expect(verifyFolders([zip], false)).toMatchObject({ ok: true });
  });

  it("refuses an instant in the future or before the earliest audit event (IPB-EXP-007)", async () => {
    const scope = { type: "AUDIT_PACK" };
    expect(await code(svc.request(owner, { scope, asOf: new Date(Date.now() + 3_600_000) }))).toBe(
      "IPB-EXP-007",
    );
    expect(await code(svc.request(owner, { scope, asOf: new Date("2000-01-01T00:00:00Z") }))).toBe(
      "IPB-EXP-007",
    );
  });

  it("refuses a past instant over a dataset that changes in place, naming it", async () => {
    await sleep(100);
    const asOf = new Date(Date.now() - 50);
    const scope = { type: "DATASET", ref: "membership" };
    const e = await svc.request(owner, { scope, asOf }).then(
      () => null,
      (x: { code?: string; meta?: Record<string, unknown> }) => x,
    );
    expect(e).toMatchObject({
      code: "IPB-EXP-007",
      meta: { dataset: "membership", reason: "export_as_of_not_cuttable" },
    });
  });
});

describe("the incremental chain (PR-FBX-913 §3.2)", () => {
  const scope = { type: "DATASET", ref: "audit_event,ledger_line,tenant" };
  const zips: string[] = [];

  it("an incremental without a predecessor is refused (IPB-EXP-008)", async () => {
    expect(await code(svc.request(owner, { scope, kind: "DAILY" }))).toBe("IPB-EXP-008");
  });

  it("FULL, then DAILY and WEEKLY archives hold what changed, reversals apart, and chain", async () => {
    const hourAgo = new Date(Date.now() - 3_600_000).toISOString();
    await line("ll_1", 100, hourAgo);
    await line("ll_2", 200, hourAgo);
    const full = await svc.run("tnt_demo", (await svc.request(owner, { scope })).id);
    expect(full.state).toBe("completed");
    const a = await archiveOf(full);
    expect(a.manifest).toMatchObject({ kind: "FULL", chain_seq: 0, since: null });
    expect(jsonl(a.files.get("01 Data/ledger_line.jsonl"))).toHaveLength(2);
    zips.push(a.zip);

    await sleep(20);
    await line("ll_3", 300, new Date().toISOString());
    await line("ll_4", -100, new Date().toISOString(), "ll_1");
    await record("test.daily.entry");
    const daily = await svc.run(
      "tnt_demo",
      (await svc.request(owner, { scope, kind: "DAILY" })).id,
    );
    expect(daily.state).toBe("completed");
    const b = await archiveOf(daily);
    expect(b.manifest).toMatchObject({
      archive_standard_version: "1.1",
      kind: "DAILY",
      chain_seq: 1,
      since: a.manifest.as_of,
      predecessor_archive_id: full.archiveId,
      predecessor_pack_sha256: a.manifest.pack_sha256,
      window_overlap_seconds: 600,
    });
    // Added rows under changes/, the reversal under reversals/; the in-place tenant whole.
    expect(jsonl(b.files.get("changes/ledger_line.jsonl")).map((r) => r.id)).toEqual(["ll_3"]);
    expect(jsonl(b.files.get("reversals/ledger_line.jsonl")).map((r) => r.id)).toEqual(["ll_4"]);
    expect(b.files.has("01 Data/ledger_line.jsonl")).toBe(false);
    expect(jsonl(b.files.get("01 Data/tenant.jsonl"))).toHaveLength(1);
    expect(b.manifest.control_totals).toMatchObject({
      "changes.ledger_line": 1,
      "reversals.ledger_line": 1,
    });
    // The window's audit entries only.
    const trail = [...b.files.entries()]
      .filter(([p]) => p.startsWith("02 Audit Trail/"))
      .flatMap(([, x]) => jsonl(x));
    expect(trail.map((e) => e.action)).toContain("test.daily.entry");
    // No entry of the FULL archive's trail again: the window starts after its per-lane heads.
    const fullHashes = new Set(
      [...a.files.entries()]
        .filter(([p]) => p.startsWith("02 Audit Trail/"))
        .flatMap(([, x]) => jsonl(x))
        .map((e) => e.entry_hash),
    );
    expect(fullHashes.size).toBeGreaterThan(0);
    expect(trail.filter((e) => fullHashes.has(e.entry_hash))).toEqual([]);
    zips.push(b.zip);

    await sleep(20);
    await line("ll_5", 500, new Date().toISOString());
    const weekly = await svc.run(
      "tnt_demo",
      (await svc.request(owner, { scope, kind: "WEEKLY" })).id,
    );
    const c = await archiveOf(weekly);
    expect(c.manifest).toMatchObject({ kind: "WEEKLY", chain_seq: 2, since: b.manifest.as_of });
    zips.push(c.zip);

    const ok = verifyFolders(zips, true);
    expect(ok.out).toMatch(/^OK: a chain of 3 archives/);
    expect(cli(["verify", "--chain", ...zips])).toBe(0);
  });

  it("a gap, a wrong order or a changed count breaks the chain, with its reason", async () => {
    const [a, b, c] = zips as [string, string, string];
    const gap = verifyFolders([a, c], true);
    expect(gap.ok).toBe(false);
    expect(gap.out).toMatch(/export_chain_broken/);
    const order = verifyFolders([b, a, c], true);
    expect(order.ok).toBe(false);
    expect(order.out).toMatch(/does not start with a FULL archive \(export_chain_broken\)/);
    expect(cli(["verify", "--chain", a, c])).toBe(1);
    // A changes/ file with a row removed no longer matches its signed control total.
    const dir = mkdtempSync(join(tmp, "t-"));
    let root = "";
    for (const [p, x] of readZip(readFileSync(b))) {
      root = p.split("/")[0]!;
      mkdirSync(join(dir, dirname(p)), { recursive: true });
      writeFileSync(join(dir, p), x);
    }
    writeFileSync(join(dir, root, "changes", "ledger_line.jsonl"), "");
    let out = "";
    try {
      execFileSync(process.execPath, [join(dir, root, "00 Start Here", "verify", "verify.mjs")], {
        encoding: "utf8",
        stdio: "pipe",
      });
    } catch (e) {
      const x = e as { stdout?: string; stderr?: string };
      out = `${x.stdout ?? ""}${x.stderr ?? ""}`;
    }
    expect(out).toMatch(/export_control_total_mismatch/);
  });
});

describe("the product's legal holds (OperationsHub PR-OH-24 of 23 Dec)", () => {
  const pack = async (legalHolds?: (q: LegalHoldQuery) => Promise<LegalHoldStatement | null>) => {
    const { approvals: _a, ...opts } = (
      svc as unknown as { o: ConstructorParameters<typeof ExportService>[0] }
    ).o;
    const s = new ExportService({ ...opts, ...(legalHolds ? { legalHolds } : {}) });
    const job = await s.request(owner, {
      scope: { type: "DATASET", ref: "tenant,membership" },
    });
    return { s, job };
  };
  const readmeOf = async (job: ExportJob) =>
    (await archiveOf(job)).files.get("00 Start Here/README.txt")!.toString("utf8");

  it("asks once per archive, by tenant and dataset, and writes the answer", async () => {
    const asked: LegalHoldQuery[] = [];
    const { s, job } = await pack(async (q) => {
      asked.push(q);
      return { datasets: ["membership"] };
    });
    const done = await s.run("tnt_demo", job.id);
    expect(asked).toEqual([{ tenantId: "tnt_demo", datasets: ["membership", "tenant"] }]);
    expect(await readmeOf(done)).toContain("under legal hold: membership.");
  });

  it("claims nothing when the product gives no function, or answers null", async () => {
    for (const f of [undefined, async () => null]) {
      const { s, job } = await pack(f);
      expect(await readmeOf(await s.run("tnt_demo", job.id))).toContain("has not confirmed");
    }
  });

  it("makes no archive while the answer cannot be had, and asks again on the retry", async () => {
    let down = true;
    const { s, job } = await pack(async () => {
      if (down) throw new Error("holds register unavailable");
      return { datasets: [] };
    });
    await expect(s.run("tnt_demo", job.id)).rejects.toThrow();
    expect((await s.get(owner, job.id)).archiveId).toBeNull();
    down = false;
    expect(await readmeOf(await s.run("tnt_demo", job.id))).toContain(
      "No record in this archive is under legal hold",
    );
  });

  it("packages again a job that an earlier version packaged without asking", async () => {
    // The signer is down, so the job stops with its package staged.
    const { approvals: _a, ...opts } = (
      svc as unknown as { o: ConstructorParameters<typeof ExportService>[0] }
    ).o;
    const down = new ExportService({
      ...opts,
      signer: {
        ...opts.signer,
        sign: async () => {
          throw new Error("signer unavailable");
        },
      },
    });
    const job = await down.request(owner, { scope: { type: "DATASET", ref: "tenant" } });
    await code(down.run("tnt_demo", job.id));
    // As the earlier version staged it: no record that the product was asked.
    const key = (
      await db.admin.query<{ stage_key: string }>(
        "select stage_key from export.job_part where job_id = $1 and step = 'package'",
        [job.id],
      )
    ).rows[0]!.stage_key;
    const staged = JSON.parse(Buffer.from((await mem.get(key)).body).toString("utf8")) as Record<
      string,
      unknown
    >;
    expect(staged.holdsAsked).toBe(true);
    delete staged.holdsAsked;
    await mem.put(key, Buffer.from(JSON.stringify(staged)), {
      bucketClass: "CONFIDENTIAL",
      contentType: "application/json",
    } as never);
    const up = new ExportService({
      ...opts,
      legalHolds: async () => ({ datasets: ["tenant"] }),
    });
    const done = await up.run("tnt_demo", job.id);
    const { files, zip } = await archiveOf(done);
    expect(files.get("00 Start Here/README.txt")!.toString("utf8")).toContain(
      "under legal hold: tenant.",
    );
    expect(verifyFolders([zip], false).ok).toBe(true);
  });

  it("counts an answer that never comes as a failed attempt", async () => {
    const { approvals: _a, ...opts } = (
      svc as unknown as { o: ConstructorParameters<typeof ExportService>[0] }
    ).o;
    const s = new ExportService({
      ...opts,
      legalHolds: () => new Promise(() => undefined),
      legalHoldTimeoutMs: 50,
    });
    const job = await s.request(owner, { scope: { type: "DATASET", ref: "tenant" } });
    for (let i = 0; i < 3; i++) await code(s.run("tnt_demo", job.id));
    expect(await s.get(owner, job.id)).toMatchObject({ state: "failed", failedStep: "package" });
  }, 20_000);
});

describe("resumable jobs (PR-FBX-913 §3.3)", () => {
  it("a part that fails is retried from where the job stopped", async () => {
    const job = await svc.request(owner, { scope: { type: "DATASET", ref: "tenant,ledger_line" } });
    failStage = 3; // the snapshot stages ledger_line, then tenant, then its head: all fail once each
    expect(await code(svc.run("tnt_demo", job.id))).toBe("Error");
    expect((await svc.get(owner, job.id)).state).toBe("snapshot");
    failStage = 0;
    const done = await svc.run("tnt_demo", job.id);
    expect(done.state).toBe("completed");
    const parts = await db.admin.query<{ step: string; dataset: string; attempts: number }>(
      "select step, dataset, attempts from export.job_part where job_id = $1 order by step, dataset",
      [job.id],
    );
    expect(
      parts.rows.find((p) => p.step === "snapshot" && p.dataset === "ledger_line")?.attempts,
    ).toBe(2);
    expect(parts.rows.filter((p) => p.step === "render").every((p) => p.attempts === 1)).toBe(true);
    // Staged parts are deleted once the archive is delivered.
    expect((await mem.list("tenant/tnt_demo/export_stage/")).keys).toEqual([]);
  });

  it("a crashed worker's job is taken over once its lease lapses", async () => {
    const job = await svc.request(owner, { scope: { type: "DATASET", ref: "tenant" } });
    failStage = 1;
    await code(svc.run("tnt_demo", job.id));
    // A worker that died holds its lease; the sweep takes the job back when it lapses.
    await db.admin.query(
      "update export.export_job set lease_until = now() + interval '10 minutes' where id = $1",
      [job.id],
    );
    const enqueued: string[] = [];
    const { approvals: _a, ...opts } = (
      svc as unknown as { o: ConstructorParameters<typeof ExportService>[0] }
    ).o;
    const s2 = new ExportService({
      ...opts,
      enqueue: async (_t, id) => {
        enqueued.push(id);
      },
    });
    await s2.sweep();
    expect(enqueued).not.toContain(job.id);
    await db.admin.query(
      "update export.export_job set lease_until = now() - interval '1 second' where id = $1",
      [job.id],
    );
    await s2.sweep();
    expect(enqueued).toContain(job.id);
    expect((await svc.run("tnt_demo", job.id)).state).toBe("completed");
  });

  it("a worker whose lease was taken over writes nothing more and leaves the job to the new holder", async () => {
    const job = await svc.request(owner, { scope: { type: "DATASET", ref: "tenant" } });
    const orig = mem.put.bind(mem);
    let stolen = false;
    (mem as unknown as { put: typeof mem.put }).put = async (k, b, o) => {
      // While rendering, another worker takes the job over.
      if (!stolen && k.includes("export_stage")) {
        const st = await db.admin.query<{ state: string }>(
          "select state from export.export_job where id = $1",
          [job.id],
        );
        if (st.rows[0]!.state === "render") {
          stolen = true;
          await db.admin.query(
            "update export.export_job set lease_token = 'thief', lease_until = now() + interval '10 minutes' where id = $1",
            [job.id],
          );
        }
      }
      return orig(k, b, o);
    };
    try {
      const r = await svc.run("tnt_demo", job.id);
      expect(stolen).toBe(true);
      expect(r.state).toBe("render");
    } finally {
      (mem as unknown as { put: typeof mem.put }).put = orig;
    }
    const render = await db.admin.query(
      "select 1 from export.job_part where job_id = $1 and step = 'render'",
      [job.id],
    );
    expect(render.rowCount).toBe(0);
    // While the thief holds it, nobody else runs it; once its lease lapses the job completes.
    expect((await svc.run("tnt_demo", job.id)).state).toBe("render");
    await db.admin.query(
      "update export.export_job set lease_until = now() - interval '1 second' where id = $1",
      [job.id],
    );
    expect((await svc.run("tnt_demo", job.id)).state).toBe("completed");
  });

  it("a job whose approval is approved but not yet executed (a delay) waits", async () => {
    const s = await svc.submit(admin, { scope: { type: "DATASET", ref: "tenant" } });
    await db.admin.query("update tenancy.approval_request set state = 'approved' where id = $1", [
      s.approvalId,
    ]);
    expect((await svc.run("tnt_demo", s.jobId)).state).toBe("requested");
    await svc.cancel(admin, s.jobId);
  });

  it("a part failing three times fails the job with IPB-EXP-009, naming the dataset and step", async () => {
    const fresh = await svc.request(owner, { scope: { type: "DATASET", ref: "tenant" } });
    // The snapshot stages two parts (`tenant` and its head); the render part of `tenant` then
    // fails three times.
    let fails = 0;
    const orig = mem.put.bind(mem);
    let calls = 0;
    (mem as unknown as { put: typeof mem.put }).put = async (k, b, o) => {
      if (k.includes("export_stage") && ++calls > 2 && fails < 3) {
        fails++;
        throw new Error("storage unavailable");
      }
      return orig(k, b, o);
    };
    try {
      for (let i = 0; i < 3; i++) await code(svc.run("tnt_demo", fresh.id));
    } finally {
      (mem as unknown as { put: typeof mem.put }).put = orig;
    }
    expect(await svc.get(owner, fresh.id)).toMatchObject({
      state: "failed",
      errorCode: "IPB-EXP-009",
      failedDataset: "tenant",
      failedStep: "render",
    });
    // A failed job does not run again.
    expect((await svc.run("tnt_demo", fresh.id)).state).toBe("failed");
  });

  it("a requester cancels before the snapshot; an approved job not started in 24 hours expires", async () => {
    const s = await svc.submit(admin, { scope: { type: "DATASET", ref: "tenant" } });
    expect(await code(svc.cancel(admin2, s.jobId))).toBe("IPB-EXP-005");
    expect((await svc.cancel(admin, s.jobId)).state).toBe("cancelled");
    const ap = await db.admin.query<{ state: string }>(
      "select state from tenancy.approval_request where id = $1",
      [s.approvalId],
    );
    expect(ap.rows[0]!.state).toBe("cancelled");
    expect((await svc.run("tnt_demo", s.jobId)).state).toBe("cancelled");

    const t = await svc.submit(admin, { scope: { type: "DATASET", ref: "tenant" } });
    await svc.decide(owner, t.approvalId, "approve");
    await db.admin.query(
      "update export.export_job set start_by = now() - interval '1 second', created_at = now() - interval '25 hours' where id = $1",
      [t.jobId],
    );
    expect((await svc.sweep()).expired).toBeGreaterThanOrEqual(1);
    expect((await svc.get(admin, t.jobId)).state).toBe("expired");
    expect(await code(svc.cancel(admin, t.jobId))).toBe("IPB-EXP-002");
  });
});

describe("full-tenant exports need a second ORG_OWNER with MFA (PR-FBX-913 decision 4)", () => {
  it("is never requested directly, nor as a DATASET scope naming every dataset", async () => {
    expect(await code(svc.request(owner, { scope: { type: "FULL_TENANT" } }))).toBe("IPB-EXP-010");
    const all = Object.keys(MAP.entities).join(",");
    expect(await code(svc.request(owner, { scope: { type: "DATASET", ref: all } }))).toBe(
      "IPB-EXP-010",
    );
  });

  it("the maker never approves it, and an approver without a fresh MFA step-up is refused", async () => {
    const { approvalId, jobId } = await svc.submit(owner, { scope: { type: "FULL_TENANT" } });
    expect(await code(svc.decide(owner, approvalId, "approve", mfa()))).toBe("IPB-EXP-011");
    expect(await code(svc.decide(owner2, approvalId, "approve"))).toBe("IPB-EXP-010");
    expect(await code(svc.decide(owner2, approvalId, "approve", mfa(301)))).toBe("IPB-EXP-010");
    expect(await code(svc.decide(owner2, approvalId, "approve", mfa(0, false)))).toBe(
      "IPB-EXP-010",
    );
    expect(await code(svc.decide(admin, approvalId, "approve", mfa()))).toBe("IPB-EXP-005");
    // The approvals engine directly, without the step-up: the executor refuses and rolls back.
    expect(await code(approvals.decide(owner2, approvalId, "approve"))).toBe("IPB-EXP-010");
    const st = await db.admin.query<{ state: string }>(
      "select state from tenancy.approval_request where id = $1",
      [approvalId],
    );
    expect(st.rows[0]!.state).toBe("pending");
    expect((await svc.get(owner, jobId)).state).toBe("requested");
    const ok = await svc.decide(owner2, approvalId, "approve", mfa(10));
    expect(ok.state).toBe("approved");
    const steps = await db.admin.query<{ checker_id: string }>(
      "select checker_id from export.approval_step_up where approval_id = $1",
      [approvalId],
    );
    expect(steps.rows).toEqual([{ checker_id: owner2.principal.id }]);
  });

  it("an ORG_ADMIN's request naming every dataset is a full-tenant one", async () => {
    const all = Object.keys(MAP.entities).join(",");
    const { approvalId, jobId } = await svc.submit(admin, { scope: { type: "DATASET", ref: all } });
    expect(await code(svc.decide(owner, approvalId, "approve"))).toBe("IPB-EXP-010");
    expect(await code(approvals.decide(owner, approvalId, "approve"))).toBe("IPB-EXP-010");
    expect((await svc.decide(owner, approvalId, "approve", mfa())).state).toBe("approved");
    await svc.cancel(owner, jobId);
  });

  it("an approver's auth_time is preferred to the token's iat", async () => {
    const { approvalId, jobId } = await svc.submit(owner, { scope: { type: "FULL_TENANT" } });
    const stale = {
      mfa: true,
      iat: Math.floor(Date.now() / 1000),
      authTime: Math.floor(Date.now() / 1000) - 900,
    };
    expect(await code(svc.decide(owner2, approvalId, "approve", stale))).toBe("IPB-EXP-010");
    await svc.cancel(owner, jobId);
  });

  it("an ORG_ADMIN's full-tenant request is checked the same way; a rejection ends the job", async () => {
    const { approvalId, jobId } = await svc.submit(admin, { scope: { type: "FULL_TENANT" } });
    expect(await code(svc.decide(owner, approvalId, "approve"))).toBe("IPB-EXP-010");
    expect((await svc.decide(owner, approvalId, "reject", undefined, "not now")).state).toBe(
      "rejected",
    );
    expect((await svc.get(admin, jobId)).state).toBe("rejected");
  });
});

describe("PR-LD-21 the only member of a personal workspace exports everything alone", () => {
  const T = "tnt_solo";
  const solo = ctx("usr_01M5XQT0PRXMKBEGFFSHNHTB11", ["ORG_OWNER"], T);
  const second = "usr_01M5XQT0PRXMKBEGFFSHNHTB12";
  const all = { scope: { type: "FULL_TENANT" } } as const;
  let personal = true;
  let mailDown = false;
  const told: unknown[] = [];
  let alone: ExportService;
  const refusal = (p: Promise<unknown>) =>
    p.then(
      () => null,
      (e: { code?: string; meta?: { reason?: string } }) => `${e.code} ${e.meta?.reason}`,
    );

  beforeAll(async () => {
    await db.admin.query(
      "insert into tenancy.tenant (id, product, name) values ($1, 'LD', 'One person')",
      [T],
    );
    for (const id of [solo.principal.id, second])
      await db.admin.query("insert into tenancy.user (id, idp_subject) values ($1, $1)", [id]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, '{ORG_OWNER}')",
      [T, solo.principal.id],
    );
    alone = new ExportService({
      kernel: db.kernel,
      audit: db.audit,
      storage,
      product: "REF",
      release: "0.1.0",
      map: MAP,
      signer: await kmsArchiveSigner(kms, KEY),
      pseudonymKey: new SecretKey("test:pseudonym", "hmac-sha-256", new Uint8Array(32).fill(7)),
      personalWorkspace: {
        is: (t) => t === T && personal,
        tell: async (_tx, notice) => {
          if (mailDown) throw new Error("no notice can be recorded");
          told.push(notice);
        },
      },
    });
  });

  it("with a fresh MFA step-up the job runs, and the ledger says why one person was enough", async () => {
    const job = await alone.run(T, (await alone.request(solo, all, mfa(10))).id);
    expect(job.state).toBe("completed");
    const { files } = await archiveOf(job);
    expect(files.size).toBeGreaterThan(5);
    const row = await db.admin.query<{ action: string; actor_id: string }>(
      `select action, actor_id from audit.ledger
        where tenant_id = $1 and resource_id = $2 and actor_type = 'user' order by seq`,
      [T, job.id],
    );
    expect(row.rows).toEqual([
      { action: "export.job.request", actor_id: solo.principal.id },
      { action: "export.job.sole_member", actor_id: solo.principal.id },
    ]);
  });

  it("the person is told of each such export; without the notice there is no export", async () => {
    told.length = 0;
    const job = await alone.request(solo, all, mfa());
    expect(told).toEqual([
      {
        jobId: job.id,
        userId: solo.principal.id,
        requestedAt: expect.stringMatching(/^\d{4}-\d\d-\d\dT.*Z$/),
      },
    ]);
    // A part of the data is no such export.
    await alone.request(solo, { scope: { type: "DATASET", ref: "tenant" } });
    expect(told).toHaveLength(1);
    const jobs = async () =>
      (await db.admin.query("select 1 from export.export_job where tenant_id = $1", [T])).rows
        .length;
    const before = await jobs();
    mailDown = true;
    await expect(alone.request(solo, all, mfa())).rejects.toThrow("no notice can be recorded");
    mailDown = false;
    expect(await jobs()).toBe(before);
  });

  it("without the step-up, or with an old one, only the step-up is asked for", async () => {
    const need = "IPB-EXP-010 export_step_up_required";
    expect(await refusal(alone.request(solo, all))).toBe(need);
    expect(await refusal(alone.request(solo, all, mfa(301)))).toBe(need);
    expect(await refusal(alone.request(solo, all, mfa(0, false)))).toBe(need);
    expect(await refusal(alone.request(solo, all, { ...mfa(), authTime: 1 }))).toBe(need);
  });

  it("two people are needed when the product does not name the workspace, or does not say", async () => {
    const need = "IPB-EXP-010 export_second_approver_required";
    personal = false;
    expect(await refusal(alone.request(solo, all, mfa()))).toBe(need);
    personal = true;
    expect(await refusal(svc.request(solo, all, mfa()))).toBe(need);
  });

  it("two people are needed as soon as there is a second member, whatever their account's state", async () => {
    const need = "IPB-EXP-010 export_second_approver_required";
    await db.admin.query("update tenancy.user set status = 'disabled' where id = $1", [second]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, '{}')",
      [T, second],
    );
    expect(await refusal(alone.request(solo, all, mfa()))).toBe(need);
    await db.admin.query("delete from tenancy.membership where tenant_id = $1 and user_id = $2", [
      T,
      second,
    ]);
    // The token's role is not enough: the platform's own table must say so too.
    await db.admin.query("update tenancy.membership set roles = '{}' where tenant_id = $1", [T]);
    expect(await refusal(alone.request(solo, all, mfa()))).toBe(need);
    const other = ctx(second, ["ORG_OWNER"], T);
    expect(await refusal(alone.request(other, all, mfa()))).toBe(need);
  });
});

describe("single-use download links and confirmation (PR-FBX-913 decision 5)", () => {
  let job: ExportJob;

  it("the requester's first download confirms the job", async () => {
    job = await svc.run(
      "tnt_demo",
      (await svc.request(owner, { scope: { type: "DATASET", ref: "tenant" } })).id,
    );
    expect(job.state).toBe("completed");
    await svc.download(owner2, job.archiveId!);
    expect((await svc.get(owner, job.id)).state).toBe("completed");
    await svc.download(owner, job.archiveId!);
    const c = await svc.get(owner, job.id);
    expect(c.state).toBe("confirmed");
    expect(c.confirmedAt).toBeInstanceOf(Date);
  });

  it("a link works once, is stored only as its hash, and is ledgered", async () => {
    const link = await svc.createLink(owner, job.archiveId!);
    expect(link.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(Date.parse(link.expiresAt) - Date.now()).toBeLessThanOrEqual(7 * 86_400_000);
    const row = await db.admin.query<Record<string, unknown>>(
      "select * from export.download_link where id = $1",
      [link.linkId],
    );
    expect(row.rows[0]!.token_sha256).toBe(sha256Hex(link.token));
    expect(JSON.stringify(row.rows[0])).not.toContain(link.token);
    const got = await svc.redeem(owner2, link.token);
    expect(got.url).toMatch(/^memory:/);
    expect(await code(svc.redeem(owner2, link.token))).toBe("IPB-EXP-012");
    const ledger = await db.admin.query<{ action: string }>(
      "select action from audit.ledger where resource_id like $1 and action like 'export.link.%' order by seq",
      [`${link.linkId}%`],
    );
    expect(ledger.rows.map((r) => r.action)).toEqual(["export.link.create", "export.link.redeem"]);
  });

  it("an expired link, an unknown token and another tenant's user are refused", async () => {
    const link = await svc.createLink(owner, job.archiveId!);
    const other = ctx("usr_01M5XQT0PRXMKBEGFFSHNHTB09", ["ORG_OWNER"], "tnt_sandbox");
    expect(await code(svc.redeem(other, link.token))).toMatch(/NotFound|IPB-API-404/);
    expect(await code(svc.redeem(owner, "x".repeat(43)))).toMatch(/NotFound|IPB-API-404/);
    await db.admin.query(
      "update export.download_link set expires_at = now() - interval '1 second' where id = $1",
      [link.linkId],
    );
    expect(await code(svc.redeem(owner, link.token))).toBe("IPB-EXP-012");
    expect(readdirSync(tmp).length).toBeGreaterThan(0);
  });
});
