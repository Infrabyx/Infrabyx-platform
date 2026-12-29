// The two settings of the working days (C5; R1-D-724): empty until filled, checked when written, changed
// by two people, and read for the day a case began.
import { CalendarError, addWorkingDays } from "@infrabyx/contracts/calendar";
import type { IpbError } from "@infrabyx/contracts/errors";
import { describe, expect, it } from "vitest";
import { FakeApprovals, FakeAudit, FakeKernel, FakeOutbox, ctxFor } from "../__tests__/fakes.js";
import { calendarFor, calendarSettingError } from "./calendar.js";
import { defaultRegistry } from "./registry.js";
import { SettingsService } from "./service.js";
import { MemorySettingsStore } from "./store.js";

const list = {
  name: "Example State",
  weeklyOff: "SAT_SUN" as const,
  years: [2027],
  holidays: [{ date: "2027-01-26", name: "Republic Day" }],
  source: "an example, no notification",
  sourceDate: "2026-12-29",
  confirmed: false,
};
const ctx = ctxFor(["ORG_ADMIN"], { entityId: "ent_1" });
const tenant = { tier: "TENANT", scopeId: "tnt_a" } as const;
const entity = { tier: "ENTITY", scopeId: "ent_1" } as const;

function setup() {
  const kernel = new FakeKernel();
  const approvals = new FakeApprovals();
  const svc = new SettingsService({
    store: new MemorySettingsStore(),
    product: "LD",
    kernel,
    audit: new FakeAudit(),
    outbox: new FakeOutbox(),
    approvals,
    registry: defaultRegistry,
  });
  /** What the second person's yes does. */
  const approved = (key: string, target: typeof tenant | typeof entity, value: unknown) =>
    kernel.mutate(ctx, (tx) => svc.applyApproved(tx, { key, ...target, value }, "apr_1"), {
      action: "settings.setting.change",
    });
  return { svc, approvals, approved };
}
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => "none",
    (e: CalendarError | IpbError) => (e instanceof CalendarError ? e.reason : e.code),
  );

describe("the calendars of a company (C5)", () => {
  it("without a list there is no calendar, and none is guessed", async () => {
    const { svc, approved } = setup();
    const ask = { entityId: "ent_1", use: "office" };
    expect(await refusal(calendarFor(svc, ctx, ask))).toBe("calendar_required");
    await approved("org.calendar.entity", entity, { office: ["mh"] });
    expect(await refusal(calendarFor(svc, ctx, ask))).toBe("calendar_required");
    expect(await refusal(calendarFor(svc, ctx, { ...ask, use: "toString" }))).toBe(
      "calendar_required",
    );
  });

  it("a company takes the lists it names for a use, together; another company names its own", async () => {
    const { svc, approved } = setup();
    const bank = { ...list, name: "Example bank", holidays: [], weeklyOff: "SUN" as const };
    await approved("org.calendar.days.mh", tenant, list);
    await approved("org.calendar.days.bank-mh", tenant, bank);
    await approved("org.calendar.entity", entity, { office: ["mh"], bank: ["bank-mh"] });
    const office = await calendarFor(svc, ctx, { entityId: "ent_1", use: "office" });
    expect(addWorkingDays("2027-01-22", 2, office)).toBe("2027-01-27");
    const other = await calendarFor(svc, ctx, { entityId: "ent_1", use: "bank" });
    expect(addWorkingDays("2027-01-22", 2, other)).toBe("2027-01-25");
    expect(await refusal(calendarFor(svc, ctx, { entityId: "ent_2", use: "office" }))).toBe(
      "calendar_required",
    );
  });

  it("a change waits for a second person, and a wrong list is refused before that", async () => {
    const { svc, approvals } = setup();
    expect(await svc.set(ctx, "org.calendar.days.mh", tenant, list)).toMatchObject({
      status: "pending",
    });
    expect(approvals.requests).toHaveLength(1);
    for (const wrong of [
      { ...list, holidays: [{ date: "2027-02-30", name: "x" }] },
      { ...list, holidays: [{ date: "2028-01-26", name: "x" }] },
      { ...list, source: undefined },
      [],
    ])
      expect(await refusal(svc.set(ctx, "org.calendar.days.mh", tenant, wrong))).toBe("IPB-UX-008");
    expect(await refusal(svc.set(ctx, "org.calendar.entity", entity, { office: [] }))).toBe(
      "IPB-UX-008",
    );
    expect(approvals.requests).toHaveLength(1);
    expect(calendarSettingError("org.calendar.days.mh", { ...list, years: ["2027"] })).toMatch(
      /^years\.0: /,
    );
    expect(calendarSettingError("bil.invoice.prefix", 7)).toBeNull();
  });

  it("asks for the lists of a day in the past", async () => {
    const asked: unknown[] = [];
    const settings = {
      get: async (_c: unknown, key: string, _s?: unknown, o?: unknown) => {
        asked.push(o);
        return key === "org.calendar.entity" ? { office: ["mh"] } : list;
      },
    };
    const asOf = "2027-01-01T00:00:00Z";
    await calendarFor(settings, ctx, { entityId: "ent_1", use: "office", asOf });
    expect(asked).toEqual([{ asOf }, { asOf }]);
  });
});
