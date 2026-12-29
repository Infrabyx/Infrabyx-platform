// FILE_ENCRYPTION `openpgp` against GnuPG (PR-FBX-114 (2); R1-D-757; plan "Tests"): the keys of the
// counterparties are GnuPG's own, and GnuPG opens what the adapter makes. GnuPG is in the test only.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { FILE_ENCRYPTION_REFUSALS } from "@infrabyx/contracts/ports";
import { randomBytes, sha256Hex, ulid } from "@infrabyx/crypto";
import { fileEncryptionContractCases, MemoryStorage } from "@infrabyx/testing";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { OpenPgpFileEncryption } from "../openpgp.js";

const PREFIX = "tenant/tnt_pgp/bureau";
let home: string;
const gpg = (args: string[], input?: Uint8Array | string) =>
  execFileSync("gpg", ["--homedir", home, "--batch", "--no-tty", "--quiet", ...args], {
    ...(input !== undefined && { input }),
    stdio: ["pipe", "pipe", "pipe"],
    maxBuffer: 64 * 1024 * 1024,
  });
const lines = (args: string[]) =>
  gpg(["--with-colons", ...args])
    .toString()
    .split("\n");

/** A key of GnuPG's own, without a passphrase; its fingerprint. */
function key(name: string, params: string[], more: string[] = []): string {
  gpg(
    [...more, "--gen-key"],
    ["%no-protection", ...params, `Name-Email: ${name}@example.invalid`, "%commit", ""].join("\n"),
  );
  return lines(["--list-keys", `${name}@example.invalid`])
    .find((l) => l.startsWith("fpr"))!
    .split(":")[9]!;
}
const RSA = (bits: number) => [
  "Key-Type: RSA",
  `Key-Length: ${bits}`,
  "Key-Usage: sign",
  "Subkey-Type: RSA",
  `Subkey-Length: ${bits}`,
  "Subkey-Usage: encrypt",
];
const EC = (sign: string, enc: string) => [
  sign === "ed25519" ? "Key-Type: EDDSA" : "Key-Type: ECDSA",
  `Key-Curve: ${sign}`,
  "Key-Usage: sign",
  "Subkey-Type: ECDH",
  `Subkey-Curve: ${enc}`,
  "Subkey-Usage: encrypt",
];
const armored = (fpr: string) => gpg(["--armor", "--export", fpr]).toString();

const storage = new MemoryStorage();
const recipients: Record<string, { public_key: string; fingerprint: string }> = {};
const GOOD = {
  curve25519: EC("ed25519", "cv25519"),
  p256: EC("nistp256", "nistp256"),
  p384: EC("nistp384", "nistp384"),
  p521: EC("nistp521", "nistp521"),
  rsa3072: RSA(3072),
};
let sender: string;
let port: OpenPgpFileEncryption;

beforeAll(async () => {
  home = mkdtempSync(join(tmpdir(), "gpg-"));
  const put = (name: string, fpr: string, text = armored(fpr)) =>
    (recipients[name] = { public_key: text, fingerprint: fpr });
  for (const [name, params] of Object.entries(GOOD))
    put(name, key(name, [...params, "Expire-Date: 1y"]));
  put("rsa2048", key("rsa2048", RSA(2048)));
  put("brainpool", key("brainpool", EC("brainpoolP256r1", "brainpoolP256r1")));
  put("signonly", key("signonly", ["Key-Type: EDDSA", "Key-Curve: ed25519", "Key-Usage: sign"]));
  // One that prefers what we never use: AES-256 must be used all the same.
  const old = key("prefers-3des", [...EC("ed25519", "cv25519"), "Preferences: S2 H2 Z1"]);
  put("prefers-3des", old);

  const gone = key("withdrawn", EC("ed25519", "cv25519"));
  const cert = gpg(
    ["--command-fd", "0", "--yes", "--no-batch", "--gen-revoke", gone],
    "y\n0\n\ny\n",
  );
  gpg(["--import"], cert);
  put("withdrawn", gone);
  put("ended", key("ended", [...EC("ed25519", "cv25519"), "Expire-Date: 1d"]));
  put("wrong-print", "0".repeat(40), recipients["p256"]!.public_key);
  put("not-a-key", "0".repeat(40), "hello");
  put(
    "private",
    recipients["curve25519"]!.fingerprint,
    gpg(["--armor", "--export-secret-keys", recipients["curve25519"]!.fingerprint]).toString(),
  );
  put(
    "two-keys",
    recipients["p256"]!.fingerprint,
    gpg([
      "--armor",
      "--export",
      recipients["p256"]!.fingerprint,
      recipients["p384"]!.fingerprint,
    ]).toString(),
  );
  sender = key("sender", EC("ed25519", "cv25519"));
  const secret = gpg(["--armor", "--export-secret-keys", sender]).toString();
  port = new OpenPgpFileEncryption({
    enabled: () => true,
    storage,
    recipients: async () => recipients,
    signingKey: async () => ({ privateKey: secret }),
  });
}, 120_000);
afterAll(() => {
  try {
    execFileSync("gpgconf", ["--homedir", home, "--kill", "all"]);
  } catch {
    // Nothing was running.
  }
  rmSync(home, { recursive: true, force: true });
});

const file = async (body: Uint8Array) => {
  const f = { storageKey: `${PREFIX}/${ulid()}.csv`, sha256: sha256Hex(body) };
  await storage.put(f.storageKey, body, {
    contentType: "text/csv",
    bucketClass: "CONFIDENTIAL",
    sha256: f.sha256,
  });
  return f;
};
const encrypted = async (recipient: string, body: Uint8Array, sign = false) => {
  const r = await port.encryptFile({
    file: await file(body),
    recipient,
    sign,
    outputPrefix: PREFIX,
  });
  return { r, out: (await storage.get(r.file.storageKey)).body };
};
const reason = (p: Promise<unknown>) =>
  p.then(
    () => "none",
    (e: { meta?: { reason?: string } }) => e.meta?.reason,
  );

describe("the port's own cases", () => {
  it("run with GnuPG's keys", async () => {
    for (const c of fileEncryptionContractCases({
      storage,
      prefix: PREFIX,
      good: { name: "curve25519", fingerprint: recipients["curve25519"]!.fingerprint },
      bad: {
        fingerprint_mismatch: "wrong-print",
        key_invalid: "not-a-key",
        key_revoked: "withdrawn",
        key_weak: "rsa2048",
        key_cannot_encrypt: "signonly",
      },
    }))
      await c.run(port);
  });
});

describe("GnuPG opens it", () => {
  it.each(Object.keys(GOOD))("with a key of the kind %s", async (name) => {
    const body = randomBytes(3 * 1024 * 1024 + 17);
    const { out } = await encrypted(name, body);
    expect(Buffer.from(body).equals(gpg(["--decrypt"], out))).toBe(true);
  });

  it("AES-256 with the integrity check, uncompressed and without a name, whatever the key prefers", async () => {
    const body = new TextEncoder().encode("a".repeat(100_000));
    const { out } = await encrypted("prefers-3des", body);
    const f = join(home, "a.pgp");
    writeFileSync(f, out);
    const said = execFileSync("sh", [
      "-c",
      `gpg --homedir "$0" --batch -vv --list-packets "$1" 2>&1`,
      home,
      f,
    ]).toString();
    expect(said).toMatch(/AES256(\.CFB)? encrypted data/);
    expect(said).toMatch(/mdc_method: 2/);
    expect(said).not.toMatch(/compressed packet/);
    expect(said).toMatch(/literal data packet:\s+mode b.*name=""/);
    expect(out.byteLength).toBeGreaterThan(100_000);
  });

  it("knows who signed it, and a changed byte is noticed", async () => {
    const body = new TextEncoder().encode("id,amount\n1,100\n");
    const { r, out } = await encrypted("p256", body, true);
    expect(r.signerFingerprint).toBe(sender);
    const status = gpg(["--status-fd", "1", "--decrypt", "-o", "/dev/null"], out).toString();
    expect(status).toContain(`VALIDSIG ${sender}`);
    out[out.length - 5]! ^= 1;
    expect(() => gpg(["--decrypt"], out)).toThrow();
  });
});

describe("what is refused", () => {
  it.each([
    ["brainpool", "key_weak"],
    ["private", "key_invalid"],
    ["two-keys", "key_invalid"],
  ])("%s as %s", async (name, why) => {
    expect(await reason(encrypted(name, new Uint8Array([1])))).toBe(why);
  });

  it("a key that has ended, from the day it ends", async () => {
    const at = (days: number) =>
      new OpenPgpFileEncryption({
        enabled: () => true,
        storage,
        recipients: async () => recipients,
        now: () => new Date(Date.now() + days * 86_400_000),
      });
    const f = await file(new Uint8Array([1, 2]));
    const ask = (p: OpenPgpFileEncryption) =>
      reason(p.encryptFile({ file: f, recipient: "ended", outputPrefix: PREFIX }));
    expect(await ask(at(0))).toBe("none");
    expect(await ask(at(2))).toBe("key_expired");
  });

  it("a key whose signatures are made with SHA-1", async () => {
    const fpr = key("sha1", RSA(3072), ["--cert-digest-algo", "SHA1"]);
    recipients["sha1"] = { public_key: armored(fpr), fingerprint: fpr };
    // It is one: the packets say so.
    expect(gpg(["--list-packets"], armored(fpr)).toString()).toMatch(/digest algo 2,/);
    expect(await reason(encrypted("sha1", new Uint8Array([1])))).toBe("key_weak");
  });

  it("another tenant's file, no signing key, a file that is too large, and a switch that is off", async () => {
    const f = await file(new Uint8Array(100));
    const base = { enabled: () => true, storage, recipients: async () => recipients };
    const req = { file: f, recipient: "p256", outputPrefix: PREFIX };
    const other = new OpenPgpFileEncryption(base);
    expect(
      await reason(other.encryptFile({ ...req, outputPrefix: "tenant/tnt_other/bureau" })),
    ).toBe("output_prefix");
    expect(await reason(other.encryptFile({ ...req, sign: true }))).toBe("sender_key");
    expect(
      await reason(new OpenPgpFileEncryption({ ...base, maxBytes: 99 }).encryptFile(req)),
    ).toBe("too_large");
    expect(
      await reason(new OpenPgpFileEncryption({ ...base, enabled: () => false }).encryptFile(req)),
    ).toBe("adapter_disabled");
    expect(Object.keys(FILE_ENCRYPTION_REFUSALS)).toContain("adapter_unconfigured");
  });

  it("no refusal names the key's owner or holds a part of a key", async () => {
    for (const name of ["withdrawn", "rsa2048", "signonly", "wrong-print", "private"]) {
      const e = await encrypted(name, new Uint8Array([1])).catch((x: Error) => x);
      expect(e, name).toMatchObject({
        meta: { reason: expect.stringMatching(/^(key|fingerprint)_/) },
      });
      const said = `${String(e)} ${JSON.stringify(e)} ${(e as Error).stack}`;
      expect(said).not.toMatch(/example\.invalid|BEGIN PGP|mQ[A-Za-z0-9+/]{20}/);
    }
  });
});

it("other requests get their turn while a large file goes through", async () => {
  const f = await file(randomBytes(48 * 1024 * 1024));
  let turns = 0;
  const clock = setInterval(() => turns++, 1);
  await port.encryptFile({ file: f, recipient: "curve25519", outputPrefix: PREFIX });
  clearInterval(clock);
  expect(turns).toBeGreaterThan(20);
});
