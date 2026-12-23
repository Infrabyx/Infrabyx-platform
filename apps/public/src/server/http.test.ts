// PR-EQ-016 (R1-D-539, R1-D-541): the form limiter's key is the visitor's address as the trusted
// proxies saw it. Nothing the visitor sends (an X-Forwarded-For of their own, another User-Agent)
// gives a new key.
import { createServer, get } from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it, vi } from "vitest";
import { clientAddressContractCases } from "@infrabyx/testing";
import { clientKey, resetUnnamedWarning } from "./http.ts";
import { PEER_HEADER, trackPeer } from "./peer.ts";

const post = (headers: Record<string, string>) =>
  new Request("https://group.example.org/api/feedback", { method: "POST", headers });

const lines: string[] = [];
const key = (headers: Record<string, string>, proxies: number) =>
  clientKey(post(headers), proxies, (l) => lines.push(l));

afterEach(() => {
  lines.length = 0;
  resetUnnamedWarning();
  vi.useRealTimers();
});

describe("clientKey (PR-EQ-016)", () => {
  for (const c of clientAddressContractCases({ proxies: ["10.0.0.1"], peer: false }))
    it(c.name, () => c.run((r) => key({ "x-forwarded-for": r.forwardedFor }, 1)));

  it("is not changed by the User-Agent", () => {
    const f = "203.0.113.7";
    expect(key({ "x-forwarded-for": f, "user-agent": "a" }, 1)).toBe(
      key({ "x-forwarded-for": f, "user-agent": "b" }, 1),
    );
  });

  it("is one shared key when no trusted proxy names the visitor, and says so without an address", () => {
    const shared = key({}, 1);
    expect(key({ "x-forwarded-for": "junk 203.0.113.9" }, 1)).toBe(shared);
    expect(key({ "x-forwarded-for": "203.0.113.7" }, 2)).toBe(shared);
    expect(lines).toHaveLength(1);
    expect(JSON.parse(lines[0]!)).toMatchObject({ level: "warn", trusted_proxies: 1 });
    expect(lines[0]).toContain("APP_TRUSTED_PROXIES");
    expect(lines[0]).not.toMatch(/203\.0\.113|junk/);
  });

  it("repeats the warning after ten minutes, not for every request", () => {
    vi.useFakeTimers();
    key({}, 1);
    vi.advanceTimersByTime(9 * 60_000);
    key({}, 1);
    expect(lines).toHaveLength(1);
    vi.advanceTimersByTime(2 * 60_000);
    key({}, 1);
    expect(lines).toHaveLength(2);
  });

  it("does not warn when a proxy names the visitor", () => {
    key({ "x-forwarded-for": "203.0.113.7" }, 1);
    expect(lines).toEqual([]);
  });

  it("never reads a peer header the visitor sent while the socket is not tracked", () => {
    expect(key({ [PEER_HEADER]: "203.0.113.7" }, 0)).toBe(key({}, 0));
  });
});

describe("no proxy in front: the socket address (owner, 23 Dec 2026)", () => {
  it("replaces what the visitor sent, and marks a header no proxy sent", async () => {
    const stop = trackPeer();
    const seen: Array<Record<string, string>> = [];
    const server = createServer((req, res) => {
      seen.push(req.headers as Record<string, string>);
      res.end();
    });
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const send = (headers: Record<string, string>) =>
      new Promise<void>((done, fail) => {
        const { port } = server.address() as AddressInfo;
        get({ host: "127.0.0.1", port, headers, agent: false }, (res) => {
          res.resume().on("end", done);
        }).on("error", fail);
      });
    try {
      await send({ "X-Infrabyx-Peer": "198.51.100.1", "X-Forwarded-For": "198.51.100.2" });
      await send({});
      expect(seen[0]![PEER_HEADER]).toBe("127.0.0.1");
      expect(seen[1]!["x-forwarded-for"]).toBe("");
      const direct = key(seen[0]!, 0);
      expect(key(seen[1]!, 0)).toBe(direct);
      expect(key({ [PEER_HEADER]: "203.0.113.8" }, 0)).not.toBe(direct);
      expect(lines).toEqual([]);
      key(seen[1]!, 1);
      expect(lines).toHaveLength(1);
    } finally {
      stop();
      await new Promise((r) => server.close(r));
    }
  });
});
