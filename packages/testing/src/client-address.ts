// Client-address contract cases (EquatorCl PR-EQ-016; R1-D-539; IPB-02 rate limits). A product runs
// them against its own function, so the trust is proved where it is configured: the client's
// address comes out, and nothing the client writes into `X-Forwarded-For` changes it.
import { expect } from "vitest";
import type { ContractCase } from "./contract.js";

/** The product's own reading of a request: the header as received and, when it has one, the socket's peer. */
export type ClientAddressReader = (request: {
  forwardedFor: string;
  peer?: string;
}) => string | null | Promise<string | null>;

export interface ClientAddressFixtures {
  /** The addresses of the proxies in front of the app, outermost first; at least one. */
  proxies: readonly [string, ...string[]];
  /** False for an app that has no socket peer (Next.js); default true. */
  peer?: boolean;
}

const CLIENT = "203.0.113.7";
const OTHER = "203.0.113.8";

export function clientAddressContractCases(
  fx: ClientAddressFixtures,
): Array<ContractCase<ClientAddressReader>> {
  const appended = fx.proxies.slice(0, -1);
  const peer = fx.proxies[fx.proxies.length - 1]!;
  /** What the app receives when `client` sends `sent` as its own header. */
  const through = (client: string, sent?: string) => ({
    forwardedFor: [...(sent === undefined ? [] : [sent]), client, ...appended].join(", "),
    ...(fx.peer === false ? {} : { peer }),
  });
  const forged = [
    "198.51.100.1",
    "198.51.100.1, 198.51.100.2, 198.51.100.3",
    OTHER,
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
      name: "the client's address comes out from behind the proxies (PR-EQ-016)",
      async run(read) {
        expect(await read(through(CLIENT))).toBe(CLIENT);
        expect(await read(through(OTHER))).toBe(OTHER);
      },
    },
    {
      name: "an X-Forwarded-For the client sent never changes the result (PR-EQ-016)",
      async run(read) {
        for (const sent of forged) expect(await read(through(CLIENT, sent)), sent).toBe(CLIENT);
      },
    },
  ];
}
