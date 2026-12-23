// PR-EQ-016 (R1-D-539): the client's address behind trusted proxies, for a rate-limit key. The
// left of `X-Forwarded-For` is whatever the client sent, so only entries a trusted proxy appended
// may decide the answer.
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { clientAddress, clientLimitKey } from "./client-address.js";

const C = "203.0.113.7";
const FORGED = ["198.51.100.1", "10.0.0.2, 10.0.0.3", "junk", ",,,", `${C}, 10.0.0.2`, "::1"];

describe("clientAddress with a count of proxies (PR-EQ-016)", () => {
  it("takes the entry the outermost trusted proxy appended, with a socket peer", () => {
    expect(clientAddress({ forwardedFor: C, peer: "10.0.0.2" }, { proxies: 1 })).toBe(C);
    expect(
      clientAddress({ forwardedFor: `${C}, 10.0.0.1`, peer: "10.0.0.2" }, { proxies: 2 }),
    ).toBe(C);
  });

  it("works without a peer, as in Next.js", () => {
    expect(clientAddress({ forwardedFor: C }, { proxies: 1 })).toBe(C);
    expect(clientAddress({ forwardedFor: `${C}, 10.0.0.1` }, { proxies: 2 })).toBe(C);
  });

  it("is never changed by what the client sent", () => {
    for (const f of FORGED) {
      expect(clientAddress({ forwardedFor: `${f}, ${C}` }, { proxies: 1 })).toBe(C);
      expect(
        clientAddress({ forwardedFor: `${f}, ${C}, 10.0.0.1`, peer: "10.0.0.2" }, { proxies: 2 }),
      ).toBe(C);
    }
  });

  it("with no proxy trusts only the socket", () => {
    expect(clientAddress({ forwardedFor: "198.51.100.1", peer: C }, { proxies: 0 })).toBe(C);
    expect(clientAddress({ forwardedFor: "198.51.100.1" }, { proxies: 0 })).toBeNull();
  });

  it("falls back to the peer, else null, when the header is shorter than the proxies or not an address", () => {
    for (const forwardedFor of [undefined, null, "", "junk", "999.1.1.1", "fe80::1%eth0"]) {
      expect(clientAddress({ forwardedFor, peer: "10.0.0.2" }, { proxies: 1 })).toBe("10.0.0.2");
      expect(clientAddress({ forwardedFor }, { proxies: 1 })).toBeNull();
    }
    expect(clientAddress({ forwardedFor: C }, { proxies: 2 })).toBeNull();
  });

  it("refuses a count that is not a whole number from 0 to 10", () => {
    for (const proxies of [-1, 1.5, 11, Number.NaN])
      expect(() => clientAddress({ forwardedFor: C }, { proxies })).toThrow(RangeError);
  });
});

describe("clientAddress with a list of proxy networks (PR-EQ-016)", () => {
  const trust = { networks: ["10.0.0.0/8", "2001:db8:1::/48", "192.0.2.10"] };

  it("walks from the socket to the first address that is not a proxy", () => {
    const f = `198.51.100.1, ${C}, 10.0.0.1`;
    expect(clientAddress({ forwardedFor: f, peer: "10.0.0.2" }, trust)).toBe(C);
    expect(clientAddress({ forwardedFor: C, peer: "2001:db8:1::5" }, trust)).toBe(C);
    expect(clientAddress({ forwardedFor: C, peer: "::ffff:192.0.2.10" }, trust)).toBe(C);
  });

  it("ignores the header when the socket itself is not a proxy", () => {
    expect(clientAddress({ forwardedFor: "10.0.0.9", peer: C }, trust)).toBe(C);
  });

  it("stops at an entry that is not an address, at the last proxy it could read", () => {
    expect(clientAddress({ forwardedFor: `${C}, junk`, peer: "10.0.0.2" }, trust)).toBe("10.0.0.2");
    expect(clientAddress({ forwardedFor: "10.0.0.1", peer: "10.0.0.2" }, trust)).toBe("10.0.0.1");
  });

  it("needs the peer, and well-formed networks", () => {
    expect(() => clientAddress({ forwardedFor: C }, trust)).toThrow(/peer/);
    for (const n of ["10.0.0.0/33", "junk/8", "2001:db8::/129", "", "10.0.0.0/", "10.0.0.0/8/8"])
      expect(() => clientAddress({ peer: C }, { networks: [n] })).toThrow(RangeError);
  });
});

describe("one form per address", () => {
  it("drops ports, unwraps IPv4-mapped IPv6 and compresses IPv6", () => {
    const one = (v: string) => clientAddress({ forwardedFor: v }, { proxies: 1 });
    expect(one(`${C}:51234`)).toBe(C);
    expect(one(`::ffff:${C}`)).toBe(C);
    expect(one("[2001:DB8:0:0::7]:443")).toBe("2001:db8::7");
    expect(one("2001:0db8::0007")).toBe("2001:db8::7");
  });

  it("reads a header that arrives as a list, and only its end", () => {
    expect(clientAddress({ forwardedFor: ["198.51.100.1", C] }, { proxies: 1 })).toBe(C);
    const long = `${"198.51.100.1, ".repeat(5000)}${C}`;
    expect(clientAddress({ forwardedFor: long }, { proxies: 1 })).toBe(C);
  });
});

describe("clientLimitKey: IPv6 per /64, IPv4 per address (owner, 23 Dec 2026; R1-D-541)", () => {
  const key = (v: string) => clientLimitKey({ forwardedFor: v }, { proxies: 1 });

  it("gives one key to every address of an IPv6 /64, and another to the next /64", () => {
    expect(key("2001:db8:1:2::7")).toBe("2001:db8:1:2::/64");
    expect(key("2001:db8:1:2:ffff:ffff:ffff:ffff")).toBe("2001:db8:1:2::/64");
    expect(key("[2001:DB8:1:2:a::1]:443")).toBe("2001:db8:1:2::/64");
    expect(key("2001:db8:1:3::7")).toBe("2001:db8:1:3::/64");
    expect(key("2001:db8::1:2:3:4")).toBe("2001:db8::/64");
    expect(key("1:0:0:2:3:4:5:6")).toBe("1:0:0:2::/64");
    expect(key("::1")).toBe("::/64");
  });

  it("keeps IPv4 per address, and counts an IPv4-mapped address as its IPv4 address", () => {
    expect(key(C)).toBe(C);
    expect(key(`::ffff:${C}`)).toBe(C);
    expect(key("::ffff:cb00:7107")).toBe(C);
    expect(key("203.0.113.8")).toBe("203.0.113.8");
  });

  it("is null when nothing trustworthy names the client, and never the client's own text", () => {
    expect(key("junk")).toBeNull();
    expect(clientLimitKey({ forwardedFor: "2001:db8::1" }, { proxies: 0 })).toBeNull();
    expect(key(`2001:db8:9:9::1, ${C}`)).toBe(C);
  });

  it("leaves the full address to clientAddress, for the audit ledger", () => {
    expect(clientAddress({ forwardedFor: "2001:db8:1:2::7" }, { proxies: 1 })).toBe(
      "2001:db8:1:2::7",
    );
  });
});

describe("PR-EQ-045: @infrabyx/tenancy/client-address", () => {
  it("is exported on its own and imports nothing but Node's own modules", async () => {
    const root = join(import.meta.dirname, "..");
    const pkg = JSON.parse(await readFile(join(root, "package.json"), "utf8")) as {
      exports: Record<string, { default?: string }>;
    };
    expect(pkg.exports["./client-address"]?.default).toBe("./dist/client-address.js");
    const src = await readFile(join(root, "src/client-address.ts"), "utf8");
    const imports = [...src.matchAll(/(?:from|import)\s*\(?\s*["']([^"']+)["']/g)].map((m) => m[1]);
    expect(imports).toEqual(["node:net"]);
  });
});
