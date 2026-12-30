// PR-FBX-903 (R1-fbx-903-904-plan; owner answer #269, R1-D-441) on PostgreSQL with every platform
// migration applied: restricted folders asked for by a holder of the class, approved by another
// person and sealed under a fresh KMS-wrapped key; the key released once, to the requester, after
// another person approves; storage targets made ACTIVE only after residency and a canary write;
// delivery to a tenant archive and, only through a person's approved request, to a regulatory
// submission target; and the tenant's archive retention.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { LocalKms, SecretKey, localTenantKeyId, sha256Hex } from "@infrabyx/crypto";
import { ApprovalsEngine, PgOutbox } from "@infrabyx/tenancy";
import { platformSeedModule, runSeed } from "@infrabyx/seed";
import {
  FakeStorageTarget,
  MemoryStorage,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import { REF_EXPORT_MAP } from "../maps.js";
import { defineFolderProfile } from "../profiles.js";
import {
  ExportService,
  kmsArchiveSigner,
  type ExportJob,
  type ExportServiceOptions,
} from "../service.js";
import { readZip } from "../zip.js";

const kms = new LocalKms();
const storage = new MemoryStorage();
const tmp = mkdtempSync(join(tmpdir(), "ipb-export-restricted-"));
let db: TestDatabase;
let svc: ExportService;
let retentionDays = 30;
const targets = new Map<string, FakeStorageTarget>();
let nextTarget: FakeStorageTarget = new FakeStorageTarget();

const PROFILE = defineFolderProfile({
  id: "reference_restricted_v1",
  folders: [{ name: "01 Data" }, { name: "07 People", restricted: "hr" }],
  datasets: { membership: "07 People" },
});
const SCOPE = { type: "DATASET", ref: "membership,tenant" };

const ctx = (id: string, roles: string[], type = "user"): KernelContext =>
  withTenant("tnt_demo", roles, { principal: { id, type } } as never);
const hrOwner = ctx("usr_01M5XQT0PRXMKBEGFFSHNHTC01", ["ORG_OWNER", "FN:EXPORT_RESTRICTED_HR"]);
const owner2 = ctx("usr_01M5XQT0PRXMKBEGFFSHNHTC02", ["ORG_OWNER"]);
const hrHolder = ctx("usr_01M5XQT0PRXMKBEGFFSHNHTC03", ["FN:EXPORT_RESTRICTED_HR"]);
const plainOwner = ctx("usr_01M5XQT0PRXMKBEGFFSHNHTC04", ["ORG_OWNER"]);
const agent = ctx(
  "agt_01M5XQT0PRXMKBEGFFSHNHTC05",
  ["ORG_OWNER", "FN:EXPORT_RESTRICTED_HR"],
  "agent",
);

const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; name?: string }) => e.code ?? e.name ?? String(e),
  );

async function archiveOf(job: ExportJob): Promise<{ body: Buffer; files: Map<string, Buffer> }> {
  const key = (
    await db.admin.query<{ storage_key: string }>(
      "select storage_key from export.archive where id = $1",
      [job.archiveId],
    )
  ).rows[0]!.storage_key;
  const body = Buffer.from((await storage.get(key)).body);
  const files = new Map(
    [...readZip(body)].map(([p, b]) => [p.slice(p.indexOf("/") + 1), b] as const),
  );
  return { body, files };
}

/** Extract an archive and run its verifier with `args`; its output and whether it passed. */
function verify(body: Buffer, args: string[]): { out: string; ok: boolean } {
  const dir = mkdtempSync(join(tmp, "v-"));
  let root = "";
  for (const [p, b] of readZip(body)) {
    root = p.split("/")[0]!;
    mkdirSync(join(dir, dirname(p)), { recursive: true });
    writeFileSync(join(dir, p), b);
  }
  const verifier = join(dir, root, "00 Start Here", "verify", "verify.mjs");
  try {
    const out = execFileSync(process.execPath, [verifier, ...args, join(dir, root)], {
      encoding: "utf8",
      stdio: "pipe",
    });
    return { out, ok: true };
  } catch (e) {
    const x = e as { stdout?: string; stderr?: string };
    return { out: `${x.stdout ?? ""}${x.stderr ?? ""}`, ok: false };
  }
}

beforeAll(async () => {
  db = await startPostgres();
  await runSeed({
    kernel: db.kernel,
    audit: db.audit,
    env: { APP_ENV: "test", SEED_ENABLED: true },
    product: "LD",
    profile: "demo",
    modules: [platformSeedModule],
    randomSeed: 20261214,
    runDate: new Date("2026-12-01T00:00:00Z"),
  } as never);
  const approvals = new ApprovalsEngine({ kernel: db.kernel, audit: db.audit, product: "REF" });
  svc = new ExportService({
    approvals,
    kernel: db.kernel,
    audit: db.audit,
    storage,
    product: "REF",
    release: "0.1.0",
    map: REF_EXPORT_MAP,
    signer: await kmsArchiveSigner(kms, "local:sign:export"),
    pseudonymKey: new SecretKey("test:pseudonym", "hmac-sha-256", new Uint8Array(32).fill(7)),
    outbox: new PgOutbox(),
    ecosystemEvent: async () => null,
    profile: PROFILE,
    kms,
    restrictedKeyId: async (t, c) => {
      expect(c.tenantId).toBe(t);
      return localTenantKeyId(t);
    },
    storageTargets: (t) => {
      let port = targets.get(t.id);
      if (!port) {
        port = nextTarget;
        targets.set(t.id, port);
      }
      return port;
    },
    archiveRetentionDays: () => retentionDays,
  });
});

afterAll(async () => {
  await db?.end();
  rmSync(tmp, { recursive: true, force: true });
});

let restricted: ExportJob;

it("a tenant's own key has to be named, or a restricted folder would lie under ours", () => {
  const { restrictedKeyId: _, ...o } = (svc as unknown as { o: ExportServiceOptions }).o;
  expect(() => new ExportService({ ...o, keyGate: async () => {} })).toThrow(/restrictedKeyId/);
});

describe("restricted folders (PR-FBX-903 decision 2)", () => {
  it("are never exported directly, and only by a holder of the class", async () => {
    expect(await code(svc.request(hrOwner, { scope: SCOPE, restricted: ["hr"] }))).toBe(
      "IPB-EXP-001",
    );
    expect(await code(svc.submit(plainOwner, { scope: SCOPE, restricted: ["hr"] }))).toBe(
      "IPB-EXP-001",
    );
    expect(await code(svc.submit(hrOwner, { scope: SCOPE, restricted: ["legal"] }))).toBe(
      "IPB-EXP-001",
    );
    expect(
      await code(svc.submit(hrOwner, { scope: SCOPE, restricted: ["hr"], kind: "DAILY" })),
    ).toBe("IPB-EXP-002");
  });

  it("another holder approves, never the maker; the folder is sealed in the archive", async () => {
    const { approvalId, jobId } = await svc.submit(hrOwner, { scope: SCOPE, restricted: ["hr"] });
    expect(await code(svc.decide(hrOwner, approvalId, "approve"))).toBe("IPB-EXP-001");
    expect(await code(svc.decide(agent, approvalId, "approve"))).not.toBeNull();
    await svc.decide(hrHolder, approvalId, "approve");
    restricted = await svc.run("tnt_demo", jobId);
    expect(restricted).toMatchObject({ state: "completed", restrictedClasses: ["hr"] });
    const { files } = await archiveOf(restricted);
    expect(files.has("07 People/restricted-hr.zip.enc")).toBe(true);
    expect([...files.keys()].some((p) => p.startsWith("07 People/membership"))).toBe(false);
    const manifest = JSON.parse(files.get("00 Start Here/manifest.json")!.toString("utf8")) as {
      folder_profile: string;
      restricted_folders: Array<{ class: string; key_sha256: string }>;
    };
    expect(manifest.folder_profile).toBe("reference_restricted_v1");
    expect(manifest.restricted_folders).toHaveLength(1);
    const row = await db.admin.query<{ key_sha256: string; wrapped_key: Buffer }>(
      "select key_sha256, wrapped_key from export.restricted_folder where archive_id = $1",
      [restricted.archiveId],
    );
    expect(row.rows[0]!.key_sha256).toBe(manifest.restricted_folders[0]!.key_sha256);
    expect(row.rows[0]!.wrapped_key.length).toBeGreaterThan(32);
  });
});

describe("the key release (decision 3)", () => {
  let releaseId = "";
  let approvalId = "";

  it("only the requester asks, and another person approves", async () => {
    expect(await code(svc.requestKeyRelease(hrHolder, restricted.archiveId!, "hr"))).toBe(
      "IPB-EXP-015",
    );
    ({ releaseId, approvalId } = await svc.requestKeyRelease(hrOwner, restricted.archiveId!, "hr"));
    expect(await code(svc.requestKeyRelease(hrOwner, restricted.archiveId!, "hr"))).toBe(
      "IPB-EXP-015",
    );
    expect(await code(svc.releaseKey(hrOwner, releaseId))).not.toBeNull();
    expect(await code(svc.decideKeyRelease(hrOwner, approvalId, "approve"))).toBe("IPB-EXP-015");
    await svc.decideKeyRelease(hrHolder, approvalId, "approve");
  });

  it("is given once, to the requester's session; it opens the folder; ledgered by fingerprint", async () => {
    expect(await code(svc.releaseKey(agent, releaseId))).toBe("IPB-EXP-015");
    expect(await code(svc.releaseKey(hrHolder, releaseId))).toBe("IPB-EXP-015");
    const k = await svc.releaseKey(hrOwner, releaseId);
    expect(k.keySha256).toBe(sha256Hex(Buffer.from(k.key, "base64url")));
    expect(await code(svc.releaseKey(hrOwner, releaseId))).toBe("IPB-EXP-015");
    const ledger = await db.admin.query(
      "select 1 from audit.ledger where action = 'export.key_release.release' and resource_id = $1",
      [releaseId],
    );
    expect(ledger.rows).toHaveLength(1);
    const row = await db.admin.query<{ state: string; key_sha256: string }>(
      "select state, key_sha256 from export.key_release where id = $1",
      [releaseId],
    );
    expect(row.rows[0]).toEqual({ state: "released", key_sha256: k.keySha256 });
    const { body } = await archiveOf(restricted);
    const out = join(tmp, "opened");
    const r = verify(body, ["--key", k.key, "--out", out]);
    expect(r.out).toContain("opened and verified");
    expect(r.ok).toBe(true);
    expect(verify(body, ["--key", Buffer.alloc(32, 1).toString("base64url")]).ok).toBe(false);
  });
});

describe("storage targets and deliveries (decisions 5 and 6)", () => {
  let archiveTarget = "";
  let regulatory = "";
  let plain: ExportJob;

  it("are registered by an ORG_OWNER, approved by another, ACTIVE only after the checks", async () => {
    nextTarget = new FakeStorageTarget();
    const r = await svc.registerTarget(plainOwner, {
      name: "tenant archive",
      adapter: "target-s3",
      purpose: "TENANT_ARCHIVE",
      dataClasses: ["INTERNAL", "CONFIDENTIAL", "REGULATED"],
      settings: { bucket: "b" },
      secretRef: "tenant/tnt_demo/export-target",
    });
    archiveTarget = r.targetId;
    expect(await code(svc.activateTarget(plainOwner, archiveTarget))).not.toBeNull();
    expect(await code(svc.decideTarget(plainOwner, r.approvalId, "approve"))).toBe("IPB-EXP-011");
    await svc.decideTarget(owner2, r.approvalId, "approve");
    const t = await svc.activateTarget(plainOwner, archiveTarget);
    expect(t).toMatchObject({ state: "ACTIVE", provider: "fake", region: "ap-south-1" });
    await expect(
      db.admin.query(
        "update export.storage_target set purpose = 'REGULATORY_SUBMISSION' where id = $1",
        [archiveTarget],
      ),
    ).rejects.toThrow(/fixed at registration/);
  });

  it("a target outside India never becomes ACTIVE", async () => {
    nextTarget = new FakeStorageTarget({ region: "eu-west-1" });
    const r = await svc.registerTarget(plainOwner, {
      name: "abroad",
      adapter: "target-s3",
      purpose: "TENANT_ARCHIVE",
      dataClasses: ["CONFIDENTIAL"],
    });
    await svc.decideTarget(owner2, r.approvalId, "approve");
    expect(await code(svc.activateTarget(plainOwner, r.targetId))).toBe("IPB-EXP-013");
    expect(
      await code(
        svc.registerTarget(plainOwner, {
          name: "secret",
          adapter: "target-s3",
          purpose: "TENANT_ARCHIVE",
          dataClasses: ["SECRET"],
        }),
      ),
    ).toBe("IPB-EXP-013");
  });

  it("a job delivers its archive to its tenant-archive target, write-once, once", async () => {
    const job = await svc.request(plainOwner, {
      scope: { type: "DATASET", ref: "tenant" },
      destination: { targetId: archiveTarget },
    });
    plain = await svc.run("tnt_demo", job.id);
    expect(plain).toMatchObject({ state: "completed", targetId: archiveTarget });
    const port = targets.get(archiveTarget)!;
    const sha = (
      await db.admin.query<{ sha256: string }>("select sha256 from export.archive where id = $1", [
        plain.archiveId,
      ])
    ).rows[0]!.sha256;
    expect(port.puts.at(-1)).toMatchObject({
      path: `infrabyx-exports/${plain.archiveId}.zip`,
      sha256: sha,
      writeOnce: true,
    });
    const d = await db.admin.query<{ state: string; remote_sha256: string }>(
      "select state, remote_sha256 from export.delivery where archive_id = $1",
      [plain.archiveId],
    );
    expect(d.rows).toEqual([{ state: "delivered", remote_sha256: sha }]);
    expect(await code(svc.deliverArchive(plainOwner, plain.archiveId!, archiveTarget))).toBe(
      "IPB-EXP-013",
    );
  });

  it("an archive with parts is not delivered: its files would be missing there (PR-LD-70)", async () => {
    await db.admin.query(
      `insert into export.archive_part (job_id, tenant_id, number, storage_key, sha256, bytes, files)
       values ($1, 'tnt_demo', 1, 'k', repeat('a', 64), 1, 1)`,
      [plain.id],
    );
    await expect(
      svc.deliverArchive(plainOwner, plain.archiveId!, archiveTarget),
    ).rejects.toMatchObject({ code: "IPB-EXP-013", meta: { reason: "archive_in_parts" } });
    await db.admin.query("delete from export.archive_part where job_id = $1", [plain.id]);
  });

  it("to a regulatory target only a person's request, approved by another, then sent by them", async () => {
    nextTarget = new FakeStorageTarget();
    const r = await svc.registerTarget(plainOwner, {
      name: "regulator",
      adapter: "target-sftp",
      purpose: "REGULATORY_SUBMISSION",
      dataClasses: ["INTERNAL", "CONFIDENTIAL", "REGULATED"],
    });
    regulatory = r.targetId;
    await svc.decideTarget(owner2, r.approvalId, "approve");
    await svc.activateTarget(plainOwner, regulatory);
    expect(
      await code(
        svc.request(plainOwner, {
          scope: { type: "DATASET", ref: "tenant" },
          destination: { targetId: regulatory },
        }),
      ),
    ).toBe("IPB-EXP-014");
    expect(await code(svc.deliverArchive(agent, plain.archiveId!, regulatory))).toBe("IPB-EXP-014");
    const d = await svc.deliverArchive(plainOwner, plain.archiveId!, regulatory);
    expect(d).toMatchObject({ state: "requested", purpose: "REGULATORY_SUBMISSION" });
    expect(await code(svc.completeDelivery(plainOwner, d.id))).not.toBeNull();
    expect(await code(svc.decideDelivery(plainOwner, d.approvalId!, "approve"))).toBe(
      "IPB-EXP-014",
    );
    await svc.decideDelivery(owner2, d.approvalId!, "approve");
    expect((await svc.getDelivery(plainOwner, d.id)).state).toBe("requested");
    expect(await code(svc.completeDelivery(agent, d.id))).toBe("IPB-EXP-014");
    expect(await code(svc.completeDelivery(owner2, d.id))).toBe("IPB-EXP-014");
    expect(await svc.completeDelivery(plainOwner, d.id)).toMatchObject({ state: "delivered" });
    expect(targets.get(regulatory)!.puts.map((p) => p.path)).toContain(
      `infrabyx-exports/${plain.archiveId}.zip`,
    );
  });
});

describe("a target whose files only the tenant can open (#384, R1-D-700)", () => {
  const key = (name: string) => join(tmp, `${name}.key`);
  const pem = (name: string) => readFileSync(join(tmp, `${name}.pem`), "utf8");
  const make = (name: string, bits: number) =>
    execFileSync(
      "openssl",
      [
        ...["req", "-x509", "-nodes", "-newkey", `rsa:${bits}`, "-days", "30"],
        ...["-keyout", key(name), "-out", join(tmp, `${name}.pem`), "-subj", "/CN=archive"],
      ],
      { stdio: "ignore" },
    );
  /** What the lender does, with the command of the guide. */
  const open = (sealed: Uint8Array, name = "lender") => {
    const [from, to] = [join(tmp, "a.cms"), join(tmp, "a.out")];
    writeFileSync(from, sealed);
    execFileSync(
      "openssl",
      [
        ...["cms", "-decrypt", "-binary", "-inform", "DER", "-in", from],
        ...["-inkey", key(name), "-out", to],
      ],
      { stdio: "ignore" },
    );
    return readFileSync(to);
  };
  async function at(port: FakeStorageTarget, path: string): Promise<Uint8Array> {
    const parts: Uint8Array[] = [];
    for await (const p of (await port.openRead(path))!.body) parts.push(p);
    return Buffer.concat(parts);
  }
  const codeIn = (file: Buffer) => /[0-9a-f]{4}(?:-[0-9a-f]{4}){7}/.exec(file.toString())![0];
  const input = (name: string, cert?: string) => ({
    name,
    adapter: "target-s3",
    purpose: "TENANT_ARCHIVE" as const,
    dataClasses: ["INTERNAL", "CONFIDENTIAL", "REGULATED"] as const,
    ...(cert && { sealCertificate: cert }),
  });
  let sealed = "";
  let port: FakeStorageTarget;
  let print = "";
  const sealedPath = (archiveId: string) =>
    `infrabyx-exports/${archiveId}.${print.slice(0, 16)}.zip.cms`;

  beforeAll(() => {
    make("lender", 3072);
    make("weak", 2048);
    make("next", 3072);
  }, 60_000);

  it("the second person approves the certificate's fingerprint; a weak one is refused", async () => {
    expect(await code(svc.registerTarget(plainOwner, input("weak", pem("weak"))))).toBe(
      "IPB-EXP-013",
    );
    port = nextTarget = new FakeStorageTarget();
    const r = await svc.registerTarget(plainOwner, input("sealed", pem("lender")));
    sealed = r.targetId;
    const t = (await svc.listTargets(plainOwner)).find((x) => x.id === sealed)!;
    const said = execFileSync("openssl", [
      ...["x509", "-in", join(tmp, "lender.pem"), "-noout", "-fingerprint", "-sha256"],
    ]);
    const fingerprint = said.toString().split("=")[1]!.trim().replaceAll(":", "").toLowerCase();
    expect(t.seal).toMatchObject({ fingerprint, testPath: null, confirmedAt: null });
    print = fingerprint;
    const a = await db.admin.query<{ summary: string }>(
      "select summary from tenancy.approval_request where id = $1",
      [r.approvalId],
    );
    expect(a.rows[0]!.summary).toMatch(new RegExp(`^SEALED for .* ${fingerprint}\\. Register`));
    // A name cannot say that a target is sealed when it is not.
    const plain = await svc.registerTarget(plainOwner, input(`sealed, SHA-256 ${fingerprint}`));
    const b = await db.admin.query<{ summary: string }>(
      "select summary from tenancy.approval_request where id = $1",
      [plain.approvalId],
    );
    expect(b.rows[0]!.summary).toMatch(/^NOT SEALED: .* target "sealed, SHA-256 [0-9a-f]{64}" \(/);
    await svc.decideTarget(owner2, plain.approvalId, "reject", "no certificate");
    // Nothing is written into the tenant's storage before the second person's yes.
    expect(await code(svc.activateTarget(plainOwner, sealed))).toBe("IPB-EXP-013");
    expect(port.puts).toEqual([]);
    await svc.decideTarget(owner2, r.approvalId, "approve");
  });

  it("is ACTIVE only after the lender opened the test file and gave the code in it", async () => {
    const first = await svc.activateTarget(plainOwner, sealed);
    expect(first.state).toBe("PENDING");
    const old = codeIn(open(await at(port, first.seal!.testPath!)));
    // A second file, for example because the first one was lost: only its code counts.
    const again = await svc.activateTarget(plainOwner, sealed);
    const file = open(await at(port, again.seal!.testPath!));
    expect(file.toString()).toContain("nobody can open");
    for (const wrong of ["", "0000", old])
      expect(await code(svc.confirmSealedTarget(plainOwner, sealed, wrong)), wrong).toBe(
        "IPB-EXP-013",
      );
    // Not by a job of the platform or an agent, and the database refuses the shortcut.
    expect(await code(svc.confirmSealedTarget(agent, sealed, codeIn(file)))).toBe("IPB-EXP-005");
    await expect(
      db.admin.query("update export.storage_target set state = 'ACTIVE' where id = $1", [sealed]),
    ).rejects.toThrow(/has not been opened/);
    const t = await svc.confirmSealedTarget(
      plainOwner,
      sealed,
      ` Code: ${codeIn(file).toUpperCase()}\n`,
    );
    expect(t).toMatchObject({ state: "ACTIVE", region: "ap-south-1" });
    expect(t.seal!.confirmedAt).toBeInstanceOf(Date);
    expect(await code(svc.confirmSealedTarget(plainOwner, sealed, codeIn(file)))).toBe(
      "IPB-EXP-013",
    );
    await expect(
      db.admin.query(
        "update export.storage_target set seal_fingerprint = repeat('a', 64) where id = $1",
        [sealed],
      ),
    ).rejects.toThrow(/fixed at registration/);
  });

  it("an archive arrives as one file that only the lender opens, to the same archive", async () => {
    const asked = await svc.request(plainOwner, {
      scope: { type: "DATASET", ref: "tenant" },
      destination: { targetId: sealed },
    });
    const job = await svc.run("tnt_demo", asked.id);
    const path = sealedPath(job.archiveId!);
    expect(port.puts.at(-1)).toMatchObject({ path, writeOnce: true });
    expect(port.puts.map((p) => p.path)).not.toContain(`infrabyx-exports/${job.archiveId}.zip`);
    const bytes = await at(port, path);
    const d = await db.admin.query(
      `select state, sha256 = remote_sha256 as plain, sealed_sha256 = remote_sha256 as sealed
         from export.delivery where archive_id = $1`,
      [job.archiveId],
    );
    expect(d.rows).toEqual([{ state: "delivered", plain: false, sealed: true }]);
    expect(open(bytes).equals((await archiveOf(job)).body)).toBe(true);
    // An app of the last release knows nothing of the certificate: its delivery stops in the database.
    await expect(
      db.admin.query(
        `insert into export.delivery (id, tenant_id, archive_id, target_id, purpose, state, requested_by, sha256)
         select 'edl_01M5XQT0PRXMKBEGFFSHNHTC09', tenant_id, archive_id, target_id, purpose, 'requested',
                requested_by, sha256 from export.delivery where archive_id = $1`,
        [job.archiveId],
      ),
    ).rejects.toThrow(/only files sealed/);
  });

  it("a file that is there already counts only if it was sent from here", async () => {
    const asked = await svc.request(plainOwner, { scope: { type: "DATASET", ref: "tenant" } });
    const job = await svc.run("tnt_demo", asked.id);
    const path = sealedPath(job.archiveId!);
    const other = new TextEncoder().encode("somebody else's file");
    await port.put(path, other, sha256Hex(other), { writeOnce: true, dataClass: "INTERNAL" });
    const d = await svc.deliverArchive(plainOwner, job.archiveId!, sealed);
    expect(d).toMatchObject({ state: "failed", errorCode: "exists" });
    expect(d.sealedSha256).toMatch(/^[0-9a-f]{64}$/);
    // Nor on a second try at a provider that tells only the size, although one was sent before.
    const [put, head] = [port.put.bind(port), port.head.bind(port)];
    let tried = 0;
    port.put = (p, b, ...more) => {
      tried = b.byteLength;
      return put(p, b, ...more);
    };
    port.head = async (p) => ({ ...(await head(p))!, size: tried, sha256: null });
    expect(await svc.deliverArchive(plainOwner, job.archiveId!, sealed)).toMatchObject({
      state: "failed",
      errorCode: "exists",
    });
    expect(tried).toBeGreaterThan(0);
    port.put = put;
    port.head = head;
    // The answer of a good delivery was lost: the file there is ours, although a new one would differ.
    const again = await svc.request(plainOwner, {
      scope: { type: "DATASET", ref: "tenant" },
      destination: { targetId: sealed },
    });
    const { archiveId } = await svc.run("tnt_demo", again.id);
    await db.admin.query("update export.delivery set state = 'failed' where archive_id = $1", [
      archiveId,
    ]);
    const puts = port.puts.length;
    const r = await svc.deliverArchive(plainOwner, archiveId!, sealed);
    expect(r.state).toBe("delivered");
    // What the record names is the file that is there.
    expect(r.sealedSha256).toBe(r.remoteSha256);
    expect(port.puts).toHaveLength(puts);
  });

  it("after a lost key an archive is sent again, for a new certificate, to the same storage", async () => {
    const asked = await svc.request(plainOwner, {
      scope: { type: "DATASET", ref: "tenant" },
      destination: { targetId: sealed },
    });
    const job = await svc.run("tnt_demo", asked.id);
    const lost = await at(port, sealedPath(job.archiveId!));
    nextTarget = port;
    const r = await svc.registerTarget(plainOwner, input("next", pem("next")));
    await svc.decideTarget(owner2, r.approvalId, "approve");
    const t = await svc.activateTarget(plainOwner, r.targetId);
    const code = codeIn(open(await at(port, t.seal!.testPath!), "next"));
    await svc.confirmSealedTarget(plainOwner, r.targetId, code);
    const d = await svc.deliverArchive(plainOwner, job.archiveId!, r.targetId);
    expect(d.state).toBe("delivered");
    const path = `infrabyx-exports/${job.archiveId}.${t.seal!.fingerprint.slice(0, 16)}.zip.cms`;
    expect(open(await at(port, path), "next").equals((await archiveOf(job)).body)).toBe(true);
    expect(await at(port, sealedPath(job.archiveId!))).toEqual(lost);
  });

  it("nothing is delivered after the certificate's last day", async () => {
    await db.admin.query(
      "update export.storage_target set seal_not_after = now() - interval '1 day' where id = $1",
      [sealed],
    );
    expect(
      await code(
        svc.request(plainOwner, {
          scope: { type: "DATASET", ref: "tenant" },
          destination: { targetId: sealed },
        }),
      ),
    ).toBe("IPB-EXP-013");
  });
});

describe("archive retention (decision 4)", () => {
  it("an archive stays for the tenant's dat.export.archive_retention_days", async () => {
    retentionDays = 7;
    const job = await svc.run(
      "tnt_demo",
      (await svc.request(plainOwner, { scope: { type: "DATASET", ref: "tenant" } })).id,
    );
    const r = await db.admin.query<{ days: number }>(
      `select round(extract(epoch from expires_at - created_at) / 86400)::int as days
         from export.archive where id = $1`,
      [job.archiveId],
    );
    expect(r.rows[0]!.days).toBe(7);
    // Outside 7 to 3,650 the archive is not made.
    retentionDays = 3;
    const bad = await svc.request(plainOwner, { scope: { type: "DATASET", ref: "tenant" } });
    const ran = await svc.run("tnt_demo", bad.id).catch(() => svc.get(plainOwner, bad.id));
    expect(ran.archiveId).toBeNull();
    retentionDays = 30;
  });
});
