// Client-address contract cases (EquatorCl PR-EQ-016; R1-D-539, R1-D-541; IPB-02 rate limits). A
// product runs them against its own function, so the trust is proved where it is configured: each
// client gets its own key, and nothing the client writes into `X-Forwarded-For` changes it. Keys
// are compared with each other, so a product may hash or prefix them.
import { expect } from "vitest";
import type { ContractCase } from "./contract.js";

/** The product's own rate-limit key for a request: the header as received and, when it has one, the socket's peer. */
export type ClientKeyReader = (request: {
  forwardedFor: string;
  peer?: string;
}) => string | null | Promise<string | null>;

export interface ClientAddressFixtures {
  /** The addresses of the proxies in front of the app, outermost first; empty when there is none. */
  proxies: readonly string[];
  /** False for an app that has no socket peer (Next.js behind a proxy); default true. */
  peer?: boolean;
}

const CLIENT = "203.0.113.7";
const OTHER = "203.0.113.8";
const V6 = "2001:db8:1:2::7";

export function clientAddressContractCases(
  fx: ClientAddressFixtures,
): Array<ContractCase<ClientKeyReader>> {
  const nearest = fx.proxies.at(-1);
  if (nearest === undefined && fx.peer === false)
    throw new RangeError("with no proxy in front, only the socket's peer names the client");
  /** What the app receives when `client` sends `sent` as its own header. */
  const through = (client: string, sent?: string) => ({
    forwardedFor: [
      ...(sent === undefined ? [] : [sent]),
      ...(nearest === undefined ? [] : [client, ...fx.proxies.slice(0, -1)]),
    ].join(", "),
    ...(fx.peer === false ? {} : { peer: nearest ?? client }),
  });
  const forged = [
    "198.51.100.1",
    "198.51.100.1, 198.51.100.2, 198.51.100.3",
    OTHER,
    V6,
    fx.proxies.join(", "),
    "127.0.0.1",
    "::1",
    "unknown",
    ",,",
    "",
    Array.from({ length: 200 }, () => "198.51.100.1").join(", "),
  ];
  return [
    {
      name: "IPv4 clients are limited per address (PR-EQ-016)",
      async run(key) {
        const mine = await key(through(CLIENT));
        expect(mine).toBeTruthy();
        expect(await key(through(CLIENT))).toBe(mine);
        expect(await key(through(OTHER))).not.toBe(mine);
      },
    },
    {
      name: "an X-Forwarded-For the client sent never changes the key (PR-EQ-016)",
      async run(key) {
        for (const client of [CLIENT, V6]) {
          const mine = await key(through(client));
          for (const sent of forged) expect(await key(through(client, sent)), sent).toBe(mine);
        }
      },
    },
    {
      name: "IPv6 clients are limited per /64, not per address (PR-EQ-016)",
      async run(key) {
        const mine = await key(through(V6));
        expect(mine).toBeTruthy();
        for (const same of ["2001:db8:1:2::8", "2001:db8:1:2:ffff:ffff:ffff:ffff"])
          expect(await key(through(same)), same).toBe(mine);
        for (const other of ["2001:db8:1:3::7", "2001:db8:2:2::7", CLIENT])
          expect(await key(through(other)), other).not.toBe(mine);
      },
    },
    {
      name: "an IPv4-mapped IPv6 address counts as its IPv4 address (PR-EQ-016)",
      async run(key) {
        const mine = await key(through(CLIENT));
        for (const same of [`::ffff:${CLIENT}`, "::FFFF:cb00:7107"])
          expect(await key(through(same)), same).toBe(mine);
        expect(await key(through(`::ffff:${OTHER}`))).not.toBe(mine);
      },
    },
  ];
}
