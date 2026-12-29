// The group's consent key (PR-OH-49; R1-D-725): one path, one loader, two versions while it changes.
import type { SecretsPort } from "@infrabyx/contracts/ports";
import { describe, expect, it } from "vitest";
import { addressHash } from "./address-hash.js";
import {
  consentHashes,
  consentKeySecretPath,
  loadConsentKeys,
  localConsentKeys,
} from "./consent-key.js";
import { toBase64Url, toHex } from "./encoding.js";
import { LOCAL_KMS_KEYS, localDevKey } from "./local-kms.js";
import { keyMaterial, SecretKey } from "./keys.js";
import { randomBytes } from "./random.js";

const [one, two] = [randomBytes(32), randomBytes(32)];
const store = (...values: string[]) => {
  const asked: string[] = [];
  const secrets = {
    get: async (path: string, version?: string) => {
      asked.push(path);
      const n = version === undefined ? values.length : Number(version);
      if (!values[n - 1]) throw new Error("no such version");
      return { value: values[n - 1]!, version: String(n) };
    },
  } as unknown as SecretsPort;
  return { secrets, asked };
};
const mail = "Person@Example.test";
const hashOf = (raw: Uint8Array) =>
  addressHash(new SecretKey("k", "hmac-sha-256", raw), "email", mail);

describe("the group's consent key (PR-OH-49)", () => {
  it("has one place in every product's store", async () => {
    const { secrets, asked } = store(toHex(one));
    await loadConsentKeys(secrets, { appEnv: "PROD" });
    expect(asked).toEqual(["secrets/prod/kms/blind-index/consent"]);
    expect(consentKeySecretPath("uat")).toBe("secrets/uat/kms/blind-index/consent");
  });

  it("two products with the same key find each other's refusals, however it is written", async () => {
    const a = await loadConsentKeys(store(toHex(one)).secrets, { appEnv: "prod" });
    const b = await loadConsentKeys(store(toBase64Url(one)).secrets, { appEnv: "prod" });
    expect(consentHashes(a, "email", mail)).toEqual(consentHashes(b, "email", mail));
    expect(consentHashes(a, "email", mail)).toEqual([hashOf(one)]);
  });

  it("while it changes, first the old one writes and both are read, then the new one writes", async () => {
    const { secrets } = store(toHex(one), toHex(two));
    const first = await loadConsentKeys(secrets, { appEnv: "prod", write: "1", read: ["2"] });
    const then = await loadConsentKeys(secrets, { appEnv: "prod", write: "2", read: ["1"] });
    expect(consentHashes(first, "email", mail)).toEqual([hashOf(one), hashOf(two)]);
    expect(consentHashes(then, "email", mail)).toEqual([hashOf(two), hashOf(one)]);
    // What either writes, the other finds.
    expect(consentHashes(first, "email", mail)).toContain(consentHashes(then, "email", mail)[0]);
    const once = await loadConsentKeys(secrets, { appEnv: "prod", read: ["2"] });
    expect(once.otherConsentKeys).toEqual([]);
  });

  it("refuses a short key, a missing version and the public key of the local start", async () => {
    const at = (...v: string[]) => loadConsentKeys(store(...v).secrets, { appEnv: "prod" });
    await expect(at("abcd")).rejects.toThrow(/32 bytes/);
    await expect(
      loadConsentKeys(store(toHex(one)).secrets, { appEnv: "prod", read: ["2"] }),
    ).rejects.toThrow(/no such version/);
    const local = keyMaterial(localDevKey(LOCAL_KMS_KEYS.blindIndex));
    await expect(at(toHex(local))).rejects.toThrow(/public dev key/);
  });

  it("locally it is the same at every start", () => {
    expect(consentHashes(localConsentKeys(), "phone", "+91 98000 00001")).toEqual(
      consentHashes(localConsentKeys(), "phone", "+919800000001"),
    );
  });
});
