// A sealed bundle of files (PR-FBX-105, R1-D-612), checked by the verifier it carries.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LocalKms, sha256Hex, ulid } from "@infrabyx/crypto";
import { MemoryStorage } from "@infrabyx/testing";
import type { ArchiveSigner } from "./archive.js";
import { sealBundle, type BundleFile, type BundleOptions } from "./bundle.js";
import { kmsArchiveSigner } from "./service.js";
import { readZip } from "./zip.js";

const NOW = new Date("2026-12-24T06:00:00Z");
const UNTIL = new Date("2034-12-24T06:00:00Z");
const work = mkdtempSync(join(tmpdir(), "ipb-bundle-"));
afterAll(() => rmSync(work, { recursive: true, force: true }));
let signer: ArchiveSigner;
beforeAll(async () => {
  signer = await kmsArchiveSigner(new LocalKms(), "local:sign:export");
});

async function add(
  storage: MemoryStorage,
  text: string,
  o: { tenant?: string; class?: string } = {},
) {
  const id = ulid();
  const storageKey = `tenant/${o.tenant ?? "tnt_a"}/uploads/${id}.txt`;
  const body = Buffer.from(text);
  await storage.put(storageKey, body, {
    bucketClass: (o.class ?? "CONFIDENTIAL") as "CONFIDENTIAL",
  });
  return { id, storageKey, sha256: sha256Hex(body), name: `${text}.csv` } satisfies BundleFile;
}
const options = (storage: MemoryStorage, files: BundleFile[]): BundleOptions => ({
  storage,
  signer,
  tenantId: "tnt_a",
  bundleId: ulid(),
  product: "REF",
  release: "1.0.0",
  title: "Files of the first import",
  files,
  outputPrefix: "tenant/tnt_a/bundles",
  createdAt: NOW,
  retainUntil: UNTIL,
});
/** Unpack and run the verifier inside; `spoil` changes a file first. */
function check(zip: Uint8Array, spoil?: (path: string, b: Buffer) => Buffer) {
  const dir = mkdtempSync(join(work, "z"));
  let root = "";
  for (const [p, b] of readZip(zip)) {
    root = p.split("/")[0]!;
    mkdirSync(join(dir, dirname(p)), { recursive: true });
    writeFileSync(join(dir, p), spoil ? spoil(p, b) : b);
  }
  const r = spawnSync(process.execPath, [join(dir, root, "00 Start Here/verify/verify.mjs")], {
    encoding: "utf8",
  });
  return { status: r.status, out: r.stdout + r.stderr };
}
const reason = (p: Promise<unknown>) =>
  p.then(
    () => ({ reason: "none" }),
    (e: { meta?: Record<string, unknown> }) => e.meta ?? { reason: String(e) },
  );

describe("PR-FBX-105: a sealed bundle", () => {
  it("holds every file, is locked until its date, and its own verifier accepts it", async () => {
    const storage = new MemoryStorage();
    const o = options(storage, [await add(storage, "one"), await add(storage, "two")]);
    const b = await sealBundle(o);
    expect(b).toMatchObject({ files: 2, existing: false, retainUntil: UNTIL.toISOString() });
    const stored = await storage.get(b.storageKey);
    expect(stored.retainUntil).toBe(UNTIL.toISOString());
    expect(stored.meta.bucketClass).toBe("REGULATED");
    expect(sha256Hex(stored.body)).toBe(b.sha256);
    expect(check(stored.body)).toMatchObject({ status: 0 });
    // A changed file, and a changed manifest, are both found.
    const spoilt = check(stored.body, (p, x) => (p.endsWith("one.csv") ? Buffer.from("0ne") : x));
    expect(spoilt.status).toBe(1);
    expect(spoilt.out).toContain("SHA-256 differs");
    const forged = check(stored.body, (p, x) =>
      p.endsWith("manifest.json") ? Buffer.from(x.toString().replace("2034", "2027")) : x,
    );
    expect(forged.out).toContain("signature does not verify");
  });

  it("a run repeated with the same id answers the bundle that is there; another content is refused", async () => {
    const storage = new MemoryStorage();
    const o = options(storage, [await add(storage, "one")]);
    const first = await sealBundle(o);
    expect(await sealBundle(o)).toEqual({ ...first, existing: true });
    const other = { ...o, files: [await add(storage, "two")] };
    expect(await reason(sealBundle(other))).toEqual({ reason: "bundle_exists" });
  });

  it("refuses rather than leaving a file out, and names each with its reason", async () => {
    const storage = new MemoryStorage();
    const good = await add(storage, "one");
    const changed = { ...(await add(storage, "two")), sha256: "0".repeat(64) };
    const theirs = await add(storage, "three", { tenant: "tnt_b" });
    const held = await add(storage, "four", { class: "QUARANTINE" });
    const o = options(storage, [good, changed, theirs, held]);
    const r = (await reason(sealBundle(o))) as { files: Array<{ id: string; reason: string }> };
    expect(r).toMatchObject({ reason: "files_unusable" });
    expect(new Map(r.files.map((f) => [f.id, f.reason]))).toEqual(
      new Map([
        [changed.id, "changed"],
        [theirs.id, "not_ours"],
        [held.id, "quarantined"],
      ]),
    );
    await expect(storage.get(`tenant/tnt_a/bundles/${o.bundleId}.zip`)).rejects.toThrow();
  });

  it("refuses a date that is past or further away than allowed, another class and another tenant", async () => {
    const storage = new MemoryStorage();
    const o = options(storage, [await add(storage, "one")]);
    const at = (retainUntil: string, more: object = {}) =>
      reason(sealBundle({ ...o, retainUntil: new Date(retainUntil), ...more }));
    const no = { reason: "retention_invalid" };
    expect(await at("2026-12-24T06:00:00Z")).toEqual(no);
    expect(await at("2126-12-24T06:00:00Z")).toEqual(no);
    expect(await at("2126-12-24T06:00:00Z", { maxYears: 200 })).toEqual(no);
    expect(await at("nonsense")).toEqual(no);
    expect(await at("2041-01-01T00:00:00Z", { maxYears: 15 })).toEqual({ reason: "none" });
    expect(await reason(sealBundle({ ...o, bucketClass: "CONFIDENTIAL" as "AUDIT" }))).toEqual({
      reason: "class_invalid",
    });
    expect(await reason(sealBundle({ ...o, outputPrefix: "tenant/tnt_b/bundles" }))).toEqual({
      reason: "output_prefix_invalid",
    });
  });
});
