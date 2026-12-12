// Derived register columns (PR-FBX-65, R1-D-439): KYC-A16's "Next updation due" and "Status" and
// CC-A02's turnaround columns computed from the row as the filed formulas compute them; values
// given for a derived column, an expression outside the language, an unknown column and a cycle
// refused by name.
import { describe, expect, it } from "vitest";
import { RegisterDefinition, RegisterError } from "@infrabyx/contracts/registers";
import { holidayCalendar } from "@infrabyx/regcalc";
import {
  assertNoDerivedGiven,
  checkDerived,
  dateIn,
  deriveRow,
  registerDeriver,
} from "../derive.js";

const col = (key: string, order: number, type: string, extra: Record<string, unknown> = {}) => ({
  key,
  label: key,
  type,
  required: false,
  order,
  dataClass: "INTERNAL",
  ...extra,
});

const KYC = RegisterDefinition.parse({
  code: "KYC-A16",
  title: "Periodic Updation Tracker",
  version: "1.0.0",
  retention: { years: 8 },
  sheets: [
    {
      name: "Periodic Updation",
      columns: [
        col("customer", 1, "text"),
        col("risk", 2, "enum", { enum: ["High", "Medium", "Low"] }),
        col("last_updated", 3, "date"),
        col("next_due", 4, "date", {
          derived: {
            expr: 'IF({last_updated}="","",EDATE({last_updated},IF({risk}="High",24,IF({risk}="Medium",96,120))))',
          },
        }),
        col("updated_on", 5, "date"),
        col("status", 6, "enum", {
          enum: ["Updated", "Overdue", "Not due"],
          derived: {
            expr: 'IF({next_due}="","",IF({updated_on}<>"","Updated",IF(TODAY()>{next_due},"Overdue","Not due")))',
          },
        }),
      ],
    },
  ],
});

const CC = RegisterDefinition.parse({
  code: "CC-A02",
  title: "Closure TAT Log",
  version: "1.0.0",
  retention: { years: 8 },
  sheets: [
    {
      name: "Closure TAT Log",
      columns: [
        col("received", 1, "date"),
        col("extension", 2, "integer"),
        col("closed", 3, "date"),
        col("delay_days", 4, "integer", {
          derived: {
            expr: 'IF(OR({received}="",{closed}=""),"",MAX(0,NETWORKDAYS({received},{closed})-1-{extension}))',
          },
        }),
        col("compensation", 5, "number", {
          derived: { expr: 'IF({delay_days}="","",{delay_days}*@per_day)' },
        }),
      ],
    },
  ],
});

const refusal = (f: () => unknown) => {
  try {
    f();
  } catch (e) {
    if (e instanceof RegisterError) return { reason: e.reason, problems: e.problems };
    throw e;
  }
  throw new Error("not refused");
};

describe("deriveRow", () => {
  it("computes KYC-A16's due date and status in dependency order", () => {
    const row = { customer: "C1", risk: "High", last_updated: "2024-12-12" };
    expect(deriveRow(KYC, "Periodic Updation", row, { today: "2026-12-12" })).toEqual({
      ...row,
      next_due: "2026-12-12",
      status: "Not due",
    });
    expect(deriveRow(KYC, "Periodic Updation", row, { today: "2026-12-13" })["status"]).toBe(
      "Overdue",
    );
    expect(
      deriveRow(
        KYC,
        "Periodic Updation",
        { ...row, updated_on: "2026-12-01" },
        { today: "2027-01-01" },
      )["status"],
    ).toBe("Updated");
  });
  it("drops a blank result and recomputes over a stored value", () => {
    const out = deriveRow(
      KYC,
      "Periodic Updation",
      { customer: "C2", next_due: "1999-01-01" },
      {
        today: "2026-12-12",
      },
    );
    expect(out).toEqual({ customer: "C2" });
  });
  it("reads the calendar and the register's constants", () => {
    const row = { received: "2026-12-21", extension: 0, closed: "2027-01-04" };
    const o = { today: "2027-01-05", constants: { per_day: 100 } };
    expect(deriveRow(CC, "Closure TAT Log", row, o)).toMatchObject({
      delay_days: 10,
      compensation: 1000,
    });
    const holidays = { ...o, calendar: holidayCalendar(["2026-12-25", "2027-01-01"]) };
    expect(deriveRow(CC, "Closure TAT Log", row, holidays)).toMatchObject({
      delay_days: 8,
      compensation: 800,
    });
  });
  it("refuses an Excel error, a value the type cannot hold and a missing constant", () => {
    const row = { received: "2026-12-21", extension: 0, closed: "2027-01-04" };
    expect(refusal(() => deriveRow(CC, "Closure TAT Log", row, { today: "2027-01-05" }))).toEqual({
      reason: "row_invalid",
      problems: [
        { reason: "derived_error", column: "compensation", detail: "constant.per_day: required" },
      ],
    });
    const bad = RegisterDefinition.parse({
      ...KYC,
      sheets: [
        {
          name: "S",
          columns: [
            col("a", 1, "number"),
            col("b", 2, "number", { derived: { expr: "1/{a}" } }),
            col("c", 3, "date", { derived: { expr: "{a}+1" } }),
            col("d", 4, "enum", { enum: ["Yes"], derived: { expr: '"No"' } }),
          ],
        },
      ],
    });
    expect(refusal(() => deriveRow(bad, "S", {}, { today: "2026-12-12" })).problems).toEqual([
      { reason: "derived_error", column: "b", detail: "#DIV/0!" },
      { reason: "derived_error", column: "c", detail: "does not fit a date column" },
      { reason: "derived_error", column: "d", detail: "does not fit an enum column" },
    ]);
  });
  it("serves registerExport's derive with the export's date", () => {
    const derive = registerDeriver(KYC, { today: "2030-01-01" });
    expect(
      derive("Periodic Updation", { risk: "High", last_updated: "2024-12-12", status: "Not due" }),
    ).toMatchObject({ status: "Overdue" });
  });
});

describe("checkDerived", () => {
  const sheet = (columns: unknown[]) =>
    RegisterDefinition.parse({ ...KYC, sheets: [{ name: "S", columns }] });
  it("passes the filed formulas", () => {
    expect(() => checkDerived(KYC)).not.toThrow();
    expect(() => checkDerived(CC)).not.toThrow();
  });
  it("refuses a name outside the language, an unknown column and a cycle", () => {
    const def = sheet([
      col("a", 1, "number", { derived: { expr: 'INDIRECT("A1")' } }),
      col("b", 2, "number", { derived: { expr: "{nope}+1" } }),
      col("c", 3, "number", { derived: { expr: "{d}+1" } }),
      col("d", 4, "number", { derived: { expr: "{c}+1" } }),
    ]);
    const r = refusal(() => checkDerived(def));
    expect(r.reason).toBe("definition_invalid");
    expect(
      r.problems.map((p) => [(p as { column: string }).column, (p as { reason: string }).reason]),
    ).toEqual([
      ["S.a", "derived_invalid"],
      ["S.b", "derived_invalid"],
      ["S.c", "derived_invalid"],
    ]);
    expect((r.problems[2] as { detail: string }).detail).toBe("a cycle: c → d → c");
  });

  it("refuses an expression that reads a column above its own data class", () => {
    const def = sheet([
      col("pan", 1, "text", { dataClass: "REGULATED" }),
      col("copy", 2, "text", { derived: { expr: "{pan}" } }),
      col("note", 3, "text", { dataClass: "CONFIDENTIAL" }),
      col("short", 4, "text", { derived: { expr: 'SUBSTITUTE({note}," ","")' } }),
      col("same", 5, "text", { dataClass: "CONFIDENTIAL", derived: { expr: '{note}&"!"' } }),
    ]);
    const r = refusal(() => checkDerived(def));
    expect(r.problems).toEqual([
      {
        reason: "derived_invalid",
        column: "S.copy",
        detail: "reads pan, of a higher data class than INTERNAL",
      },
      {
        reason: "derived_invalid",
        column: "S.short",
        detail: "reads note, of a higher data class than INTERNAL",
      },
    ]);
  });
});

describe("assertNoDerivedGiven", () => {
  it("refuses a value for a derived column and allows a blank one", () => {
    const s = KYC.sheets[0]!;
    expect(() => assertNoDerivedGiven(s, { status: "" })).not.toThrow();
    expect(
      refusal(() => assertNoDerivedGiven(s, { status: "Updated", next_due: "2027-01-01" })),
    ).toEqual({
      reason: "row_invalid",
      problems: [
        { reason: "derived_given", column: "next_due" },
        { reason: "derived_given", column: "status" },
      ],
    });
  });
});

describe("dateIn", () => {
  it("reads TODAY() in India by default", () => {
    expect(dateIn(new Date("2026-12-12T19:00:00Z"))).toBe("2026-12-13");
    expect(dateIn(new Date("2026-12-12T19:00:00Z"), "UTC")).toBe("2026-12-12");
  });
});
