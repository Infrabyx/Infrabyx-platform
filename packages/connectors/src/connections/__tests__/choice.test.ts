// The choice of a vendor in the settings (group C; R1-D-760).
import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import { defaultRegistry as registry } from "@infrabyx/config/settings";
import { PORT_CATALOGUE, type Port, type PortHealth } from "@infrabyx/contracts/ports";
import { HCaptchaCaptcha } from "../../captcha/siteverify.js";
import {
  assertConnectionChoice,
  chosenPort,
  connectionKey,
  connectionLine,
  connectionLines,
  connectionOrder,
  CONNECTIONS,
  connectionService,
  connectionTester,
  kycOrderBySetting,
  type ConnectionFacts,
} from "../index.js";

const status = JSON.parse(
  readFileSync(new URL("../../../sandbox-status.json", import.meta.url), "utf8"),
) as { adapters: Record<string, { offBy?: string[] }>; hermetic: Record<string, unknown> };

const ALL = new Set(CONNECTIONS.flatMap((c) => c.vendors.map((v) => v.adapter)));
const facts = (o: Partial<ConnectionFacts> = {}): ConnectionFacts => ({
  chosen: () => [],
  provider: (key) => registry.require(key).default as string,
  isOn: () => true,
  built: ALL,
  unproven: new Set(),
  env: "dev",
  ...o,
});

describe("the list of services", () => {
  it("names known ports, adapters and switches, and each service once", () => {
    const names = CONNECTIONS.map((c) => c.service);
    expect(new Set(names).size).toBe(names.length);
    for (const c of CONNECTIONS) {
      expect(Object.keys(PORT_CATALOGUE)).toContain(c.port);
      expect(registry.require(connectionKey(c.service))).toMatchObject({
        mc: "R4",
        tier: "TENANT",
      });
      for (const v of c.vendors) {
        const known = status.adapters[v.adapter] ?? status.hermetic[v.adapter];
        expect(known, v.adapter).toBeDefined();
        if (v.enabledBy)
          expect(registry.require(v.enabledBy)).toMatchObject({ default: false, mc: "R4" });
        // A switch that the sandbox list names is the one the page shows.
        const off = status.adapters[v.adapter]?.offBy;
        if (off) expect(off).toContain(v.enabledBy);
      }
    }
  });
});

describe("the choice", () => {
  it("changes nothing while nobody has chosen: the platform's own setting counts", async () => {
    for (const [service, usual] of Object.entries({
      email: "ses",
      sms: "msg91",
      whatsapp: "gupshup",
      push: "expo",
      esign: "leegality",
    })) {
      expect(connectionService(service)!.provider).toBe(`int.${service}.provider`);
      expect(await connectionOrder(service, facts())).toEqual([usual]);
    }
    const mail = facts({ provider: () => "mailpit", built: new Set([...ALL, "mailpit"]) });
    expect(await connectionLine("email", mail)).toMatchObject({ chosen: false, inUse: "mailpit" });
    // The one that the platform names is off or not built: nobody else takes the call.
    await expect(
      connectionOrder("whatsapp", facts({ built: new Set(["meta-cloud"]) })),
    ).rejects.toMatchObject({ meta: { reason: "no_connection" } });
    // Without such a setting the list's order counts.
    expect(await connectionOrder("captcha", facts())).toEqual(["turnstile", "hcaptcha"]);
  });

  it("follows the tenant's order", async () => {
    const f = facts({ chosen: () => ["gupshup-sms", "msg91"] });
    expect(await connectionOrder("sms", f)).toEqual(["gupshup-sms", "msg91"]);
    expect(await connectionLine("sms", f)).toMatchObject({ chosen: true, inUse: "gupshup-sms" });
  });

  it("uses no vendor that is off, not built, or not tried from staging upwards", async () => {
    const line = await connectionLine(
      "credit_bureau",
      facts({
        isOn: (k) => k !== "int.bureau.cibil.enabled",
        built: new Set(["cibil", "experian", "equifax"]),
        unproven: new Set(["experian"]),
        env: "staging",
      }),
    );
    expect(line.vendors.map((v) => [v.adapter, v.state])).toEqual([
      ["cibil", "off"],
      ["experian", "not_tried"],
      ["equifax", "ready"],
      ["crif", "not_built"],
    ]);
    expect(line.inUse).toBe("equifax");
  });

  it("refuses when the chosen vendors cannot be used, and takes nobody else", async () => {
    const f = facts({ chosen: () => ["msg91"], built: new Set(["gupshup-sms"]) });
    await expect(connectionOrder("sms", f)).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "no_connection" },
    });
    expect((await connectionLine("sms", f)).inUse).toBeNull();
    // CKYC has one vendor: where the product has not built it, a call is refused.
    await expect(connectionOrder("kyc_ckyc", facts({ built: new Set() }))).rejects.toMatchObject({
      meta: { reason: "no_connection" },
    });
  });

  it("refuses an unknown or doubled name before it is stored", () => {
    expect(() => assertConnectionChoice("sms", ["gupshup-sms", "msg91"])).not.toThrow();
    expect(() => assertConnectionChoice("sms", [])).not.toThrow();
    for (const bad of [["twilio"], ["msg91", "msg91"], ["cibil"]])
      expect(() => assertConnectionChoice("sms", bad)).toThrow(/there is msg91, gupshup-sms/);
    expect(() => assertConnectionChoice("nothing", [])).toThrow(RangeError);
  });

  it("gives the KYC router its order, method by method", async () => {
    const order = kycOrderBySetting(() =>
      facts({ chosen: (s) => (s === "kyc_pan" ? ["cashfree-kyc"] : []) }),
    );
    expect(await order("pan")).toEqual(["cashfree-kyc"]);
    // Nobody has chosen: the router's own order counts.
    expect(await order("face_match")).toBeUndefined();
    expect(await order("aml_screen")).toBeUndefined();
  });

  it("shows names and states only", async () => {
    for (const l of await connectionLines(facts()))
      for (const v of l.vendors)
        expect(Object.keys(v).sort()).toEqual(["adapter", "name", "on", "place", "state", "tried"]);
  });
});

const port = (health: () => Promise<PortHealth>): Port => ({
  descriptor: { port: "SMS", adapter: "msg91" } as Port["descriptor"],
  health,
});

describe("a port chosen at each call, and its test button", () => {
  it("answers the vendor of the moment, and one by name for what it already holds", async () => {
    const adapters = {
      msg91: port(() => Promise.reject(new Error())),
      "gupshup-sms": port(() => Promise.reject(new Error())),
    };
    let chosen: string[] = ["msg91"];
    const sms = chosenPort({
      service: "sms",
      adapters,
      facts: () => facts({ chosen: () => chosen }),
    });
    expect(await sms.now()).toBe(adapters.msg91);
    chosen = ["gupshup-sms", "msg91"];
    expect(await sms.now()).toBe(adapters["gupshup-sms"]);
    expect(sms.at("msg91")).toBe(adapters.msg91);
    expect(() => sms.at("toString")).toThrow(/not built here/);
  });

  it("says so when a vendor has no question for a test", async () => {
    const captcha = new HCaptchaCaptcha({ enabled: () => true, secret: () => "s" });
    const test = connectionTester({ adapters: { hcaptcha: captcha } });
    expect(await test("hcaptcha")).toMatchObject({ status: "up", asked: false });
  });

  it("asks a vendor at most once in ten seconds and never passes on its error", async () => {
    let t = 0;
    const health = vi
      .fn<() => Promise<PortHealth>>()
      .mockResolvedValueOnce({ status: "up", latency_ms: 12, checked_at: "2026-12-29T00:00:00Z" })
      .mockRejectedValue(new Error("https://vendor.example/secret"));
    const test = connectionTester({ adapters: { msg91: port(health) }, now: () => new Date(t) });
    expect(await test("msg91")).toMatchObject({ adapter: "msg91", status: "up", latencyMs: 12 });
    await test("msg91");
    expect(health).toHaveBeenCalledTimes(1);
    t = 11_000;
    const r = await test("msg91");
    expect(r).toMatchObject({ status: "down", asked: true });
    expect(JSON.stringify(r)).not.toContain("secret");
    await expect(test("constructor")).rejects.toThrow(RangeError);
  });
});
