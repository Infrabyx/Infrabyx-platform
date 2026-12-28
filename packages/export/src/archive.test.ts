// Archive writer, ZIP and the offline verifier (PL3 plan §7.2, PL3-D-22).
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { LocalKms, sha256Hex, verifyDetachedJws } from "@infrabyx/crypto";
import { buildArchive, safeName, type ArchiveInput } from "./archive.js";
import { REF_EXPORT_MAP } from "./maps.js";
import { readXlsx } from "./xlsx-read.js";
import { defineFolderProfile } from "./profiles.js";
import { readZip, writeZip } from "./zip.js";
import { kmsArchiveSigner } from "./service.js";

const kms = new LocalKms();
const tmp = mkdtempSync(join(tmpdir(), "ipb-export-test-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

const col = (name: string, pgType = "text", nullable = false, dataClass = "INTERNAL") => ({
  name,
  pgType,
  nullable,
  dataClass,
});

async function input(over: Partial<ArchiveInput> = {}): Promise<ArchiveInput> {
  const t0 = new Date("2026-10-27T10:00:00.000Z");
  return {
    map: REF_EXPORT_MAP,
    archiveId: "arc_01M5XQT0PRXMKBEGFFSHNHTA61",
    tenantId: "tnt_demo",
    ownerName: 'Demo: Co / "Ltd".',
    product: "REF",
    release: "0.1.0",
    scope: { type: "FULL_TENANT", ref: null },
    requester: "sha256:abc",
    approvers: [],
    asOf: t0,
    predecessorArchiveId: null,
    datasets: [
      {
        name: "tenant",
        source: "tenancy.tenant",
        columns: [
          col("id"),
          col("product"),
          col("name"),
          col("status"),
          col("residency"),
          col("created_at", "timestamp with time zone"),
        ],
        rows: [
          {
            id: "tnt_demo",
            product: "LD",
            name: "Demo, Co",
            status: "active",
            residency: "IN",
            created_at: t0,
          },
        ],
      },
      {
        name: "membership",
        source: "tenancy.membership",
        columns: [
          col("user_id"),
          col("roles", "ARRAY"),
          col("entity_ids", "ARRAY"),
          col("created_at", "timestamp with time zone"),
        ],
        rows: [
          { user_id: "usr_b", roles: ["ORG_MEMBER"], entity_ids: [], created_at: t0 },
          { user_id: "usr_a", roles: ["ORG_OWNER"], entity_ids: [], created_at: t0 },
        ],
      },
      {
        name: "audit_event",
        source: "audit.ledger",
        columns: REF_EXPORT_MAP.entities.audit_event!.fields.map((f) =>
          col(
            f,
            f === "seq" ? "integer" : f === "occurred_at" ? "timestamp with time zone" : "text",
            /digest|corrects|trace|ip_hash|ua_hash/.test(f),
          ),
        ),
        rows: chain(3),
      },
    ],
    signer: await kmsArchiveSigner(kms, "local:sign:export"),
    ...over,
  };
}

/** A valid hash chain of `n` entries, computed as the audit trigger does. */
function chain(n: number): Array<Record<string, unknown>> {
  const out: Array<Record<string, unknown>> = [];
  let prev = "0".repeat(64);
  for (let i = 1; i <= n; i++) {
    const e: Record<string, unknown> = {
      id: `led_${String(i).padStart(26, "0")}`,
      tenant_id: "tnt_demo",
      seq: i,
      actor_id: "usr_a",
      actor_type: "user",
      action: "tenancy.member.add",
      resource_type: "membership",
      resource_id: `usr_${i}`,
      before_digest: null,
      after_digest: null,
      corrects_id: null,
      trace_id: null,
      ip_hash: null,
      ua_hash: null,
      occurred_at: new Date(Date.UTC(2026, 8 + Math.floor(i / 3), 1, 0, 0, i)),
    };
    const body = Object.fromEntries(
      Object.keys(e)
        .sort()
        .map((k) => [k, e[k] instanceof Date ? (e[k] as Date).toISOString() : e[k]]),
    );
    e.prev_hash = prev;
    e.entry_hash = sha256Hex(`${prev}\n${JSON.stringify(body)}`);
    prev = e.entry_hash as string;
    out.push(e);
  }
  return out;
}

function extract(zip: Buffer): string {
  const dir = mkdtempSync(join(tmp, "x-"));
  for (const [p, b] of readZip(zip)) {
    mkdirSync(join(dir, dirname(p)), { recursive: true });
    writeFileSync(join(dir, p), b);
  }
  return dir;
}

const runVerifier = (dir: string, root: string): { ok: boolean; out: string } => {
  try {
    const out = execFileSync(
      process.execPath,
      [join(dir, root, "00 Start Here", "verify", "verify.mjs")],
      { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
    );
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: String((e as { stderr?: string }).stderr ?? e) };
  }
};

describe("ZIP writer", () => {
  it("is deterministic and round-trips UTF-8 names", () => {
    const files = new Map([
      ["b/é.txt", Buffer.from("héllo".repeat(100))],
      ["a.txt", Buffer.from("x")],
    ]);
    const a = writeZip(files);
    expect(writeZip(new Map([...files].reverse()))).toEqual(a);
    expect([...readZip(a)]).toEqual([...files].sort(([x], [y]) => (x < y ? -1 : 1)));
  });
});

describe("legal hold (OperationsHub PR-OH-24 of 23 Dec)", () => {
  const read = async (over: Partial<ArchiveInput> = {}) => {
    const a = await buildArchive(await input(over));
    const rows = a.files
      .get("00 Start Here/export-manifest.csv")!
      .toString("utf8")
      .trim()
      .split("\r\n");
    const at = rows[0]!.split(",").indexOf("legal_hold");
    return {
      readme: a.files.get("00 Start Here/README.txt")!.toString("utf8"),
      md: a.files.get("00 Start Here/README.md")!.toString("utf8"),
      // No field of these manifests holds a comma.
      column: new Map(rows.slice(1).map((r) => [r.split(",")[0]!, r.split(",")[at]!])),
    };
  };

  it("says nothing about holds is confirmed when the product has not answered", async () => {
    const a = await read();
    for (const text of [a.readme, a.md]) {
      expect(text).not.toContain("No record in this archive is under legal hold");
      expect(text).toContain("has not confirmed whether any record in this archive is under");
    }
    expect(new Set(a.column.values())).toEqual(new Set([""]));
  });

  it("says no record is held only when the product confirmed it", async () => {
    const a = await read({ legalHold: { datasets: [] } });
    expect(a.readme).toContain("No record in this archive is under legal hold");
    expect(new Set(a.column.values())).toEqual(new Set(["N"]));
  });

  it("names the datasets under hold and marks their files", async () => {
    const a = await read({ legalHold: { datasets: ["membership", "audit_event"] } });
    expect(a.readme).not.toContain("No record in this archive is under legal hold");
    expect(a.readme).toContain("under legal hold: audit_event, membership.");
    expect(a.column.get("01 Data/membership.csv")).toBe("Y");
    expect(a.column.get("01 Data/membership.jsonl")).toBe("Y");
    expect(a.column.get("02 Audit Trail/audit-events-2026-09.jsonl")).toBe("Y");
    expect(a.column.get("01 Data/tenant.csv")).toBe("N");
    expect(a.column.get("00 Start Here/README.txt")).toBe("N");
  });

  it("leaves out a held dataset that this archive does not contain", async () => {
    const a = await read({ legalHold: { datasets: ["approval_request"] } });
    expect(a.readme).toContain("No record in this archive is under legal hold");
    expect(a.readme).not.toContain("approval_request.");
  });

  it("refuses a dataset the export map does not have", async () => {
    await expect(read({ legalHold: { datasets: ["memberships"] } })).rejects.toThrow(/memberships/);
  });
});

describe("archive writer (Ecosystem §12.1, archive standard 1.0)", () => {
  it("lays out 00 Start Here, datasets and the audit trail with Windows-safe names", async () => {
    const a = await buildArchive(await input());
    expect(a.root).toBe("Demo Co Ltd - REF Archive - Full Tenant - as of 2026-10-27");
    const paths = [...a.files.keys()];
    for (const p of [
      "00 Start Here/README.txt",
      "00 Start Here/README.md",
      "00 Start Here/export-manifest.csv",
      "00 Start Here/manifest.json",
      "00 Start Here/manifest.json.jws",
      "00 Start Here/data-dictionary.csv",
      "00 Start Here/relationships.csv",
      "00 Start Here/code-tables/risk_class.csv",
      "00 Start Here/schemas/tenant.schema.json",
      "00 Start Here/verify/verify.mjs",
      "00 Start Here/verify/LICENSE.txt",
      "01 Data/tenant.csv",
      "01 Data/membership.jsonl",
      "02 Audit Trail/audit-events-2026-09.jsonl",
      "02 Audit Trail/audit-events-2026-10.jsonl",
    ])
      expect(paths).toContain(p);
    for (const p of paths) {
      expect(`${a.root}/${p}`.length).toBeLessThanOrEqual(240);
      expect(p).not.toMatch(/[\\:*?"<>|]/);
    }
    expect(safeName("a/b: c. ")).toBe("a b c");
  });

  it("writes RFC 4180 CSV with a BOM, rows sorted by id, code labels beside codes", async () => {
    const a = await buildArchive(await input());
    const csv = a.files.get("01 Data/tenant.csv")!.toString("utf8");
    expect(csv.startsWith("﻿id,product,name,status,residency,residency_label,created_at\r\n")).toBe(
      true,
    );
    expect(csv).toContain('tnt_demo,LD,"Demo, Co",active,IN,India,2026-10-27T10:00:00.000Z\r\n');
    const members = a.files.get("01 Data/membership.jsonl")!.toString("utf8").trim().split("\n");
    expect(members.map((l) => JSON.parse(l).user_id)).toEqual(["usr_a", "usr_b"]);
  });

  it("signs manifest.json with a detached ES256 JWS (C-22) and lists every other file with its hash", async () => {
    const a = await buildArchive(await input());
    const spki = await kms.getPublicKey("local:sign:export");
    expect(verifyDetachedJws(a.jws, a.manifestBytes, spki)).toEqual({
      ok: true,
      kid: "local:sign:export",
    });
    const listed = a.manifest.files.map((f) => f.path);
    expect(listed).not.toContain("00 Start Here/manifest.json");
    expect(listed).not.toContain("00 Start Here/export-manifest.csv");
    expect(a.manifest.control_totals).toMatchObject({
      tenant: 1,
      membership: 2,
      audit_event: 3,
      "audit_event.last_seq": 3,
    });
    for (const f of a.manifest.files) expect(sha256Hex(a.files.get(f.path)!)).toBe(f.sha256);
  });

  it("is byte-identical for the same input, so a re-download has the same hash (IPB-09-37)", async () => {
    const i = await input();
    const [x, y] = [await buildArchive(i), await buildArchive(i)];
    for (const [p, b] of x.files) if (!p.endsWith(".jws")) expect(y.files.get(p)).toEqual(b);
    expect(x.manifestHash).toBe(y.manifestHash);
  });

  it("the README names every top-level folder, and every folder it names exists", async () => {
    const a = await buildArchive(await input());
    const readme = a.files.get("00 Start Here/README.txt")!.toString("utf8");
    const top = new Set([...a.files.keys()].map((p) => p.split("/")[0]));
    for (const f of top) expect(readme).toContain(`${f}:`);
    for (const m of readme.matchAll(/(\d{2} [A-Z][A-Za-z ]+?):/g))
      expect(top.has(m[1]!)).toBe(true);
  });

  it("the offline verifier passes on the archive and fails on a changed file or signature", async () => {
    const a = await buildArchive(await input());
    const dir = extract(a.zip);
    const ok = runVerifier(dir, a.root);
    expect(ok.out).toContain("OK:");
    expect(ok.ok).toBe(true);
    writeFileSync(join(dir, a.root, "01 Data", "tenant.csv"), "tampered");
    expect(runVerifier(dir, a.root).out).toMatch(/SHA-256 differs: 01 Data\/tenant.csv/);
    const dir2 = extract(a.zip);
    writeFileSync(
      join(dir2, a.root, "00 Start Here", "manifest.json.jws"),
      a.jws.replace(/.{4}$/, "AAAA"),
    );
    expect(runVerifier(dir2, a.root).out).toMatch(/signature does not verify/);
  });

  it("the verifier catches a broken audit chain", async () => {
    const rows = chain(3);
    rows[1]!.action = "tenancy.member.remove";
    const i = await input();
    i.datasets = i.datasets.map((d) => (d.name === "audit_event" ? { ...d, rows } : d));
    const a = await buildArchive(i);
    expect(runVerifier(extract(a.zip), a.root).out).toMatch(/audit entry hash differs at seq 2/);
  });

  it("normalises run-time timestamps, ids and hashes for the golden archive", async () => {
    const a = await buildArchive({ ...(await input()), normalise: true });
    expect(a.manifest.archive_id).toBe("arc_00000000000000000000000000");
    expect(a.manifest.as_of).toBe("2000-01-01T00:00:00.000Z");
    const audit = a.files.get("02 Audit Trail/audit-events-2000-01.jsonl")!.toString("utf8");
    expect(audit).not.toMatch(/led_0000/);
    expect(audit).toContain('"entry_hash":"' + "0".repeat(64));
  });
});

describe("PR-UDF-165: the audit folder, the Excel files and the cover page of a profile", () => {
  const profile = defineFolderProfile({
    id: "own_folders_v1",
    folders: [{ name: "02 Register (all)" }, { name: "07 People", restricted: "hr" }],
    datasets: { tenant: "02 Register (all)", membership: "07 People" },
    auditTrail: "17 Audit trail (log)",
    excel: true,
    cover: true,
  });
  const restrictedKeys = new Map([["hr" as const, new Uint8Array(32).fill(7)]]);
  const run = (root: string) => {
    try {
      return execFileSync(
        process.execPath,
        [join(root, "00 Start Here", "verify", "verify.mjs"), root],
        { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
      );
    } catch (e) {
      return `FAILED ${String((e as { stderr?: string }).stderr)}`;
    }
  };

  it("writes the log to the named folder, and the verifier in the archive reads it there", async () => {
    const a = await buildArchive(await input({ profile, restrictedKeys }));
    const paths = [...a.files.keys()];
    expect(paths).toContain("17 Audit trail (log)/audit-events-2026-09.jsonl");
    expect(paths.some((p) => p.startsWith("02 Audit Trail/"))).toBe(false);
    const manifest = a.files.get("00 Start Here/export-manifest.csv")!.toString("utf8");
    expect(manifest).toMatch(/17 Audit trail \(log\)\/audit-events-2026-09\.jsonl.*,audit_event,/);
    const root = join(extract(a.zip), a.root);
    expect(run(root)).toMatch(/3 audit/);

    // A log with a changed entry is found in this folder as in the platform's own.
    const own = await input({ profile, restrictedKeys });
    const log = own.datasets.find((d) => d.name === "audit_event")!;
    log.rows[1]!.action = "tenancy.member.remove";
    const bad = await buildArchive(own);
    expect(run(join(extract(bad.zip), bad.root))).toMatch(/FAILED[^]*audit/);
  });

  it("leaves the verifier as it is without a named folder", async () => {
    const plain = await buildArchive(await input());
    const own = await buildArchive(await input({ profile, restrictedKeys }));
    const at = "00 Start Here/verify/verify.mjs";
    const source = readFileSync(new URL("../verify/verify.mjs", import.meta.url));
    expect(plain.files.get(at)!.equals(source)).toBe(true);
    expect(own.files.get(at)!.equals(source)).toBe(false);
    expect([...plain.files.keys()].some((p) => /\.(xlsx|pdf)$/.test(p))).toBe(false);
  });

  it("writes each table as Excel too, that of a restricted folder only inside it", async () => {
    const i = await input({ profile, restrictedKeys });
    const tenant = i.datasets.find((d) => d.name === "tenant")!;
    Object.assign(tenant, {
      columns: [
        ...tenant.columns,
        col("amount", "numeric"),
        col("reference", "bigint"),
        col("day", "date"),
      ],
    });
    Object.assign(tenant.rows[0]!, {
      name: "=1+1",
      amount: "125000.50",
      reference: "1234567890123456789",
      day: "2026-12-28",
    });
    const a = await buildArchive(i);
    const paths = [...a.files.keys()];
    expect(paths).toContain("02 Register (all)/tenant.xlsx");
    expect(paths.some((p) => p.includes("membership.xlsx"))).toBe(false);
    const sheet = readXlsx(a.files.get("02 Register (all)/tenant.xlsx")!);
    const text = JSON.stringify(sheet);
    expect(text).toContain("'=1+1");
    expect(text).toContain("125000.5");
    // Nineteen digits stay text: as a number Excel would change the last of them.
    expect(text).toContain("1234567890123456789");
    expect(a.files.get("02 Register (all)/tenant.csv")!.toString("utf8")).toContain(",=1+1,");
    const manifest = a.files.get("00 Start Here/export-manifest.csv")!.toString("utf8");
    expect(manifest).toMatch(
      /tenant\.xlsx,[0-9a-f]{64},\d+,application\/vnd\.openxml.*,1,,tenant,/,
    );
    expect(a.files.get("00 Start Here/README.txt")!.toString("utf8")).toContain("EXCEL FILES");
  });

  it("says which table Excel cannot hold, and keeps its other files", async () => {
    const i = await input({ profile, restrictedKeys });
    i.datasets.find((d) => d.name === "tenant")!.rows[0]!.name = "x".repeat(32_768);
    const a = await buildArchive(i);
    expect([...a.files.keys()]).not.toContain("02 Register (all)/tenant.xlsx");
    expect([...a.files.keys()]).toContain("02 Register (all)/tenant.csv");
    expect(a.files.get("00 Start Here/README.txt")!.toString("utf8")).toContain(
      "because Excel cannot hold them: tenant.",
    );
  });

  it("writes a cover page, also for an organisation with a name in Hindi", async () => {
    for (const ownerName of ["Demo Limited", "डेमो लिमिटेड"]) {
      const a = await buildArchive(await input({ profile, restrictedKeys, ownerName }));
      const pdf = a.files.get("00 Start Here/cover.pdf")!;
      expect(pdf.subarray(0, 5).toString("latin1")).toBe("%PDF-");
      expect(run(join(extract(a.zip), a.root))).not.toMatch(/FAILED/);
    }
  });

  it("refuses a name for the audit folder that has another use", () => {
    const folders = [{ name: "01 Data" }];
    for (const auditTrail of ["01 data", "changes", "00 start here", "../x", "a/b", "x."])
      expect(() => defineFolderProfile({ id: "own_folders_v1", folders, auditTrail })).toThrow(
        RangeError,
      );
    expect(() =>
      defineFolderProfile({ id: "own_folders_v1", folders: [{ name: "02 Audit Trail" }] }),
    ).toThrow(/fixed folder/);
  });
});
