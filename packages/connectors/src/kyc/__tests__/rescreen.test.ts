// PR-EQ-024 (R1-D-570): the re-screening job, against the fake's dated lists.
import { describe, expect, it } from "vitest";
import { FakeKyc, fakeAmlLists, type FakeAmlLists } from "@infrabyx/testing";
import { AML_LIST_CODES } from "@infrabyx/contracts/ports";
import {
  AmlRescreen,
  amlHitKey,
  type AmlOutcome,
  type AmlRescreenOptions,
  type AmlSubject,
} from "../rescreen.js";

const now = new Date("2026-12-23T03:00:00Z");

function setup(names: string[], o: Partial<AmlRescreenOptions> & { aml?: FakeAmlLists } = {}) {
  const subjects: AmlSubject[] = names.map((name, i) => ({
    ref: `cust_${String(i).padStart(3, "0")}`,
    party: { name, kind: "individual" },
    last: null,
  }));
  const recorded: AmlOutcome[] = [];
  const { aml = fakeAmlLists("2026-12-22"), ...rest } = o;
  const job = new AmlRescreen({
    port: new FakeKyc({ aml, now: () => now }),
    source: {
      page: async (_t, after, limit) =>
        subjects.filter((s) => after === null || s.ref > after).slice(0, limit),
      record: async (_t, out) => {
        recorded.push(out);
        const s = subjects.find((x) => x.ref === out.ref)!;
        s.last = {
          at: now.toISOString(),
          outcome: out.outcome,
          hitKeys: out.result.hits.map(amlHitKey),
        };
      },
    },
    required: AML_LIST_CODES,
    maxListAgeDays: 2,
    pageSize: 2,
    now: () => now,
    ...rest,
  });
  return { job, recorded, subjects };
}

describe("AmlRescreen", () => {
  it("screens every customer over several pages; a near match is a hit, and new only once", async () => {
    const t = setup(["Asha Rao", "Kestreli Zorvan", "Ravi Iyer", "Meera Shah", "Nisha Kapoor"]);
    expect(await t.job.run("tnt_a")).toEqual({
      seen: 5,
      notDue: 0,
      clear: 4,
      hit: 1,
      incomplete: 0,
      failed: 0,
      stopped: false,
    });
    const hit = t.recorded.find((r) => r.outcome === "hit")!;
    expect(hit.newHits.map((h) => h.list)).toEqual(["OFAC", "EU"]);

    expect(await t.job.run("tnt_a")).toMatchObject({ seen: 5, notDue: 5 });

    t.subjects[1]!.last = { ...t.subjects[1]!.last!, at: "2026-12-22T23:59:00Z" };
    expect(await t.job.run("tnt_a")).toMatchObject({ notDue: 4, hit: 1 });
    expect(t.recorded.at(-1)).toMatchObject({ outcome: "hit", newHits: [] });
  });

  it("a missing or an old list makes the screening incomplete, never clear, and it stays due", async () => {
    const all = fakeAmlLists("2026-12-22");
    const missing = setup(["Asha Rao", "Listed Person"], {
      aml: { ...all, lists: all.lists.filter((l) => l.list !== "MHA_UAPA") },
    });
    expect(await missing.job.run("tnt_a")).toMatchObject({ clear: 0, hit: 0, incomplete: 2 });
    expect(missing.recorded[0]!.coverage).toEqual({
      complete: false,
      missing: ["MHA_UAPA"],
      stale: [],
    });
    // The hits of an incomplete answer are still handed over.
    expect(missing.recorded[1]!.newHits).toHaveLength(1);
    expect(await missing.job.run("tnt_a")).toMatchObject({ notDue: 0, incomplete: 2 });

    const old = setup(["Asha Rao"], { aml: fakeAmlLists("2026-12-20") });
    expect(await old.job.run("tnt_a")).toMatchObject({ incomplete: 1 });
    expect(old.recorded[0]!.coverage.stale).toEqual([...AML_LIST_CODES]);

    // An answer without dates (an adapter of before this change) covers nothing.
    const undated = setup(["Asha Rao"], { port: new FakeKyc() });
    expect(await undated.job.run("tnt_a")).toMatchObject({ clear: 0, incomplete: 1 });
  });

  it("goes on past a failed call, and stops when the provider keeps failing", async () => {
    const names = Array.from({ length: 9 }, (_, i) => `Person ${i}`);
    const fake = new FakeKyc({ aml: fakeAmlLists("2026-12-22"), now: () => now });
    let calls = 0;
    const once = setup(names, {
      port: {
        amlScreen: (p) =>
          ++calls === 2 ? Promise.reject(new Error("no answer")) : fake.amlScreen(p),
      },
    });
    expect(await once.job.run("tnt_a")).toMatchObject({ clear: 8, failed: 1, stopped: false });
    expect(once.recorded.map((r) => r.ref)).not.toContain("cust_001");
    expect(await once.job.run("tnt_a")).toMatchObject({ clear: 1, notDue: 8 });

    const down = setup(names, {
      port: { amlScreen: () => Promise.reject(new Error("no answer")) },
      stopAfterFailures: 3,
    });
    expect(await down.job.run("tnt_a")).toMatchObject({ seen: 3, failed: 3, stopped: true });
    expect(down.recorded).toEqual([]);
  });

  it("refuses options that would let everything pass, or never end", async () => {
    expect(() => setup([], { required: [] })).toThrow(/at least one list/);
    expect(() => setup([], { maxListAgeDays: -1 })).toThrow(RangeError);
    expect(() => setup([], { everyDays: 0 })).toThrow(RangeError);
    const loop = setup(["Asha Rao"], {
      source: {
        page: async () => [
          { ref: "a", party: { name: "Asha Rao", kind: "individual" }, last: null },
        ],
        record: async () => {},
      },
    });
    await expect(loop.job.run("tnt_a")).rejects.toThrow(/same one/);
  });
});
