// PR-EQ-016: the cases pass for `clientLimitKey` in both kinds of trust, and fail for the usual wrong
// readings, so they catch what they are for.
import { describe, expect, it } from "vitest";
import { clientAddress, clientLimitKey } from "@infrabyx/tenancy";
import { clientAddressContractCases, type ClientKeyReader } from "./client-address.js";

const two = ["10.0.0.1", "10.0.0.2"] as const;

async function failing(read: ClientKeyReader): Promise<string[]> {
  const out: string[] = [];
  for (const c of clientAddressContractCases({ proxies: two }))
    await Promise.resolve(c.run(read)).catch(() => out.push(c.name));
  return out;
}

describe("clientAddressContractCases (PR-EQ-016)", () => {
  for (const c of clientAddressContractCases({ proxies: two }))
    it(`a count: ${c.name}`, () => c.run((r) => clientLimitKey(r, { proxies: 2 })));
  for (const c of clientAddressContractCases({ proxies: two, peer: false }))
    it(`a count without a peer: ${c.name}`, () => c.run((r) => clientLimitKey(r, { proxies: 2 })));
  for (const c of clientAddressContractCases({ proxies: two }))
    it(`networks: ${c.name}`, () => c.run((r) => clientLimitKey(r, { networks: ["10.0.0.0/8"] })));
  for (const c of clientAddressContractCases({ proxies: [] }))
    it(`no proxy, the socket: ${c.name}`, () => c.run((r) => clientLimitKey(r, { proxies: 0 })));
  for (const c of clientAddressContractCases({ proxies: two }))
    it(`a hashed key: ${c.name}`, () =>
      c.run((r) => `h:${clientLimitKey(r, { proxies: 2 }) ?? "unknown"}`));

  it("needs a socket peer when there is no proxy", () => {
    expect(() => clientAddressContractCases({ proxies: [], peer: false })).toThrow(/peer/);
  });

  it("refuses the first entry, the usual reading", async () => {
    expect(await failing((r) => r.forwardedFor.split(",")[0]!.trim())).toEqual(
      expect.arrayContaining([expect.stringMatching(/the client sent never changes/)]),
    );
  });

  it("refuses one key for each IPv6 address", async () => {
    expect(await failing((r) => clientAddress(r, { proxies: 2 }))).toEqual([
      expect.stringMatching(/IPv6 .*\/64/),
    ]);
  });

  it("refuses an IPv4-mapped address kept as IPv6, and one key for everyone", async () => {
    expect(await failing((r) => r.forwardedFor.split(",").at(-2)?.trim() ?? null)).toEqual(
      expect.arrayContaining([expect.stringMatching(/IPv4-mapped/)]),
    );
    expect(await failing(() => "one")).toEqual(
      expect.arrayContaining([expect.stringMatching(/IPv4 .*per address/)]),
    );
  });
});
