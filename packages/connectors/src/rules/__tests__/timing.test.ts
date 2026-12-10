// The time limit bounds the engine's own work, not the host's load (PR-FBX-900; R1-D-412): a ZEN
// evaluation waiting out an event-loop stall is decided; a real overrun, a hung engine and an
// engine that cannot report its work stay UNDETERMINED (IPB-01 RULES: never default to allow).
import { afterAll, describe, expect, it } from "vitest";
import { fixtureInput, RULES_FIXTURE } from "@infrabyx/testing";
import { compiled, prepareTable, waitCeilingMs, ZenRuleEngine, zenWorkMs } from "../index.js";

const zen = new ZenRuleEngine();
afterAll(() => zen.dispose());
const t = prepareTable(RULES_FIXTURE);
const later = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const stall = (ms: number) => {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    /* a synchronous task holding the event loop */
  }
};

describe("RULES: the budget is the engine's own work (PR-FBX-900)", () => {
  it("a ZEN evaluation across a 250 ms event-loop stall is decided within a 200 ms budget", async () => {
    const c = await zen.compile(RULES_FIXTURE);
    const want = await c.evaluate(fixtureInput(), { timeoutMs: 200 });
    expect(want.outcome).not.toBe("UNDETERMINED");
    for (let i = 0; i < 5; i++) {
      // From a check-phase callback, so the loop's next turn runs its timers before it polls
      // for the native result: the order in which a stall used to make it UNDETERMINED.
      await new Promise<void>((r) => setImmediate(r));
      const p = c.evaluate(fixtureInput(), { timeoutMs: 200 });
      // Let the native evaluation start (the input check and the match step are microtasks),
      // then hold the event loop while it runs on the pool.
      for (let k = 0; k < 10; k++) await null;
      stall(250);
      expect(await p).toEqual(want);
    }
  });

  it("decides a late answer whose reported work is within the budget", async () => {
    const c = compiled(t, () => later(80, { rows: [0], workMs: 0.01 }), { reportsWork: true });
    expect((await c.evaluate(fixtureInput(), { timeoutMs: 20 })).outcome).toBe("MATCHED");
  });

  it("an overrun of the engine's own work is UNDETERMINED (timeout)", async () => {
    const c = compiled(t, () => ({ rows: [0], workMs: 21 }), { reportsWork: true });
    expect(await c.evaluate(fixtureInput(), { timeoutMs: 20 })).toMatchObject({
      outcome: "UNDETERMINED",
      reason: "timeout",
    });
  });

  it("a hung engine is UNDETERMINED at the wait ceiling", async () => {
    expect(waitCeilingMs(20)).toBe(1000);
    expect(waitCeilingMs(200)).toBe(2000);
    const c = compiled(t, () => new Promise<number[]>(() => undefined), { reportsWork: true });
    const t0 = Date.now();
    expect(await c.evaluate(fixtureInput(), { timeoutMs: 20 })).toMatchObject({
      outcome: "UNDETERMINED",
      reason: "timeout",
    });
    expect(Date.now() - t0).toBeGreaterThanOrEqual(990);
  });

  it("without reported work the clock from the call decides, as before", async () => {
    const unknown = compiled(t, () => later(60, { rows: [0], workMs: null }), {
      reportsWork: true,
    });
    expect((await unknown.evaluate(fixtureInput(), { timeoutMs: 20 })).outcome).toBe(
      "UNDETERMINED",
    );
    const plain = compiled(t, () => later(60, [0]));
    expect((await plain.evaluate(fixtureInput(), { timeoutMs: 20 })).reason).toBe("timeout");
    expect((await plain.evaluate(fixtureInput(), { timeoutMs: 500 })).outcome).toBe("MATCHED");
  });

  it("reads ZEN's performance figure, and nothing else, as milliseconds", () => {
    expect(zenWorkMs("9.3µs")).toBeCloseTo(0.0093);
    expect(zenWorkMs("1.3ms")).toBe(1.3);
    expect(zenWorkMs("2s")).toBe(2000);
    expect(zenWorkMs("120ns")).toBeCloseTo(0.00012);
    expect(zenWorkMs("fast")).toBeNull();
    expect(zenWorkMs(undefined)).toBeNull();
  });
});
