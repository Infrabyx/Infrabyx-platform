// Certificate pinning for phone apps (PR-UDF-101; R1-D-756; IPB-02-50): what a build refuses, and
// what is written into the two native projects. `withMods` stands for `expo/config-plugins`; the
// same calls were tried with Expo's own library of SDK 57 (R1-D-756).
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  androidNetworkSecurity,
  authorityPin,
  certificatePins,
  iosTransportSecurity,
  pinsMatchChain,
  withCertificatePins,
  type CertificatePins,
} from "./expo-pinning.js";
import { mtlsTestAuthority } from "./mtls-test.js";

const now = new Date("2027-01-01T00:00:00Z");
const pin = (n: number) => Buffer.alloc(32, n).toString("base64");
const good = {
  profile: "production",
  hosts: ["api.example.in"],
  pins: [pin(1), pin(2)],
  expires: "2027-12-31",
  now,
};
const pins = certificatePins(good)!;

describe("the pins of a build", () => {
  it("are taken as they are when they are complete", () => {
    expect(pins).toEqual({
      hosts: ["api.example.in"],
      pins: [pin(1), pin(2)],
      expires: "2027-12-31",
    });
  });

  it("only a development or preview build may name none; half of them never pass", () => {
    const none = { hosts: [], pins: [], expires: undefined, now };
    expect(certificatePins({ ...none, profile: "development" })).toBeNull();
    expect(certificatePins({ ...none, profile: "preview" })).toBeNull();
    for (const profile of ["production", "staging", "Preview", ""])
      expect(() => certificatePins({ ...none, profile })).toThrow(/no host is named/);
    expect(() => certificatePins({ ...good, profile: "preview", pins: [] })).toThrow(
      /two different/,
    );
  });

  it.each([
    ["one pin", { pins: [pin(1)] }, /two different pins/],
    ["the same pin twice", { pins: [pin(1), pin(1)] }, /two different pins/],
    ["a pin in hex", { pins: [pin(1), "ab".repeat(32)] }, /no SHA-256/],
    [
      "a pin that is too short",
      { pins: [pin(1), Buffer.alloc(31).toString("base64")] },
      /no SHA-256/,
    ],
    ["a second spelling of a pin", { pins: [pin(1), `${pin(0).slice(0, 42)}B=`] }, /no SHA-256/],
    ["an address for a host", { hosts: ["https://api.example.in"] }, /no host name/],
    ["a wildcard", { hosts: ["*.example.in"] }, /no host name/],
    ["markup in a host", { hosts: ['a.in"/><x'] }, /no host name/],
    ["an IP address", { hosts: ["10.0.0.1"] }, /no host name/],
    ["a host twice", { hosts: ["a.example.in", "a.example.in"] }, /named twice/],
    ["a day that does not exist", { expires: "2027-02-30" }, /YYYY-MM-DD/],
    ["a day too near", { expires: "2027-03-01" }, /at least 90/],
    ["a day too far", { expires: "2029-06-01" }, /at most 731/],
  ])("%s ends the build", (_n, change, message) => {
    expect(() => certificatePins({ ...good, ...change })).toThrow(message);
  });
});

describe("pins of authorities", () => {
  const ca = mtlsTestAuthority({ CN: "Test CA" });
  const other = mtlsTestAuthority({ CN: "Other CA" });
  const leaf = ca.issue({ CN: "api.example.in" });

  it("is the SHA-256 of the authority's public key, and none of a server's own certificate", () => {
    expect(authorityPin(ca.certPem)).toMatch(/^[A-Za-z0-9+/]{43}=$/);
    expect(authorityPin(ca.certPem)).not.toBe(authorityPin(other.certPem));
    expect(() => authorityPin(leaf.certPem)).toThrow(/no certificate of an authority/);
  });

  it("says whether phones will reach the server", () => {
    const mine = { pins: [pin(1), authorityPin(ca.certPem)] };
    expect(pinsMatchChain(mine, [leaf.certPem, ca.certPem])).toBe(true);
    expect(pinsMatchChain(mine, [leaf.certPem, other.certPem])).toBe(false);
    expect(pinsMatchChain(mine, [leaf.certPem])).toBe(false);
  });
});

/** Steps as Expo runs them: each gets the result of the one before. */
function withMods() {
  const steps: Record<string, ((s: never) => unknown)[]> = { ios: [], manifest: [], android: [] };
  const plugins = {
    withInfoPlist: (c: unknown, f: never) => (steps["ios"]!.push(f), c),
    withAndroidManifest: (c: unknown, f: never) => (steps["manifest"]!.push(f), c),
    withDangerousMod: (c: unknown, [p, f]: [string, never]) => (steps[p]!.push(f), c),
  };
  const run = async (kind: string, modResults: unknown, root = "") => {
    let s = { modRequest: { platformProjectRoot: root }, modResults };
    for (const f of steps[kind]!) s = (await f(s as never)) as typeof s;
    return s.modResults;
  };
  return { plugins, steps, run };
}

describe("the native projects", () => {
  it("Android gets the file and its name in the manifest", async () => {
    const root = mkdtempSync(join(tmpdir(), "pins-"));
    try {
      const m = withMods();
      const config = { name: "app" };
      expect(withCertificatePins(config, pins, m.plugins)).toBe(config);
      await m.run("android", null, root);
      const xml = readFileSync(
        join(root, "app/src/main/res/xml/infrabyx_network_security.xml"),
        "utf8",
      );
      expect(xml).toBe(androidNetworkSecurity(pins));
      expect(xml).toContain('<pin-set expiration="2027-12-31">');
      expect(xml.match(/<pin digest="SHA-256">/g)).toHaveLength(2);
      expect(xml).not.toContain('cleartextTrafficPermitted="true"');
      const app = () => ({ manifest: { application: [{ $: {} as Record<string, string> }] } });
      const key = "android:networkSecurityConfig";
      const done = (await m.run("manifest", app())) as ReturnType<typeof app>;
      expect(done.manifest.application[0]!.$[key]).toBe("@xml/infrabyx_network_security");
      // Once more on the same project changes nothing; somebody else's file is never replaced.
      await m.run("manifest", done);
      const theirs = app();
      theirs.manifest.application[0]!.$[key] = "@xml/theirs";
      await expect(m.run("manifest", theirs)).rejects.toThrow(/already has @xml\/theirs/);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("iOS keeps what is there and adds the hosts", () => {
    const there = {
      NSAllowsLocalNetworking: true,
      NSPinnedDomains: { "pay.example.in": { NSIncludesSubdomains: true } },
    };
    const both: CertificatePins = { ...pins, hosts: ["api.example.in", "files.example.in"] };
    const ats = iosTransportSecurity(there, both) as typeof there;
    expect(ats.NSAllowsLocalNetworking).toBe(true);
    expect(Object.keys(ats.NSPinnedDomains)).toEqual([
      "pay.example.in",
      "api.example.in",
      "files.example.in",
    ]);
    expect(ats.NSPinnedDomains).toMatchObject({
      "api.example.in": {
        NSIncludesSubdomains: false,
        NSPinnedCAIdentities: [{ "SPKI-SHA256-BASE64": pin(1) }, { "SPKI-SHA256-BASE64": pin(2) }],
      },
    });
    expect(() => iosTransportSecurity(ats, pins)).toThrow(/pinned by something else/);
    expect(() => iosTransportSecurity({ NSAllowsArbitraryLoads: true }, pins)).toThrow(
      /any connection/,
    );
  });

  it("a build without pins is left alone", () => {
    const m = withMods();
    withCertificatePins({}, null, m.plugins);
    expect(Object.values(m.steps).flat()).toEqual([]);
  });
});
