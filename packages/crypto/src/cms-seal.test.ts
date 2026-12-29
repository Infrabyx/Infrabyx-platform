// A file sealed for a certificate (C-34, R1-D-700), opened with the OpenSSL command that the guide
// gives the lender: the proof that nobody needs a program of the platform.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { SealCertificateError, readSealCertificate, sealForCertificate } from "./cms-seal.js";
import { randomBytes } from "./random.js";

const dir = mkdtempSync(join(tmpdir(), "ipb-seal-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const at = (f: string) => join(dir, f);
const openssl = (...a: string[]) =>
  execFileSync("openssl", a, { cwd: dir, stdio: ["ignore", "pipe", "pipe"] });
const pem = (name: string) => readFileSync(at(`${name}.pem`), "utf8");
function make(name: string, key: string[]) {
  openssl(
    ...["req", "-x509", "-nodes", "-newkey", ...key, "-keyout", `${name}.key`],
    ...["-out", `${name}.pem`, "-days", "30", "-subj", "/O=Example Lender/CN=archive"],
  );
}
/** Another certificate for the lender's key: a new RSA key takes a slow machine up to half a minute. */
const sameKey = (name: string, usage: string) =>
  openssl(
    ...["req", "-x509", "-key", "lender.key", "-out", `${name}.pem`, "-days", "30"],
    ...["-subj", "/O=Example Lender/CN=archive", "-addext", `keyUsage=critical,${usage}`],
  );
beforeAll(() => {
  make("lender", ["rsa:3072"]);
  make("other", ["rsa:3072"]);
  make("weak", ["rsa:2048"]);
  make("ec", ["ec", "-pkeyopt", "ec_paramgen_curve:P-256"]);
  sameKey("signs", "digitalSignature");
  sameKey("seals", "keyEncipherment");
  copyFileSync(at("lender.key"), at("seals.key"));
}, 180_000);

const seal = (bytes: Uint8Array, name = "lender") =>
  sealForCertificate(bytes, pem(name), {
    fingerprint: readSealCertificate(pem(name)).fingerprint,
  });
function open(sealed: Uint8Array, name = "lender"): Buffer {
  writeFileSync(at("a.zip.cms"), sealed);
  openssl(
    ...["cms", "-decrypt", "-binary", "-inform", "DER", "-in", "a.zip.cms"],
    ...["-inkey", `${name}.key`, "-out", "a.zip"],
  );
  return readFileSync(at("a.zip"));
}
const reason = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    return e instanceof SealCertificateError ? e.reason : String(e);
  }
  return "none";
};

describe("a file sealed for a certificate", () => {
  it("opens with OpenSSL and the private key, to the same bytes, at every length of length", () => {
    for (const size of [0, 1, 100, 127, 128, 255, 256, 65_535, 65_536, 3_000_000]) {
      const bytes = size ? randomBytes(size) : new Uint8Array(0);
      expect(open(seal(bytes)).equals(Buffer.from(bytes)), String(size)).toBe(true);
    }
    const again = randomBytes(1000);
    expect(open(seal(again, "seals"), "seals").equals(Buffer.from(again))).toBe(true);
  });

  it("does not open with another key, or after one bit has changed anywhere in the file", () => {
    const bytes = new TextEncoder().encode("a word that must not be seen ".repeat(20));
    const sealed = seal(bytes);
    expect(Buffer.from(sealed).includes("must not be seen")).toBe(false);
    expect(() => open(sealed, "other")).toThrow();
    for (const i of [sealed.length - 1, sealed.length - 40, sealed.length - bytes.length - 10]) {
      const changed = Uint8Array.from(sealed);
      changed[i]! ^= 1;
      expect(() => open(changed), String(i)).toThrow();
    }
  });

  it("uses a new key and a new nonce each time", () => {
    const bytes = randomBytes(64);
    expect(Buffer.from(seal(bytes)).equals(Buffer.from(seal(bytes)))).toBe(false);
  });

  it("says what the certificate is, with the fingerprint that OpenSSL says", () => {
    const c = readSealCertificate(pem("lender"));
    const said = openssl("x509", "-in", "lender.pem", "-noout", "-fingerprint", "-sha256");
    expect(c.fingerprint).toBe(
      said.toString().split("=")[1]!.trim().replaceAll(":", "").toLowerCase(),
    );
    expect(c.keyBits).toBe(3072);
    expect(c.notAfter.getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
    const der = openssl("x509", "-in", "lender.pem", "-outform", "DER");
    expect(readSealCertificate(der)).toEqual(c);
  });

  it("refuses what cannot be used, and a certificate that nobody approved", () => {
    expect(reason(() => readSealCertificate("hello"))).toBe("not_a_certificate");
    expect(reason(() => readSealCertificate(pem("lender") + pem("other")))).toBe(
      "not_a_certificate",
    );
    expect(reason(() => readSealCertificate(readFileSync(at("lender.key"), "utf8")))).toBe(
      "not_a_certificate",
    );
    expect(reason(() => readSealCertificate(pem("weak")))).toBe("key_unsuitable");
    expect(reason(() => readSealCertificate(pem("ec")))).toBe("key_unsuitable");
    expect(reason(() => readSealCertificate(pem("signs")))).toBe("usage_forbids");
    const later = new Date(Date.now() + 31 * 86_400_000);
    expect(reason(() => readSealCertificate(pem("lender"), later))).toBe("not_valid_now");
    const fingerprint = readSealCertificate(pem("lender")).fingerprint;
    expect(() => sealForCertificate(randomBytes(1), pem("other"), { fingerprint })).toThrow(
      /not the one that was approved/,
    );
    expect(() =>
      sealForCertificate(randomBytes(1), pem("lender"), { fingerprint, now: later }),
    ).toThrow(SealCertificateError);
  });
});
