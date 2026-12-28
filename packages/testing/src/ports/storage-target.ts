// STORAGE_TARGET contract cases (IPB-01-15; Finbyx PR-FBX-904, R1-D-442, ADR-0020). The fake (here)
// and the `target-sftp` and `target-s3` adapters (against the pinned SFTP container and S3 servers,
// `@infrabyx/connectors`) all pass them: a put is read back by `head` with its size and SHA-256 and
// listed; a SHA-256 that does not match the bytes, a class the target is not registered for (or
// SECRET), a bad path and an aborted signal are refused before anything is written; a write-once put
// on an existing path is `exists` and the first bytes stay; a retention date is honoured only by a
// target that locks (`retention_unsupported` otherwise, nothing written); `testWrite` writes and reads
// back a canary; `verifyResidency` answers `ok` in India and not outside; no refusal leaks a host, an
// address, a bucket or a key.
import { expect } from "vitest";
import { readStorageTarget, type StorageTargetPort } from "@infrabyx/contracts/ports";
import { randomInt, sha256Hex } from "@infrabyx/crypto";
import type { StorageTargetFixtures } from "@infrabyx/fakes";
import type { ContractCase } from "../contract.js";
export {
  FakeStorageTarget,
  storageTargetFakeFixtures,
  type FakeStorageTargetOptions,
  type StorageTargetFixtures,
} from "@infrabyx/fakes";

let seqBase = 0;
let seq = 0;
/** An archive-like file name, unique in this process. */
export const storageTargetName = (ext = "zip"): string => {
  if (seqBase === 0) seqBase = 1 + randomInt(900_000);
  seq += 1;
  return `exp_contract_${seqBase + seq}.${ext}`;
};

/** Bytes of a given length, not all one value. */
export function storageTargetBytes(n: number): Uint8Array {
  const b = new Uint8Array(n);
  // A loop: `Uint8Array.from` keeps a list of every element, seconds for 17 MiB on a busy runner.
  for (let i = 0; i < n; i++) b[i] = i * 17 + 3;
  return b;
}

const LEAKS = [
  /SHA256:/,
  /BEGIN OPENSSH/,
  /\b\d{1,3}(\.\d{1,3}){3}\b/,
  /amazonaws\.com/,
  /arn:aws/,
];

/** The refusal of `f`, checked for its code, its fixed label and that it leaks nothing. */
export async function expectStorageTargetRefusal(
  f: () => Promise<unknown>,
  code: string,
  reason: string,
): Promise<void> {
  let err: unknown;
  try {
    await f();
  } catch (e) {
    err = e;
  }
  expect(err, `expected ${reason}`).toBeDefined();
  expect(err).toMatchObject({ code, meta: { reason } });
  const text = `${(err as Error).message} ${JSON.stringify(err)}`;
  for (const l of LEAKS) expect(text).not.toMatch(l);
}

const join = (dir: string, name: string): string => (dir === "." ? name : `${dir}/${name}`);

export function storageTargetContractCases<P extends StorageTargetPort>(
  fx: StorageTargetFixtures<P>,
): Array<ContractCase<P>> {
  return [
    {
      name: "describe names a region, its classes (never SECRET) and how it keeps objects",
      method: "describe",
      async run(p) {
        const d = await p.describe();
        expect(d.dataClasses.length).toBeGreaterThan(0);
        expect(d.dataClasses).not.toContain("SECRET");
        expect(["LOCK", "EXCLUSIVE_CREATE", "NONE"]).toContain(d.writeOnce);
        expect(d.retention).toBe(d.writeOnce === "LOCK");
        expect(d.maxBytes).toBeGreaterThan(0);
      },
    },
    {
      name: "verifyResidency is ok in India, and not ok outside it",
      method: "verifyResidency",
      async run(p) {
        const r = await p.verifyResidency();
        expect(r).toMatchObject({ ok: true });
        expect(["provider", "declared"]).toContain(r.basis);
        const out = fx.outsideIndia?.();
        if (out) {
          const o = await out.verifyResidency();
          expect(o.ok).toBe(false);
          expect(["not_in", "unverifiable"]).toContain(o.reason);
        }
      },
    },
    {
      name: "testWrite writes a canary and reads it back by head",
      method: "testWrite",
      async run(p) {
        const c = await p.testWrite();
        expect(c.ok).toBe(true);
        expect(c.sha256).toMatch(/^[0-9a-f]{64}$/);
        expect(c.path.startsWith("infrabyx-canary-")).toBe(true);
        if (!c.removed) expect((await p.head(c.path))?.size).toBeGreaterThan(0);
      },
    },
    {
      name: "put then head answers the size and SHA-256, and list shows the object",
      method: "put",
      async run(p) {
        const dir = await fx.writableDir(p);
        const d = await p.describe();
        const path = join(dir, storageTargetName());
        const bytes = storageTargetBytes(70_001);
        const sha = sha256Hex(bytes);
        const put = await p.put(path, bytes, sha, {
          writeOnce: true,
          dataClass: d.dataClasses[0]!,
        });
        expect(put).toMatchObject({ path, size: bytes.byteLength, sha256: sha });
        const h = await p.head(path);
        expect(h).toMatchObject({ path, size: bytes.byteLength });
        if (h!.sha256 !== null) expect(h!.sha256).toBe(sha);
        const got = await fx.read(p, path);
        expect(got && Buffer.from(got).equals(Buffer.from(bytes))).toBe(true);
        const l = await p.list(dir);
        expect(l.find((x) => x.path === path)).toMatchObject({ size: bytes.byteLength });
        const paths = l.map((x) => x.path);
        expect(paths).toEqual([...paths].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)));
        expect(await p.head(join(dir, storageTargetName()))).toBeNull();
      },
    },
    {
      name: "a write-once put on an existing path is refused exists (IPB-STOR-003); the first bytes stay",
      method: "put",
      async run(p) {
        const dir = await fx.writableDir(p);
        const d = await p.describe();
        if (d.writeOnce === "NONE") return;
        const path = join(dir, storageTargetName());
        const first = storageTargetBytes(1000);
        await p.put(path, first, sha256Hex(first), {
          writeOnce: true,
          dataClass: d.dataClasses[0]!,
        });
        const second = storageTargetBytes(10);
        await expectStorageTargetRefusal(
          () =>
            p.put(path, second, sha256Hex(second), {
              writeOnce: true,
              dataClass: d.dataClasses[0]!,
            }),
          "IPB-STOR-003",
          "exists",
        );
        const got = await fx.read(p, path);
        expect(got && sha256Hex(got)).toBe(sha256Hex(first));
      },
    },
    {
      name: "a SHA-256 that does not match the bytes is refused hash_mismatch (IPB-STOR-005) and nothing is written",
      method: "put",
      async run(p) {
        const dir = await fx.writableDir(p);
        const d = await p.describe();
        const path = join(dir, storageTargetName());
        const bytes = storageTargetBytes(500);
        await expectStorageTargetRefusal(
          () =>
            p.put(path, bytes, sha256Hex(storageTargetBytes(501)), {
              writeOnce: true,
              dataClass: d.dataClasses[0]!,
            }),
          "IPB-STOR-005",
          "hash_mismatch",
        );
        await expectStorageTargetRefusal(
          () =>
            p.put(path, bytes, "not-a-digest", { writeOnce: true, dataClass: d.dataClasses[0]! }),
          "IPB-STOR-005",
          "hash_mismatch",
        );
        expect(await fx.read(p, path)).toBeNull();
      },
    },
    {
      name: "a class the target is not registered for, or SECRET, is refused data_class (IPB-PORT-003) before anything is written",
      method: "put",
      async run(p) {
        const dir = await fx.writableDir(p);
        const d = await p.describe();
        const path = join(dir, storageTargetName());
        const bytes = storageTargetBytes(64);
        const sha = sha256Hex(bytes);
        await expectStorageTargetRefusal(
          () => p.put(path, bytes, sha, { writeOnce: true, dataClass: "SECRET" }),
          "IPB-PORT-003",
          "data_class",
        );
        const other = (["PUBLIC", "INTERNAL", "CONFIDENTIAL", "REGULATED"] as const).find(
          (c) => !d.dataClasses.includes(c),
        );
        if (other)
          await expectStorageTargetRefusal(
            () => p.put(path, bytes, sha, { writeOnce: true, dataClass: other }),
            "IPB-PORT-003",
            "data_class",
          );
        expect(await fx.read(p, path)).toBeNull();
      },
    },
    {
      name: "retainUntil is honoured only by a target that locks; otherwise retention_unsupported (IPB-STOR-004) and nothing is written",
      method: "put",
      async run(p) {
        const dir = await fx.writableDir(p);
        const d = await p.describe();
        const path = join(dir, storageTargetName());
        const bytes = storageTargetBytes(256);
        const sha = sha256Hex(bytes);
        const until = new Date(Date.now() + 86_400_000);
        if (!d.retention) {
          await expectStorageTargetRefusal(
            () =>
              p.put(path, bytes, sha, {
                writeOnce: true,
                retainUntil: until,
                dataClass: d.dataClasses[0]!,
              }),
            "IPB-STOR-004",
            "retention_unsupported",
          );
          expect(await fx.read(p, path)).toBeNull();
          expect((await p.retentionInfo()).mode).toBe("NONE");
          return;
        }
        const put = await p.put(path, bytes, sha, {
          writeOnce: true,
          retainUntil: until,
          dataClass: d.dataClasses[0]!,
        });
        expect(Date.parse(put.retainUntil!)).toBeGreaterThanOrEqual(until.getTime() - 1000);
        const r = await p.retentionInfo(path);
        expect(r.mode).toBe("COMPLIANCE");
        expect(Date.parse(r.retainUntil!)).toBeGreaterThanOrEqual(until.getTime() - 1000);
      },
    },
    {
      name: "invalid paths and an aborted signal are refused before anything is written",
      method: "put",
      async run(p) {
        const d = await p.describe();
        const bytes = storageTargetBytes(8);
        const sha = sha256Hex(bytes);
        for (const bad of ["/abs.zip", "../up.zip", "a//b.zip", "a\\b.zip", "", "."])
          await expectStorageTargetRefusal(
            () => p.put(bad, bytes, sha, { writeOnce: true, dataClass: d.dataClasses[0]! }),
            "IPB-SEC-018",
            "invalid_path",
          );
        await expectStorageTargetRefusal(() => p.head("../x"), "IPB-SEC-018", "invalid_path");
        const dir = await fx.writableDir(p);
        const path = join(dir, storageTargetName());
        const ac = new AbortController();
        ac.abort();
        await expectStorageTargetRefusal(
          () =>
            p.put(path, bytes, sha, {
              writeOnce: true,
              dataClass: d.dataClasses[0]!,
              signal: ac.signal,
            }),
          "IPB-PORT-002",
          "aborted",
        );
        expect(await fx.read(p, path)).toBeNull();
      },
    },
    {
      name: "openRead gives the bytes back, checked at their end; no object is null (PR-UDF-166)",
      method: "openRead",
      async run(p) {
        if (!p.openRead) return;
        const dir = await fx.writableDir(p);
        const d = await p.describe();
        const path = join(dir, storageTargetName());
        const bytes = storageTargetBytes(300_007);
        const sha = sha256Hex(bytes);
        await p.put(path, bytes, sha, { writeOnce: true, dataClass: d.dataClasses[0]! });
        const got = await readStorageTarget(p, path);
        expect(got).toMatchObject({ path, size: bytes.byteLength, sha256: sha });
        expect(sha256Hex(got!.bytes)).toBe(sha);
        expect(await readStorageTarget(p, join(dir, storageTargetName()))).toBeNull();
        await expectStorageTargetRefusal(
          () => readStorageTarget(p, path, { maxBytes: 300_006 }),
          "IPB-SEC-013",
          "too_large",
        );
        await expectStorageTargetRefusal(() => p.openRead!("../x"), "IPB-SEC-018", "invalid_path");
        const ac = new AbortController();
        ac.abort();
        await expectStorageTargetRefusal(
          () => p.openRead!(path, { signal: ac.signal }),
          "IPB-PORT-002",
          "aborted",
        );
      },
    },
    {
      name: "putParts writes a file from parts of any size, and nothing when they are not the file named (PR-UDF-166)",
      method: "putParts",
      async run(p) {
        const d = await p.describe();
        expect(d.maxPartsBytes !== undefined).toBe(p.putParts !== undefined);
        if (!p.putParts) return;
        const dir = await fx.writableDir(p);
        // More than one part of the provider, cut where no provider would cut.
        const bytes = storageTargetBytes(17 * 1024 * 1024 + 11);
        const whole = { size: bytes.byteLength, sha256: sha256Hex(bytes) };
        async function* cut(b: Uint8Array) {
          for (let at = 0; at < b.byteLength; at += 3_000_017) yield b.subarray(at, at + 3_000_017);
        }
        const o = { writeOnce: true, dataClass: d.dataClasses[0]! };
        const path = join(dir, storageTargetName());
        expect(await p.putParts(path, cut(bytes), whole, o)).toMatchObject({ path, ...whole });
        const got = await fx.read(p, path);
        expect(got && sha256Hex(got)).toBe(whole.sha256);
        const small = storageTargetBytes(9);
        const other = { size: 9, sha256: sha256Hex(small) };
        await expectStorageTargetRefusal(
          () => p.putParts!(path, [small], other, o),
          "IPB-STOR-003",
          "exists",
        );
        const kept = await fx.read(p, path);
        expect(kept && sha256Hex(kept)).toBe(whole.sha256);
        const bad = join(dir, storageTargetName());
        for (const [parts, w] of [
          [[small], { ...other, sha256: whole.sha256 }],
          [[small, small], other],
          [[small.subarray(1)], other],
        ] as const)
          await expectStorageTargetRefusal(
            () => p.putParts!(bad, parts, w, o),
            "IPB-STOR-005",
            "hash_mismatch",
          );
        await expectStorageTargetRefusal(
          () => p.putParts!(bad, [small], { ...other, size: d.maxPartsBytes! + 1 }, o),
          "IPB-SEC-013",
          "too_large",
        );
        await expectStorageTargetRefusal(
          () => p.putParts!(bad, [small], other, { writeOnce: true, dataClass: "SECRET" }),
          "IPB-PORT-003",
          "data_class",
        );
        expect(await fx.read(p, bad)).toBeNull();
      },
    },
  ];
}
