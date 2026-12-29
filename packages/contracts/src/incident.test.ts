import { describe, expect, it } from "vitest";
import {
  INCIDENT_CLOCKS,
  INCIDENT_DRAFTS,
  IncidentInput,
  IncidentUpdate,
  incidentClocks,
  incidentDraft,
  incidentDueAt,
  incidentOpenClocks,
  incidentView,
  type IncidentClock,
  type IncidentEntry,
} from "./incident.js";
import { holidayCalendar } from "./calendar.js";

const NOTICED = "2027-06-01T04:00:00.000Z";
const all = Object.values(INCIDENT_CLOCKS);
const input = (over: object = {}) =>
  IncidentInput.parse({
    noticedAt: NOTICED,
    severity: "SEV2",
    class: "DATA_BREACH",
    title: "A copy in a wrong place",
    affectedData: ["CONTACT_DETAILS"],
    known: "A copy of a list was in a wrong place for ten minutes.",
    ...over,
  });
type Part = { kind: IncidentEntry["kind"]; body?: object; ref?: string; by?: string };
const record = (over: object, clocks: readonly IncidentClock[], ...rest: Part[]) => ({
  id: "inc_1",
  number: "INC-2027-000001",
  entries: [{ kind: "opened", body: { ...input(over), clocks: [...clocks] } } as Part, ...rest].map(
    (e, i) =>
      ({
        id: `e${i + 1}`,
        seq: i + 1,
        at: NOTICED,
        by: e.by ?? "usr_a",
        kind: e.kind,
        body: e.body ?? {},
        ref: e.ref ?? null,
      }) as IncidentEntry,
  ),
});
const at = (hours: number) => ({ now: new Date(Date.parse(NOTICED) + hours * 3_600_000) });
const state = (v: ReturnType<typeof incidentView>, id: string) =>
  v.clocks.find((c) => c.clock.id === id)?.state;

describe("the clocks of an incident (C4)", () => {
  it("@IPB-02-57 six hours count from the time at which it was noticed", () => {
    const r = record({}, [INCIDENT_CLOCKS.certIn]);
    expect(incidentView(r, at(5)).clocks[0]).toMatchObject({
      state: "running",
      dueAt: "2027-06-01T10:00:00.000Z",
    });
    expect(state(incidentView(r, at(6)), "cert_in")).toBe("running");
    expect(state(incidentView(r, at(6.01)), "cert_in")).toBe("overdue");
  });

  it("every clock has a source and none is confirmed", () => {
    for (const c of all) {
      expect(c.source.text.length).toBeGreaterThan(5);
      expect(c.confirmed).toBeNull();
    }
    expect(() => incidentClocks([INCIDENT_CLOCKS.certIn, INCIDENT_CLOCKS.certIn])).toThrow(
      RangeError,
    );
    expect(() =>
      incidentClocks([{ ...INCIDENT_CLOCKS.certIn, source: undefined as never }]),
    ).toThrow();
  });

  it("without delay means now, and the duty of 13 May 2027 is named, not hidden", () => {
    const before = incidentView(record({ noticedAt: "2027-05-12T04:00:00Z" }, all), at(-480));
    expect(before.clocks.find((c) => c.clock.id === "dp_board")).toMatchObject({
      state: "now",
      dueAt: null,
      inForce: false,
    });
    const after = incidentView(record({ noticedAt: "2027-05-12T19:00:00Z" }, all), at(-450));
    // 13 May in India already.
    expect(after.clocks.find((c) => c.clock.id === "dp_board")!.inForce).toBe(true);
  });

  it("a clock for some classes only is there only for them, and stays when the class changes", () => {
    expect(
      incidentView(record({ class: "SERVICE_DISRUPTION" }, all), at(1)).clocks.map(
        (c) => c.clock.id,
      ),
    ).toEqual(["cert_in", "review"]);
    const later = record({ class: "SERVICE_DISRUPTION" }, all, {
      kind: "update",
      body: { class: "DATA_BREACH" },
    });
    expect(state(incidentView(later, at(1)), "dp_board_report")).toBe("running");
    const back = record({}, all, { kind: "update", body: { class: "SERVICE_DISRUPTION" } });
    expect(state(incidentView(back, at(1)), "dp_board_report")).toBe("running");
  });

  it("a clock only becomes earlier", () => {
    const r = record(
      {},
      [INCIDENT_CLOCKS.certIn],
      { kind: "update", body: { noticedAt: "2027-06-01T03:00:00Z" } },
      { kind: "update", body: { noticedAt: "2027-06-01T09:00:00Z" } },
    );
    expect(incidentView(r, at(1)).clocks[0]!.dueAt).toBe("2027-06-01T09:00:00.000Z");
  });

  it("working days need a calendar; without one the clock says now and is not forgotten", () => {
    const r = record({}, [INCIDENT_CLOCKS.review], {
      kind: "update",
      body: { facts: { resolved: "2027-06-04T06:00:00Z" } },
    });
    expect(state(incidentView(record({}, [INCIDENT_CLOCKS.review]), at(1)), "review")).toBe(
      "waiting",
    );
    expect(state(incidentView(r, at(1)), "review")).toBe("now");
    const calendar = holidayCalendar(["2027-06-08"]);
    expect(incidentView(r, { ...at(1), calendar }).clocks[0]).toMatchObject({
      state: "running",
      // Friday the 4th; Monday, then Wednesday to Friday, then Monday the 14th.
      dueAt: "2027-06-14T18:29:59.999Z",
    });
    expect(
      incidentDueAt({ count: 2, unit: "days" }, "2027-06-01T20:00:00Z"),
      "2 June in India, so the last day is 4 June",
    ).toBe("2027-06-04T18:29:59.999Z");
  });

  it("a clock ends by telling, by nothing else, and by two people who say that it does not count", () => {
    const told = (over: object = {}) => ({
      kind: "told" as const,
      body: {
        clock: "cert_in",
        to: "CERT-In",
        at: "2027-06-01T11:00:00Z",
        how: "PORTAL",
        complete: true,
        ...over,
      },
    });
    const one = [INCIDENT_CLOCKS.certIn];
    expect(incidentView(record({}, one, told()), at(9)).clocks[0]).toMatchObject({
      state: "told",
      late: true,
    });
    expect(state(incidentView(record({}, one, told({ complete: false })), at(1)), "cert_in")).toBe(
      "running",
    );
    expect(state(incidentView(record({}, one, told({ clock: undefined })), at(1)), "cert_in")).toBe(
      "running",
    );
    expect(
      state(
        incidentView(record({}, one, told(), { kind: "taken_back", ref: "e2" }), at(1)),
        "cert_in",
      ),
    ).toBe("running");
    const no: Part = { kind: "not_needed", body: { clocks: ["cert_in"], why: "It was a drill." } };
    const asked = incidentView(record({}, one, no), at(1));
    expect(asked.clocks[0]).toMatchObject({ state: "running", asked: { entryId: "e2" } });
    expect(incidentOpenClocks(asked)).toHaveLength(1);
    const both = incidentView(
      record({}, one, no, { kind: "confirmed", ref: "e2", by: "usr_b" }),
      at(1),
    );
    expect(incidentOpenClocks(both)).toEqual([]);
    const undone = record(
      {},
      one,
      no,
      { kind: "confirmed", ref: "e2" },
      { kind: "taken_back", ref: "e2" },
    );
    expect(state(incidentView(undone, at(1)), "cert_in")).toBe("running");
  });
});

describe("what people write", () => {
  it("refuses an unknown field, an empty update and a text with a control character or a PAN", () => {
    expect(() => input({ reporterName: "x" })).toThrow();
    expect(() => IncidentUpdate.parse({})).toThrow();
    expect(() => input({ known: "a text\u0001 with a hidden sign" })).toThrow();
    expect(() => input({ known: "The PAN ABCPE1234F was in the list." })).toThrow();
  });
});

describe("the drafts", () => {
  const v = incidentView(record({ occurredAt: "2027-06-01T03:30:00Z" }, all), at(1));
  it("names what is missing and invents nothing", () => {
    const d = incidentDraft(INCIDENT_DRAFTS.certIn, v, { organisation: "Example Ltd" });
    expect(d.body).toContain("Reported by: Example Ltd");
    expect(d.body).toContain("Noticed at: 1 June 2027");
    expect(d.body).toContain("9:30 IST");
    expect(d.body).toContain("What is not known yet: [fill in: not known]");
    expect(d.missing).toEqual(["contact", "cert_in_category", "systems", "not_known", "done"]);
  });
  it("does not read a name inside what was filled in", () => {
    const d = incidentDraft({ subject: "{{a}}", body: "{{constructor}}" }, v, {
      a: "{{number}} $&",
    });
    expect(d.subject).toBe("{{number}} $&");
    expect(d.missing).toEqual(["constructor"]);
  });
  it("has a draft for each clock that somebody outside is told by, and only for clocks that exist", () => {
    const named = new Set(Object.values(INCIDENT_DRAFTS).flatMap((t) => t.clocks));
    expect(named).toEqual(new Set(all.map((c) => c.id).filter((id) => id !== "review")));
  });
});

describe("who sees to an incident (PR-FBX-922)", () => {
  it("is a user's id or a role, given at the start or later, and nobody until then", () => {
    expect(incidentView(record({}, all), at(1)).owner).toBeNull();
    const opened = record({ owner: "ORG_ADMIN" }, all);
    expect(incidentView(opened, at(1)).owner).toBe("ORG_ADMIN");
    const body = IncidentUpdate.parse({ owner: "usr_b" });
    expect(
      incidentView(record({ owner: "ORG_ADMIN" }, all, { kind: "update", body }), at(1)).owner,
    ).toBe("usr_b");
    for (const owner of ["Some Body", "a@b.example", "", "x"])
      expect(IncidentUpdate.safeParse({ owner }).success).toBe(false);
  });
});
