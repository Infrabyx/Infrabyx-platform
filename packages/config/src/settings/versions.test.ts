// @IPB-07-AT (settings) effective-dated values (Finbyx PR-FBX-15 part (2); R1-D-500, R1-D-503):
// the lifecycle, never retroactive, the value in force at any instant, the three effective modes
// with notice days, maker-checker unchanged, withdrawal, rejection and the backfill.
import { describe, expect, it } from "vitest";
import type { IpbError } from "@infrabyx/contracts/errors";
import { SettingsRegistry, defaultRegistry } from "./registry.js";
import {
  SettingsService,
  type SettingChangePayload,
  type SettingWithdrawPayload,
} from "./service.js";
import { MemorySettingsStore, seedRows } from "./store.js";
import type { SettingDef } from "./types.js";
import { earliestEffective, nextBusinessDateStart } from "./versions.js";
import { FakeApprovals, FakeAudit, FakeKernel, FakeOutbox, ctxFor } from "../__tests__/fakes.js";

const IST = 330;
/** An IST wall-clock time as a UTC instant. */
const ist = (local: string) => new Date(Date.parse(`${local}Z`) - IST * 60_000);
const HOLIDAYS = new Set(["2027-01-26"]);
const businessCalendar = {
  isBusinessDay: (d: string) => {
    const wd = new Date(`${d}T00:00:00Z`).getUTCDay();
    return wd !== 0 && wd !== 6 && !HOLIDAYS.has(d);
  },
};
/** Monthly periods from 00:00 IST on the 1st; every period open. */
const periodCalendar = {
  nextOpenPeriodStart: (_t: string, after: Date) => {
    const local = new Date(after.getTime() + IST * 60_000);
    const y = local.getUTCFullYear();
    const m = local.getUTCMonth() + 1;
    const next = m === 12 ? `${y + 1}-01-01` : `${y}-${String(m + 1).padStart(2, "0")}-01`;
    return ist(`${next}T00:00:00.000`);
  },
};

const rate: SettingDef = {
  key: "fbx.loan.rate_bps",
  tier: "TENANT",
  type: "int",
  default: 1200,
  min: 0,
  locked: false,
  userOverride: false,
  change: ["FBX_CREDIT_HEAD"],
  mc: "R4",
  effectiveMode: "next_business_date",
  source: "PR-FBX-15 fixture",
};
const charge: SettingDef = {
  ...rate,
  key: "fbx.loan.processing_fee_bps",
  default: 100,
  mc: false,
  effectiveMode: "immediate",
};
const periodKey: SettingDef = {
  ...charge,
  key: "fbx.gl.posting_rule",
  default: 1,
  effectiveMode: "next_open_period",
};
const noticeKey: SettingDef = { ...rate, key: "fbx.loan.penal_bps", minNoticeDays: 30 };
const T = { tier: "TENANT", scopeId: "tnt_a" } as const;

function setup(start: Date, more: SettingDef[] = []) {
  let clock = start.getTime();
  const store = new MemorySettingsStore();
  const kernel = new FakeKernel();
  const audit = new FakeAudit();
  const outbox = new FakeOutbox();
  const approvals = new FakeApprovals();
  const scheduled: Array<[string, string]> = [];
  const notices: Array<[string, Record<string, unknown>]> = [];
  const svc = new SettingsService({
    store,
    kernel,
    audit,
    outbox,
    approvals,
    product: "FBX",
    registry: new SettingsRegistry([
      ...defaultRegistry.all(),
      ...[rate, charge, periodKey, noticeKey].filter((d) => !more.some((m) => m.key === d.key)),
      ...more,
    ]),
    businessCalendar,
    periodCalendar,
    now: () => new Date(clock),
    scheduleActivation: async (_tx, id, at) => void scheduled.push([id, at.toISOString()]),
    versionObserver: {
      scheduled: async (_tx, v) => void notices.push(["scheduled", { ...v }]),
      effective: async (_tx, v) => void notices.push(["effective", { ...v }]),
    },
  });
  const maker = ctxFor(["FBX_CREDIT_HEAD"], {
    principal: { id: "usr_maker", type: "user", roles: ["FBX_CREDIT_HEAD"] },
  });
  const checker = ctxFor(["ORG_CHECKER"], {
    principal: { id: "usr_checker", type: "user", roles: ["ORG_CHECKER"] },
  });
  const sweeper = ctxFor([], { principal: { id: "svc_settings", type: "service", roles: [] } });
  const approve = (i: number) =>
    kernel.mutate(checker, (tx) =>
      svc.applyApproved(tx, approvals.requests[i]!.payload as never, `apr_${i + 1}`),
    );
  return {
    store,
    svc,
    audit,
    outbox,
    approvals,
    scheduled,
    notices,
    maker,
    checker,
    sweeper,
    approve,
    kernel,
    at: (d: Date) => void (clock = d.getTime()),
  };
}
const code = async (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: IpbError) => e.code ?? (e as Error).message,
  );

describe("@IPB-07-AT effective-dated settings: the lifecycle", () => {
  it("proposes, schedules, reads ahead, activates at its instant and supersedes", async () => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    expect(await s.svc.set(s.maker, charge.key, T, 150)).toMatchObject({ status: "applied" });
    const v = await s.svc.propose(s.maker, charge.key, T, 175, {
      effectiveFrom: ist("2027-01-10T00:00:00.000"),
      reason: "Board-approved fee schedule from 10 January",
    });
    expect(v).toMatchObject({ status: "DRAFT", value: 175, reason: expect.any(String) });
    const r = await s.svc.submit(s.maker, v.id);
    expect(r).toEqual({
      status: "scheduled",
      versionId: v.id,
      effectiveFrom: ist("2027-01-10T00:00:00.000").toISOString(),
    });
    expect(s.scheduled).toEqual([[v.id, ist("2027-01-10T00:00:00.000").toISOString()]]);
    // Now: still the old value; at the instant and after it: the new one, before any activation.
    expect(await s.svc.get(s.maker, charge.key as never)).toBe(150);
    const ahead = await s.svc.valueAt(s.maker, charge.key, {}, ist("2027-01-10T00:00:00.000"));
    expect(ahead).toMatchObject({ value: 175, from: "TENANT", versionId: v.id });
    expect(
      (await s.svc.valueAt(s.maker, charge.key, {}, ist("2027-01-09T23:59:59.999"))).value,
    ).toBe(150);
    const eventsBefore = s.outbox.events.length;

    s.at(ist("2027-01-10T00:05:00.000"));
    expect(await s.svc.get(s.maker, charge.key as never)).toBe(175); // due, not yet activated
    expect(s.outbox.events.length).toBe(eventsBefore); // SettingChanged waits for activation
    expect(await s.svc.activateDue(s.sweeper)).toEqual({ activated: [v.id] });
    expect(await s.svc.activateDue(s.sweeper)).toEqual({ activated: [] }); // idempotent
    expect(s.outbox.events.length).toBe(eventsBefore + 1);
    expect((await s.store.read(null, charge.key, [T]))[0]?.value).toBe(175);

    const page = await s.svc.versions(s.maker, charge.key, T);
    expect(page.items.map((x) => [x.value, x.status])).toEqual([
      [175, "ACTIVE"],
      [150, "SUPERSEDED"],
    ]);
    expect(page.items[1]!.supersededBy).toBe(v.id);
    expect(s.audit.entries.map((e) => e.action)).toEqual([
      "settings.setting.change",
      "settings.setting.propose",
      "settings.setting.submit",
      "settings.setting.schedule",
      "settings.setting.supersede",
      "settings.setting.activate",
      "settings.setting.change",
    ]);
    // The ledger keeps a digest of the value, never the value.
    expect(JSON.stringify(s.audit.entries[1]!.after)).not.toContain("175");
    // The version observer (R1-D-511): told at scheduling and at activation, never the value.
    const at10 = ist("2027-01-10T00:00:00.000").toISOString();
    expect(s.notices).toEqual([
      [
        "scheduled",
        {
          versionId: v.id,
          key: charge.key,
          uiGroup: "fbx",
          tier: "TENANT",
          scopeId: "tnt_a",
          effectiveFrom: at10,
          makerId: "usr_maker",
          decidedBy: "usr_maker",
          owner: null,
        },
      ],
      [
        "effective",
        {
          versionId: v.id,
          key: charge.key,
          uiGroup: "fbx",
          tier: "TENANT",
          scopeId: "tnt_a",
          effectiveFrom: at10,
          makerId: "usr_maker",
          decidedBy: null,
          owner: null,
        },
      ],
    ]);
    expect(JSON.stringify(s.notices)).not.toContain("175");
  });

  it("refuses set() on a key with another mode, and activation by anyone but a service", async () => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    expect(await code(s.svc.set(s.maker, rate.key, T, 1100))).toBe("IPB-UX-014");
    expect(await code(s.svc.activateDue(s.maker))).toBe("IPB-UX-011");
    expect(await code(s.svc.backfillVersions(s.maker))).toBe("IPB-UX-011");
  });

  it("refuses a definition whose mode needs a calendar the product did not pass", () => {
    const build = () =>
      new SettingsService({
        store: new MemorySettingsStore(),
        kernel: new FakeKernel(),
        audit: new FakeAudit(),
        product: "FBX",
        registry: new SettingsRegistry([...defaultRegistry.all(), rate]),
      });
    expect(() => build()).toThrow(expect.objectContaining({ code: "IPB-UX-008" }));
    expect(
      () =>
        new SettingsRegistry([
          ...defaultRegistry.all(),
          { ...rate, effectiveMode: "tomorrow" as never },
        ]),
    ).toThrow(expect.objectContaining({ code: "IPB-UX-008" }));
    expect(
      () => new SettingsRegistry([...defaultRegistry.all(), { ...rate, minNoticeDays: 400 }]),
    ).toThrow(expect.objectContaining({ code: "IPB-UX-008" }));
  });
});

describe("@IPB-07-AT maker-checker and the next business date (RBI RBC Directions para 15)", () => {
  it("the checker approves the value and the date; it takes effect from the next business date", async () => {
    const s = setup(ist("2027-01-21T11:00:00.000")); // a Thursday
    const v = await s.svc.propose(s.maker, rate.key, T, 1150, {
      reason: "Repo rate cut passed on",
    });
    expect(await s.svc.submit(s.maker, v.id)).toEqual({
      status: "pending",
      versionId: v.id,
      requestId: "apr_1",
    });
    expect(s.approvals.requests[0]).toMatchObject({
      action: "settings.setting.change",
      riskClass: "R4",
      payload: { key: rate.key, value: 1150, versionId: v.id, effectiveFrom: null },
    });
    // Approved on Friday 15:00 IST: Saturday and Sunday are not business dates.
    s.at(ist("2027-01-22T15:00:00.000"));
    await s.approve(0);
    const [ver] = (await s.svc.versions(s.maker, rate.key, T, { status: ["SCHEDULED"] })).items;
    expect(ver?.effectiveFrom).toBe(ist("2027-01-25T00:00:00.000").toISOString());
    expect(await s.svc.get(s.maker, rate.key as never)).toBe(1200);
    expect((await s.svc.valueAt(s.maker, rate.key, {}, ist("2027-01-25T00:00:00.000"))).value).toBe(
      1150,
    );
  });

  it("skips a holiday, and counts notice days before the mode's rule", async () => {
    expect(
      nextBusinessDateStart(ist("2027-01-25T18:00:00.000"), businessCalendar, IST).toISOString(),
    ).toBe(ist("2027-01-27T00:00:00.000").toISOString()); // 26 Jan is a holiday
    expect(
      (
        await earliestEffective(noticeKey, "tnt_a", ist("2027-01-04T10:00:00.000"), {
          businessCalendar,
        })
      ).toISOString(),
    ).toBe(ist("2027-02-04T00:00:00.000").toISOString()); // 3 Feb 10:00 + next business date
    const s = setup(ist("2027-01-04T10:00:00.000"));
    expect(
      await code(
        s.svc.propose(s.maker, noticeKey.key, T, 2400, {
          effectiveFrom: ist("2027-01-20T00:00:00.000"),
        }),
      ),
    ).toBe("IPB-UX-013");
  });

  it("an instant must be of the mode's kind: 00:00 of a business date", async () => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    const at = (d: string) => s.svc.propose(s.maker, rate.key, T, 1100, { effectiveFrom: ist(d) });
    expect(await code(at("2027-01-11T10:00:00.000"))).toBe("IPB-UX-013");
    expect(await code(at("2027-01-26T00:00:00.000"))).toBe("IPB-UX-013"); // a holiday
    expect(await code(at("2027-01-09T00:00:00.000"))).toBe("IPB-UX-013"); // a Saturday
    expect((await at("2027-01-11T00:00:00.000")).status).toBe("DRAFT");
  });

  it("is never retroactive: an approval after the chosen instant is refused, not moved", async () => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    const v = await s.svc.propose(s.maker, rate.key, T, 1100, {
      effectiveFrom: ist("2027-01-05T00:00:00.000"),
    });
    await s.svc.submit(s.maker, v.id);
    s.at(ist("2027-01-05T09:00:00.000"));
    expect(await code(s.approve(0))).toBe("IPB-UX-013");
    expect((await s.svc.versions(s.maker, rate.key, T)).items[0]?.status).toBe("PENDING_APPROVAL");
    expect((await s.svc.valueAt(s.maker, rate.key, {}, ist("2027-01-06T00:00:00.000"))).value).toBe(
      1200,
    );
    // The maker withdraws it and proposes a new date.
    expect(await s.svc.withdraw(s.maker, v.id, { reason: "Approval came late" })).toEqual({
      status: "withdrawn",
      versionId: v.id,
    });
    expect(await code(s.approve(0))).toBe("IPB-UX-014");
  });

  it("refuses an approved payload that no longer matches its version", async () => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    const v = await s.svc.propose(s.maker, rate.key, T, 1100);
    await s.svc.submit(s.maker, v.id);
    const p = s.approvals.requests[0]!.payload as unknown as SettingChangePayload;
    const forged = { ...p, effectiveFrom: ist("2027-01-05T00:00:00.000").toISOString() };
    expect(
      await code(s.kernel.mutate(s.checker, (tx) => s.svc.applyApproved(tx, forged, "apr_1"))),
    ).toBe("IPB-UX-014");
    expect(
      await code(
        s.kernel.mutate(s.checker, (tx) => s.svc.applyApproved(tx, { ...p, value: 900 }, "apr_1")),
      ),
    ).toBe("IPB-UX-014");
    expect(
      await code(s.kernel.mutate(s.checker, (tx) => s.svc.applyApproved(tx, p, "apr_9"))),
    ).toBe("IPB-UX-014");
  });

  it("a rejected or expired request closes its version", async () => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    const v = await s.svc.propose(s.maker, rate.key, T, 1100);
    await s.svc.submit(s.maker, v.id);
    expect(await s.kernel.mutate(s.checker, (tx) => s.svc.rejectRequest(tx, "apr_1"))).toBe(1);
    expect((await s.svc.versions(s.maker, rate.key, T)).items[0]?.status).toBe("REJECTED");
    expect(await code(s.approve(0))).toBe("IPB-UX-014");
  });
});

describe("a request that ends without being applied (PR-EQ-041)", () => {
  it.each([
    ["rejected", "REJECTED"],
    ["expired", "REJECTED"],
    ["cancelled", "WITHDRAWN"],
  ] as const)("%s closes its version as %s, once", async (outcome, status) => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    const v = await s.svc.propose(s.maker, rate.key, T, 1100);
    await s.svc.submit(s.maker, v.id);
    const close = () =>
      s.kernel.mutate(s.checker, (tx) => s.svc.closeRequest(tx, "apr_1", outcome));
    expect(await close()).toBe(1);
    expect((await s.svc.versions(s.maker, rate.key, T)).items[0]?.status).toBe(status);
    const entries = s.audit.entries.length;
    // Nothing to close the second time, so nothing is ledgered and the kernel says so.
    await expect(close()).rejects.toThrow(/without audit/);
    expect(s.audit.entries).toHaveLength(entries);
  });
});

describe("@IPB-07-AT withdrawal", () => {
  it("a DRAFT or pending version only by its maker; a SCHEDULED one through a checker", async () => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    const other = ctxFor(["FBX_CREDIT_HEAD"], {
      principal: { id: "usr_other", type: "user", roles: ["FBX_CREDIT_HEAD"] },
    });
    const d = await s.svc.propose(s.maker, rate.key, T, 1100);
    expect(await code(s.svc.withdraw(other, d.id, { reason: "not mine" }))).toBe("IPB-UX-011");
    expect(await code(s.svc.submit(other, d.id))).toBe("IPB-UX-011");
    expect(await code(s.svc.withdraw(s.maker, d.id, { reason: "" }))).toMatch(/reason/);

    await s.svc.submit(s.maker, d.id);
    await s.approve(0); // scheduled for Tue 5 Jan 00:00 IST
    const w = await s.svc.withdraw(other, d.id, { reason: "Rate decision reversed" });
    expect(w).toEqual({ status: "pending", requestId: "apr_2" });
    expect(s.approvals.requests[1]).toMatchObject({
      action: "settings.setting.withdraw",
      riskClass: "R4",
      payload: { versionId: d.id },
    });
    await s.kernel.mutate(s.checker, (tx) =>
      s.svc.applyApprovedWithdrawal(
        tx,
        s.approvals.requests[1]!.payload as unknown as SettingWithdrawPayload,
        "apr_2",
      ),
    );
    expect((await s.svc.versions(s.maker, rate.key, T)).items[0]?.status).toBe("WITHDRAWN");
    s.at(ist("2027-01-06T00:00:00.000"));
    expect(await s.svc.activateDue(s.sweeper)).toEqual({ activated: [] });
    expect(await s.svc.get(s.maker, rate.key as never)).toBe(1200);
  });

  it("a SCHEDULED version of a key without a checker is withdrawn directly, never once reached", async () => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    const v = await s.svc.propose(s.maker, charge.key, T, 120, {
      effectiveFrom: ist("2027-01-08T00:00:00.000"),
    });
    await s.svc.submit(s.maker, v.id);
    s.at(ist("2027-01-08T00:00:01.000"));
    expect(await code(s.svc.withdraw(s.maker, v.id, { reason: "too late" }))).toBe("IPB-UX-013");
    const w = await s.svc.propose(s.maker, charge.key, T, 130, {
      effectiveFrom: ist("2027-01-09T00:00:00.000"),
    });
    await s.svc.submit(s.maker, w.id);
    expect(
      await s.svc.withdraw(s.maker, w.id, { reason: "Superseded by the new schedule" }),
    ).toEqual({
      status: "withdrawn",
      versionId: w.id,
    });
  });
});

describe("@IPB-07-AT the next open period", () => {
  it("takes effect from the next period's start; a mid-period instant is refused", async () => {
    const s = setup(ist("2027-01-14T10:00:00.000"));
    const ok = await s.svc.propose(s.maker, periodKey.key, T, 2);
    const r = await s.svc.submit(s.maker, ok.id);
    expect(r).toMatchObject({
      status: "scheduled",
      effectiveFrom: ist("2027-02-01T00:00:00.000").toISOString(),
    });
    expect(
      await code(
        s.svc.propose(s.maker, periodKey.key, T, 3, {
          effectiveFrom: ist("2027-03-15T00:00:00.000"),
        }),
      ),
    ).toBe("IPB-UX-013");
    expect(
      (
        await s.svc.propose(s.maker, periodKey.key, T, 3, {
          effectiveFrom: ist("2027-03-01T00:00:00.000"),
        })
      ).status,
    ).toBe("DRAFT");
  });
});

describe("@IPB-07-AT reads at an instant", () => {
  it("answers the running default before the first record, marked as a default", async () => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    const at = await s.svc.valueAt(s.maker, charge.key, {}, ist("2026-01-01T00:00:00.000"));
    expect(at).toMatchObject({ value: 100, from: "default", versionId: null, effectiveFrom: null });
    expect(
      (await s.svc.explain(s.maker, charge.key, {}, { asOf: "2026-01-01T00:00:00Z" })).from,
    ).toBe("default");
  });

  it("no read at any instant before approval returns the new value (random sequences)", async () => {
    let seed = 20261219;
    const rnd = (n: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648;
      return seed % n;
    };
    for (let round = 0; round < 25; round++) {
      const start = ist("2027-01-04T10:00:00.000").getTime();
      const s = setup(new Date(start));
      let clock = start;
      const values: number[] = [];
      for (let step = 0; step < 6; step++) {
        const value = 5000 + round * 10 + step;
        const v = await s.svc.propose(s.maker, rate.key, T, value);
        await s.svc.submit(s.maker, v.id);
        clock += (1 + rnd(72)) * 3_600_000;
        s.at(new Date(clock));
        const approvedAt = clock;
        // Two approvals before the same next business date conflict: the second is refused.
        const outcome = await code(s.approve(step));
        expect([null, "IPB-UX-014"]).toContain(outcome);
        if (outcome === null) values.push(value);
        // Before the approval instant this value is never in force, whatever the instant.
        for (let k = 0; k < 4; k++) {
          const probe = new Date(start + rnd(Math.max(1, approvedAt - start)));
          expect((await s.svc.valueAt(s.maker, rate.key, {}, probe)).value).not.toBe(value);
        }
        if (rnd(2)) await s.svc.activateDue(s.sweeper);
      }
      // At the end every scheduled version is in force in order.
      clock += 10 * 86_400_000;
      s.at(new Date(clock));
      await s.svc.activateDue(s.sweeper);
      expect(await s.svc.get(s.maker, rate.key as never)).toBe(values.at(-1));
    }
  });
});

describe("@IPB-07-AT the backfill (config/0007)", () => {
  it("turns a stored value and its history into versions, once, with the same reads", async () => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    // Values written before versions existed: the store's own rows, as config/0003 kept them.
    const raw = new MemorySettingsStore();
    const plain = new SettingsService({
      store: Object.assign(Object.create(Object.getPrototypeOf(raw)), raw, { versions: undefined }),
      kernel: new FakeKernel(),
      audit: new FakeAudit(),
      product: "FBX",
      registry: new SettingsRegistry([...defaultRegistry.all(), charge]),
    });
    await plain.set(s.maker, charge.key, T, 110);
    await plain.set(s.maker, charge.key, T, 120);
    const rows = seedRows(
      [
        {
          id: "sch_01J9ZC9Q2K7M8N3P4R5S6T7V8A",
          at: "2026-06-01T00:00:00.000Z",
          new: 110,
          approvalRequestId: null,
        },
        {
          id: "sch_01J9ZC9Q2K7M8N3P4R5S6T7V8B",
          at: "2026-09-01T00:00:00.000Z",
          new: 120,
          approvalRequestId: null,
        },
      ],
      { id: "set_01J9ZC9Q2K7M8N3P4R5S6T7V8C", value: 120, at: "2026-09-01T00:00:00.000Z" },
    );
    expect(rows.map((r) => [r.value, r.status, r.effectiveFrom?.toISOString()])).toEqual([
      [110, "SUPERSEDED", "2026-06-01T00:00:00.000Z"],
      [120, "ACTIVE", "2026-09-01T00:00:00.000Z"],
    ]);
    expect(rows[0]!.supersededAt?.toISOString()).toBe("2026-09-01T00:00:00.000Z");

    // The service's own store: a value written without a version reads from its history, then
    // the backfill writes its versions once.
    await s.store.write(null, {
      key: charge.key,
      tier: "TENANT",
      scopeId: "tnt_a",
      tenantId: "tnt_a",
      value: 140,
      actorId: "usr_x",
    });
    await s.store.appendChange(null, {
      ledgerId: "led_x",
      key: charge.key,
      tier: "TENANT",
      scopeId: "tnt_a",
      tenantId: "tnt_a",
      actorId: "usr_x",
      old: null,
      new: 140,
      version: 1,
      approvalRequestId: null,
    });
    const before = await s.svc.valueAt(s.maker, charge.key, {}, new Date(Date.now() + 1000));
    expect(before).toMatchObject({ value: 140, versionId: null });
    expect(await s.svc.backfillVersions(s.sweeper)).toMatchObject({ scopes: 1, versions: 1 });
    expect(await s.svc.backfillVersions(s.sweeper)).toEqual({ scopes: 0, versions: 0 });
    const after = await s.svc.valueAt(s.maker, charge.key, {}, new Date(Date.now() + 1000));
    expect(after).toMatchObject({ value: 140, versionId: expect.stringMatching(/^stv_/) });
  });

  it("erases a person's USER versions with their values", async () => {
    const s = setup(ist("2027-01-04T10:00:00.000"));
    const me = { tier: "USER", scopeId: "usr_maker" } as const;
    await s.svc.set(ctxFor([]), "ux.density", me, "compact");
    await s.svc.set(ctxFor([]), "ux.density", me, "comfortable");
    expect(
      (await s.store.versions.list(null, { key: "ux.density", ...me, limit: 10 })).items,
    ).toHaveLength(2);
    const admin = ctxFor(["ORG_ADMIN"]);
    const r = await s.svc.eraseUser(admin, "usr_maker", {
      requestRef: "dpr_1",
      reason: "DPDP erasure request from the data principal",
    });
    expect(r).toMatchObject({ values: 1, changes: 2, versions: 2 });
    expect(
      (await s.store.versions.list(null, { key: "ux.density", ...me, limit: 10 })).items,
    ).toEqual([]);
  });
});

describe("a product's own approval schedules a value (PR-FBX-103)", () => {
  const codes: SettingDef = {
    ...charge,
    key: "fbx.pay.return_codes",
    type: "int",
    change: ["system"],
    minNoticeDays: 30,
  };
  const start = ist("2027-01-04T10:00:00.000");
  const make = (def: SettingDef) => setup(start, [def]);

  it("on the day chosen, never before the key's notice, in the caller's transaction", async () => {
    const s = make(codes);
    const change = { key: codes.key, ...T, value: 300 };
    const run = (c: object, ctx = s.checker) =>
      s.kernel.mutate(ctx, (tx) => s.svc.scheduleApproved(tx, { ...change, ...c }, "apr_own"));
    const day = (n: number) => new Date(start.getTime() + n * 86_400_000);
    expect(await code(run({ effectiveFrom: day(29) }))).toBe("IPB-UX-013");
    const r = await run({ effectiveFrom: day(31), reason: "Borrowers told" });
    expect(r).toMatchObject({ status: "scheduled", effectiveFrom: day(31).toISOString() });
    expect((await s.svc.explain(s.checker, codes.key)).value).toBe(100);
    const page = await s.svc.versions(ctxFor(["ORG_ADMIN"]), codes.key, T);
    expect(page.items.find((v) => v.status === "SCHEDULED")).toMatchObject({
      approvalRequestId: "apr_own",
      value: 300,
    });
    // Without a day: as soon as the key allows.
    const t = make(codes);
    const soon = await t.kernel.mutate(t.checker, (tx) =>
      t.svc.scheduleApproved(tx, change, "apr_2"),
    );
    expect(soon).toMatchObject({
      status: "scheduled",
      effectiveFrom: new Date(start.getTime() + 30 * 86_400_000).toISOString(),
    });
  });

  it("refuses a key people change or the platform's checkers approve, an agent and a wrong value", async () => {
    for (const def of [charge, rate, { ...codes, mc: "R2" as const }, { ...codes, locked: true }]) {
      const s = make(def);
      const got = await code(
        s.kernel.mutate(s.checker, (tx) =>
          s.svc.scheduleApproved(tx, { key: def.key, ...T, value: 1 }, "apr_1"),
        ),
      );
      expect(got).toBe(def.locked ? "IPB-SEC-020" : "IPB-UX-014");
    }
    const s = make(codes);
    const put = (ctx: typeof s.checker, value: unknown) =>
      code(
        s.kernel.mutate(ctx, (tx) =>
          s.svc.scheduleApproved(tx, { key: codes.key, ...T, value }, "apr_1"),
        ),
      );
    expect(await put(s.checker, "x")).toBe("IPB-UX-008");
    const agent = ctxFor([], { principal: { id: "agt_x", type: "agent", roles: [] } });
    expect(await put(agent as never, 1)).toBe("IPB-UX-011");
  });
});

describe("a key's days of notice hold on every path", () => {
  it("a key without a checker changes only by a dated version, and an old request never at once", async () => {
    const def = { ...charge, minNoticeDays: 30 };
    const s = setup(ist("2027-01-04T10:00:00.000"), [def]);
    expect(await code(s.svc.set(s.maker, def.key, T, 200))).toBe("IPB-UX-014");
    expect(await code(s.svc.set(s.maker, def.key, T, null))).toBe("IPB-UX-014");
    const v = await s.svc.propose(s.maker, def.key, T, 200);
    expect(await s.svc.submit(s.maker, v.id)).toMatchObject({ status: "scheduled" });
    const old = { key: def.key, ...T, value: 200 };
    expect(
      await code(s.kernel.mutate(s.checker, (tx) => s.svc.applyApproved(tx, old, "apr_old"))),
    ).toBe("IPB-UX-014");
    // With a checker the approval itself starts the notice.
    expect(await s.svc.set(s.maker, noticeKey.key, T, 1300).catch((e: IpbError) => e.code)).toBe(
      "IPB-UX-014",
    );
  });
});
