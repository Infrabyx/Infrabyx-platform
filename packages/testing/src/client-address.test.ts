// PR-EQ-016: the cases pass for `clientAddress` in both kinds of trust, and fail for the usual
// reading (the first entry), so they catch what they are for.
import { describe, expect, it } from "vitest";
import { clientAddress } from "@infrabyx/tenancy";
import { clientAddressContractCases } from "./client-address.js";

const two = ["10.0.0.1", "10.0.0.2"] as const;

describe("clientAddressContractCases (PR-EQ-016)", () => {
  for (const c of clientAddressContractCases({ proxies: two }))
    it(`a count: ${c.name}`, () => c.run((r) => clientAddress(r, { proxies: 2 })));
  for (const c of clientAddressContractCases({ proxies: two, peer: false }))
    it(`a count without a peer: ${c.name}`, () => c.run((r) => clientAddress(r, { proxies: 2 })));
  for (const c of clientAddressContractCases({ proxies: two }))
    it(`networks: ${c.name}`, () => c.run((r) => clientAddress(r, { networks: ["10.0.0.0/8"] })));

  it("refuses the first entry, the usual reading", async () => {
    const [genuine, spoofed] = clientAddressContractCases({ proxies: two });
    const first = (r: { forwardedFor: string }) => r.forwardedFor.split(",")[0]!.trim();
    await genuine!.run(first);
    await expect(spoofed!.run(first)).rejects.toThrow();
  });
});
