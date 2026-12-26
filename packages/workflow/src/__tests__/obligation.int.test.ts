// Obligation tasks on PostgreSQL with every platform migration applied (regulatory templates item
// (e); plan §6d; LDC-71; R1-D-333). The list is the filed "To-Do List – Companies Act, 2013" (13
// columns), read from its workbook; the frequency and responsible tables stand for the product's
// reviewed ones, and every answer and evidence file is synthetic.
import { readFileSync } from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { sha256Hex } from "@infrabyx/crypto";
import { readXlsx } from "@infrabyx/export";
import { PgOutbox } from "@infrabyx/tenancy";
import {
  MemoryStorage,
  agentContext,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import {
  OBLIGATION_STANDARD_LABELS,
  ObligationLibrary,
  type ObligationImport,
} from "../obligation.js";
import { holidayListCalendar, localDateOf, type Recurrence } from "../recurrence.js";
import { createWorkflow } from "../setup.js";
import type { InboxService } from "../inbox.js";

const FILED =
  "../../../../docs/regulatory-templates/Templates/Corporate Law Policies/Companies Act, 2013/Annexures/To-Do List – Companies Act, 2013.xlsx";
const CODE = "CA-TODO";

/** The filed list's rows, keyed by its header labels. */
function filedRows(): Record<string, string>[] {
  const sheet = readXlsx(new Uint8Array(readFileSync(new URL(FILED, import.meta.url))))[0]!;
  const h = sheet.rows.findIndex((r) => r.includes("Frequency / timeline"));
  const header = sheet.rows[h]!.map((c) => String(c ?? ""));
  return sheet.rows
    .slice(h + 1)
    .filter((r) => r.some((c) => c !== null && c !== ""))
    .map((r) =>
      Object.fromEntries(
        header.map((l, i) => [l, r[i] === null || r[i] === undefined ? "" : String(r[i])]),
      ),
    );
}

const P = (period: string, due?: { count: number; unit: string }): Recurrence =>
  ({ kind: "period", period, ...(due ? { due } : {}) }) as Recurrence;
const E = (event: string, count: number, unit = "days"): Recurrence =>
  ({ kind: "event", event, offset: { count, unit, direction: "after" } }) as Recurrence;
/** A synthetic review of the list's 18 values, all but one (left for a person). */
const REVIEWED: Record<string, Recurrence> = {
  Annually: P("annual"),
  Quarterly: P("quarterly"),
  "Within 6 months of FY end (regulatory)": P("annual", { count: 6, unit: "months" }),
  "Within 30 days (regulatory)": E("change", 30),
  "Annually on audited accounts": E("audited_accounts", 0),
  "Before start of FY by 31 March": P("annual"),
  "Within 30 days of FY end (regulatory)": P("annual", { count: 30, unit: "days" }),
  "With annual accounts (regulatory)": E("audited_accounts", 0),
  "Twice a year": P("half_yearly"),
  "At least annually": P("annual"),
  "First Board meeting of FY (regulatory)": E("board_meeting_first", 0),
  "Quarterly (regulatory)": P("quarterly"),
  "Half-yearly": P("half_yearly"),
  "Four a year; gap ≤ 120 days (regulatory)": P("quarterly"),
  "30 / 60 days of AGM (regulatory)": E("AGM", 30),
  "By 30 June (regulatory)": P("annual", { count: 3, unit: "months" }),
  "Every three financial years by 30 June; on change": {
    kind: "interval",
    every: { count: 3, unit: "years" },
    anchor: "2027-06-30",
  },
};
const LEFT = "By 31 October and 30 April (regulatory)";
const ROLES: Record<string, string> = {
  "Company Secretary": "LDC_COMPANY_SECRETARY",
  CFO: "LDC_CFO",
  "CSR Committee / Board": "LDC_BOARD",
  "Head – CSR": "LDC_CSR_HEAD",
  "Vigilance Officer": "LDC_VIGILANCE",
  "Internal Audit": "LDC_INTERNAL_AUDIT",
  "IT / CFO": "LDC_CFO",
  "Directors / Company Secretary": "LDC_COMPANY_SECRETARY",
};

let db: TestDatabase;
let inbox: InboxService;
let storage: MemoryStorage;
let lib: ObligationLibrary;
let evidence: { storageKey: string; sha256: string };
const clock = new Date("2026-11-28T08:00:00Z");
const ctx = (id: string, roles: string[], tenantId = "tnt_a"): KernelContext =>
  withTenant(tenantId, roles, { principal: { id } });
const cs = ctx("usr_cs", ["ORG_ADMIN", "LDC_COMPANY_SECRETARY"]);
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { reason?: string; code?: string; name?: string; values?: string[] }) =>
      e.reason ?? e.code ?? e.name,
  );
const input = (o: Partial<ObligationImport> = {}): ObligationImport => ({
  rows: filedRows(),
  frequencies: { ...REVIEWED, [LEFT]: E("half_year_filing", 0) },
  responsible: ROLES,
  ...o,
});

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LDC', 'A'), ('tnt_b', 'LDC', 'B') on conflict do nothing",
  );
  ({ inbox } = createWorkflow({
    kernel: db.kernel,
    audit: db.audit,
    product: "LDC",
    outbox: new PgOutbox(),
  }));
  storage = new MemoryStorage();
  const body = new TextEncoder().encode("%PDF-1.4 synthetic filing acknowledgement\n");
  evidence = {
    storageKey: "tenant/tnt_a/obligation/01JTEST00000000000000000CA.pdf",
    sha256: sha256Hex(body),
  };
  await storage.put(evidence.storageKey, body, {
    bucketClass: "CONFIDENTIAL",
    contentType: "application/pdf",
    sha256: evidence.sha256,
  });
  lib = new ObligationLibrary({
    kernel: db.kernel,
    audit: db.audit,
    inbox,
    storage,
    now: () => clock,
  });
});
afterAll(async () => db?.end());

describe("obligation tasks (item (e)): the filed Companies Act list", () => {
  it("the filed list has the 13-column layout", () => {
    const rows = filedRows();
    expect(rows.length).toBe(26);
    expect(Object.keys(rows[0]!)).toEqual([...OBLIGATION_STANDARD_LABELS]);
  });

  it("refuses a value missing from the reviewed tables, naming it, and writes nothing", async () => {
    let err: { reason?: string; values?: readonly string[] } = {};
    await lib
      .import(cs, CODE, input({ frequencies: REVIEWED }))
      .catch((e: typeof err) => (err = e));
    expect(err.reason).toBe("frequency_unmapped");
    expect(err.values).toEqual([LEFT]);
    const roles: Record<string, string> = { ...ROLES };
    delete roles["Vigilance Officer"];
    await lib.import(cs, CODE, input({ responsible: roles })).catch((e: typeof err) => (err = e));
    expect(err.reason).toBe("responsible_unmapped");
    expect(err.values).toEqual(["Vigilance Officer"]);
    expect(
      await refusal(lib.import(cs, CODE, input({ rows: [{ ...filedRows()[0]!, "Due by": "x" }] }))),
    ).toBe("layout_mismatch");
    expect(await lib.obligations(cs, CODE)).toEqual([]);
  });

  it("imports the list, and schedules the next due date of each scheduled row", async () => {
    expect(await lib.import(cs, CODE, input())).toEqual({ imported: 26, updated: 0 });
    const obls = await lib.obligations(cs, CODE);
    expect(obls.length).toBe(26);
    const tasks = await lib.schedule(cs);
    const events = obls.filter((o) => o.recurrence.kind === "event").length;
    expect(tasks.length).toBe(26 - events);
    // "Quarterly" falls due at the quarter's end (the end of 31 December, at +05:30).
    const q = obls.find((o) => o.frequencyText === "Quarterly")!;
    const [qt] = await lib.tasks(cs, q.id);
    expect(qt!.occurrenceKey).toBe("2026-12-31");
    expect(qt!.dueAt.toISOString()).toBe("2026-12-31T18:29:59.999Z");
    // "Within 6 months of FY end": FY 2026-27 ends 31 March 2027, so 30 September 2027.
    const fy6 = obls.find((o) => o.frequencyText.startsWith("Within 6 months of FY end"))!;
    expect((await lib.tasks(cs, fy6.id))[0]!.occurrenceKey).toBe("2027-09-30");
    // One open inbox task per row, for its mapped role, with its due date.
    const holder = ctx("usr_holder", [q.assigneeRole]);
    const item = (await inbox.list(holder, { productModule: "obligation", recordRef: qt!.id }))[0]!;
    expect(item).toMatchObject({ assignee: { kind: "role", id: q.assigneeRole } });
    // Scheduling again raises nothing: each row already has its open task.
    expect(await lib.schedule(cs)).toEqual([]);
  });

  it("an event obligation (Within 30 days of the AGM) is due 30 days after the AGM recorded", async () => {
    const agm = (await lib.obligations(cs, CODE)).find((o) => o.frequencyText.includes("AGM"))!;
    expect(await lib.tasks(cs, agm.id)).toEqual([]);
    const raised = await lib.recordEvent(cs, "AGM", {
      occurredAt: new Date("2026-09-25T11:00:00+05:30"),
      ref: "agm_2026",
    });
    expect(raised.map((t) => [t.obligationId, t.occurrenceKey, localDateOf(t.dueAt)])).toEqual([
      [agm.id, "event:agm_2026", "2026-10-25"],
    ]);
    // The same AGM recorded again raises nothing.
    expect(
      await lib.recordEvent(cs, "AGM", {
        occurredAt: new Date("2026-09-25T11:00:00+05:30"),
        ref: "agm_2026",
      }),
    ).toEqual([]);
  });

  it("completing needs evidence; it resolves the task, writes Status and Evidence location back and schedules the next", async () => {
    const q = (await lib.obligations(cs, CODE)).find((o) => o.frequencyText === "Quarterly")!;
    const [open] = await lib.tasks(cs, q.id);
    expect(await refusal(lib.complete(cs, open!.id, { evidence: [] }))).toBe("evidence_required");
    expect(
      await refusal(
        lib.complete(cs, open!.id, { evidence: [{ ...evidence, sha256: "0".repeat(64) }] }),
      ),
    ).toBe("evidence_unverified");
    expect(
      await refusal(lib.complete(agentContext("tnt_a"), open!.id, { evidence: [evidence] })),
    ).toBe("IPB-SEC-004");
    const { task, next } = await lib.complete(cs, open!.id, {
      evidence: [evidence],
      note: "Synthetic filing made",
    });
    expect(task).toMatchObject({ state: "done", completedBy: "usr_cs" });
    expect(next!.occurrenceKey).toBe("2027-03-31");
    expect(await inbox.list(cs, { productModule: "obligation", recordRef: open!.id })).toEqual([]);
    const after = (await lib.obligations(cs, CODE)).find((o) => o.id === q.id)!;
    expect(after.status).toBe("Done on 2026-11-28 (due 2026-12-31)");
    expect(after.evidenceLocation).toBe(evidence.storageKey);
    expect(await refusal(lib.complete(cs, open!.id, { evidence: [evidence] }))).toBe("task_done");
    // The list as filed, for registerExport, with the written-back columns.
    const row = (await lib.rows(cs, CODE)).find((r) => r["Sr."] === q.sr)!;
    expect(Object.keys(row)).toEqual([...OBLIGATION_STANDARD_LABELS]);
    expect(row).toMatchObject({
      Status: "Done on 2026-11-28 (due 2026-12-31)",
      "Evidence location": evidence.storageKey,
      "Due date": "2027-03-31",
    });
  });

  it("a re-import updates the rows by Sr. and keeps their status and evidence", async () => {
    expect(await lib.import(cs, CODE, input())).toEqual({ imported: 0, updated: 26 });
    const q = (await lib.obligations(cs, CODE)).find((o) => o.frequencyText === "Quarterly")!;
    expect(q.evidenceLocation).toBe(evidence.storageKey);
  });

  it("keeps each tenant's obligations to itself (RLS)", async () => {
    const other = ctx("usr_b", ["ORG_ADMIN"], "tnt_b");
    expect(await lib.obligations(other, CODE)).toEqual([]);
    expect(await lib.schedule(other)).toEqual([]);
    const any = (await lib.obligations(cs, CODE))[0]!;
    expect(await lib.tasks(other, any.id)).toEqual([]);
  });
});

describe("LDC-71: intervals, hours and business days", () => {
  const rows = [
    {
      "Sr.": "1",
      "Action / evidence": "Synthetic review",
      Responsible: "CS",
      "Frequency / timeline": "Every two years",
    },
    {
      "Sr.": "2",
      "Action / evidence": "Synthetic report",
      Responsible: "CS",
      "Frequency / timeline": "Within 6 hours (regulatory)",
    },
    {
      "Sr.": "3",
      "Action / evidence": "Synthetic intimation",
      Responsible: "CS",
      "Frequency / timeline": "Within 2 working days of exit (regulatory)",
    },
  ];
  const frequencies: Record<string, Recurrence> = {
    "Every two years": {
      kind: "interval",
      every: { count: 2, unit: "years" },
      anchor: "2027-06-30",
    },
    "Within 6 hours (regulatory)": {
      kind: "event",
      event: "cyber_incident",
      offset: { count: 6, unit: "hours", direction: "after" },
    },
    "Within 2 working days of exit (regulatory)": {
      kind: "event",
      event: "employee_exit",
      offset: { count: 2, unit: "business_days", direction: "after" },
    },
  };
  const responsible = { CS: "LDC_COMPANY_SECRETARY" };
  const b = ctx("usr_b_cs", ["ORG_ADMIN", "LDC_COMPANY_SECRETARY"], "tnt_b");

  it("an interval and an hour offset; business days refused without a calendar, counted with one", async () => {
    await lib.import(b, "LDC71-SYN", { rows, frequencies, responsible });
    const [interval] = await lib.schedule(b);
    expect(interval!.occurrenceKey).toBe("2027-06-30");
    const [six] = await lib.recordEvent(b, "cyber_incident", {
      occurredAt: new Date("2026-11-28T10:15:00+05:30"),
      ref: "inc_1",
    });
    expect(six!.dueAt.toISOString()).toBe("2026-11-28T10:45:00.000Z");
    expect(
      await refusal(
        lib.recordEvent(b, "employee_exit", {
          occurredAt: new Date("2026-11-27T12:00:00+05:30"),
          ref: "ex_1",
        }),
      ),
    ).toBe("business_calendar_required");
    const withCalendar = new ObligationLibrary({
      kernel: db.kernel,
      audit: db.audit,
      inbox,
      calendar: { isBusinessDay: (d) => ![0, 6].includes(new Date(`${d}T00:00:00Z`).getUTCDay()) },
      now: () => clock,
    });
    // 27 November 2026 is a Friday: two business days later is Tuesday 1 December.
    const [exit] = await withCalendar.recordEvent(b, "employee_exit", {
      occurredAt: new Date("2026-11-27T12:00:00+05:30"),
      ref: "ex_1",
    });
    expect(localDateOf(exit!.dueAt)).toBe("2026-12-01");
  });

  it("a missing year of the calendar stops neither the task at hand nor the other rows", async () => {
    await db.admin.query(
      "insert into tenancy.tenant (id, product, name) values ('tnt_c', 'LDC', 'C') on conflict do nothing",
    );
    const c = ctx("usr_c_cs", ["ORG_ADMIN", "LDC_COMPANY_SECRETARY"], "tnt_c");
    const withYears = (years: number[]) =>
      new ObligationLibrary({
        kernel: db.kernel,
        audit: db.audit,
        inbox,
        calendar: holidayListCalendar({ state: "MH", weeklyOff: "SUN", years, holidays: [] }),
        now: () => new Date("2027-09-20T06:00:00Z"),
      });
    const one = withYears([2027]);
    await one.import(c, "LD54-SYN", {
      rows: rows.slice(0, 2).map((r, i) => ({ ...r, "Frequency / timeline": `Q${i}` })),
      frequencies: {
        Q0: P("quarterly", { count: 10, unit: "business_days" }),
        Q1: P("quarterly"),
      },
      responsible,
    });
    const [ten, plain] = await one.schedule(c);
    expect([ten, plain].map((t) => localDateOf(t!.dueAt))).toEqual(["2027-10-12", "2027-09-30"]);
    const done = await one.complete(c, ten!.id, { evidence: [evidence] });
    expect(done).toMatchObject({ task: { state: "done" }, next: null });
    // The other row goes on, and the first one has its next task once the list is there.
    const other = await one.complete(c, plain!.id, { evidence: [evidence] });
    expect(localDateOf(other.next!.dueAt)).toBe("2027-12-31");
    expect(await one.schedule(c)).toEqual([]);
    const later = await withYears([2027, 2028]).schedule(c);
    expect(later.map((t) => localDateOf(t.dueAt))).toEqual(["2028-01-12"]);
  });
});
