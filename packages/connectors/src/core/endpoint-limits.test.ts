// Limits per group of endpoints, and the check of a caller's address (Operations Hub PR-OH-33).
import { describe, expect, it } from "vitest";
import { createEgress, EndpointLimits, ipAllowed } from "../index.js";

describe("EndpointLimits", () => {
  it("counts each group on its own and says how long to wait", () => {
    let now = 0;
    const l = new EndpointLimits({ contacts: { perSecond: 2 }, rest: { perHour: 2 } }, () => now);
    expect([l.take("contacts"), l.take("contacts"), l.take("contacts")]).toEqual([0, 0, 1000]);
    expect([l.take("rest"), l.take("rest")]).toEqual([0, 0]);
    now = 400;
    expect(l.take("contacts")).toBe(600);
    now = 1000;
    expect(l.take("contacts")).toBe(0);
    expect(l.take("rest")).toBe(3_599_000);
    now = 3_600_000;
    expect(l.take("rest")).toBe(0);
  });
  it("holds every span of a group, and a group without a limit is free", () => {
    let now = 0;
    const l = new EndpointLimits({ a: { perSecond: 1, perMinute: 2 }, free: {} }, () => now);
    expect(l.take("a")).toBe(0);
    now = 1000;
    expect(l.take("a")).toBe(0);
    now = 2000;
    expect(l.take("a")).toBe(58_000);
    for (let i = 0; i < 50; i++) expect(l.take("free")).toBe(0);
  });
  it("refuses a limit that is not a whole number and a group it does not know", () => {
    for (const perSecond of [0, 1.5, -1, Number.NaN])
      expect(() => new EndpointLimits({ a: { perSecond } })).toThrow(/whole number/);
    const l = new EndpointLimits({ a: { perSecond: 1 } }) as EndpointLimits<string>;
    for (const g of ["b", "toString"]) expect(() => l.take(g)).toThrow(/no limit/);
  });
});

describe("createEgress with a limit for each group", () => {
  const make = (maxWaitMs?: number) => {
    let now = 0;
    const slept: number[] = [];
    const egress = createEgress({
      port: "EMAIL",
      adapter: "x",
      allow: ["api.example.com"],
      sleep: async (ms) => {
        slept.push(ms);
        now += ms;
      },
      fetchImpl: async () => new Response("{}"),
      endpointLimits: {
        limits: new EndpointLimits({ contacts: { perSecond: 1 }, rest: { perHour: 1 } }, () => now),
        groupOf: (u) => (u.pathname.startsWith("/contacts") ? "contacts" : "rest"),
        ...(maxWaitMs === undefined ? {} : { maxWaitMs }),
      },
    });
    return { egress, slept };
  };
  it("waits for a short limit, and refuses at once when the wait would be too long", async () => {
    const { egress, slept } = make();
    await egress("https://api.example.com/contacts/1");
    await egress("https://api.example.com/contacts/2");
    expect(slept).toEqual([1000]);
    await egress("https://api.example.com/lists");
    await expect(egress("https://api.example.com/lists")).rejects.toMatchObject({
      code: "IPB-PORT-002",
      meta: { reason: "endpoint_limit", group: "rest" },
    });
    expect(slept).toEqual([1000]);
  });
  it("never waits when the caller says so", async () => {
    const { egress } = make(0);
    await egress("https://api.example.com/contacts/1");
    await expect(egress("https://api.example.com/contacts/2")).rejects.toMatchObject({
      code: "IPB-PORT-002",
    });
  });
});

it("ipAllowed is exported: IPv4 networks and single addresses, nothing else", () => {
  expect(ipAllowed("::ffff:10.1.2.3", ["10.1.0.0/16"])).toBe(true);
  expect(ipAllowed("10.2.0.1", ["10.1.0.0/16", "192.0.2.7"])).toBe(false);
  expect(ipAllowed("192.0.2.7", ["192.0.2.7"])).toBe(true);
  for (const bad of [undefined, "", "2001:db8::1", "10.1.2"])
    expect(ipAllowed(bad, ["0.0.0.0/0"])).toBe(false);
});
