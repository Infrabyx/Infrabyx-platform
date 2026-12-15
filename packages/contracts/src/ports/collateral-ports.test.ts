// PR-FBX-909 (R1-D-433): the PLEDGE_DEP, LIEN_RTA and PRICE_FEED ports' registration, state
// machines and the checks every adapter shares.
import { describe, expect, it } from "vitest";
import { findAadhaarLike } from "../aadhaar.js";
import { PORT_CATALOGUE, R1_PORTS } from "./catalogue.js";
import { portDefaultDataClass } from "./common.js";
import {
  LIEN_IN_FORCE,
  LIEN_STATES,
  LIEN_TRANSITIONS,
  LienRequest,
  LienRecordSchema,
  LieneeStatementSchema,
  assertLieneeStatementSize,
  prepareLienRta,
  prepareLieneeStatementQuery,
} from "./lien-rta.js";
import {
  PLEDGE_CANCELLABLE,
  PLEDGE_IN_FORCE,
  PLEDGE_STATES,
  PLEDGE_TRANSITIONS,
  PledgeRecordSchema,
  PledgeRequest,
  PledgeeStatementSchema,
  STATEMENT_MAX_ENTRIES,
  assertPledgeeStatementSize,
  indiaDate,
  pledgeTransitionAllowed,
  pledgedLinesOfAgreement,
  preparePledgeDep,
  preparePledgeRef,
  preparePledgeeStatementQuery,
} from "./pledge-dep.js";
import {
  PriceSnapshotSchema,
  exactPriceSnapshot,
  preparePriceQuery,
  priceSnapshotAge,
  type PriceFeedPort,
  type PriceSnapshot,
} from "./price-feed.js";
import {
  COLLATERAL_RAIL_OF_ADAPTER,
  collateralProviderRef,
  parseCollateralProviderRef,
} from "./collateral-ref.js";

const A = "INE002A01018";
const B = "INE009A01021";
const T = "2026-12-12T10:00:00+05:30";
const pledge = {
  pledgeRequestId: "plr_01JA",
  pledgorAccount: "1208160000000001",
  pledgeeAccount: "IN30000000000002",
  agreementNo: "LAS-2026-0001",
  securities: [{ isin: A, units: "100" }],
  expiresAt: T,
};
const snap: PriceSnapshot = {
  kind: "EQUITY_BHAVCOPY",
  asOf: "2026-12-14",
  fileAsOf: "2026-12-11",
  sourceFileSha256: "a".repeat(64),
  fetchedAt: T,
  prices: [
    { isin: A, price: "1234.55" },
    { isin: B, price: "1500" },
  ],
  adapter: "fake",
};

describe("PR-FBX-909 ports", () => {
  it("are registered: tier 2, ADR-0019, R1 ports, CONFIDENTIAL by default", () => {
    for (const [name, prefix] of [
      ["PLEDGE_DEP", "int.pledge_dep."],
      ["LIEN_RTA", "int.lien_rta."],
      ["PRICE_FEED", "int.price_feed."],
    ] as const) {
      expect(PORT_CATALOGUE[name]).toMatchObject({
        tier: 2,
        configPrefix: prefix,
        interfaceDefined: true,
      });
      expect(PORT_CATALOGUE[name].ownerFile).toContain("ADR-0019");
      expect(R1_PORTS).toContain(name);
      expect(portDefaultDataClass(name)).toBe("CONFIDENTIAL");
    }
  });

  it("moves a pledge only along Part 7.3's arrows; terminal states end it", () => {
    expect(pledgeTransitionAllowed("PENDING_DP_APPROVAL", "ACCEPTED")).toBe(true);
    expect(pledgeTransitionAllowed("ACCEPTED", "CONFIRMED")).toBe(true);
    expect(pledgeTransitionAllowed("REQUESTED", "CONFIRMED")).toBe(false);
    expect(pledgeTransitionAllowed("CONFIRMED", "REJECTED")).toBe(false);
    for (const s of ["CLOSED", "INVOKED", "REJECTED", "EXPIRED", "FAILED"] as const)
      expect(PLEDGE_TRANSITIONS[s]).toEqual([]);
    for (const s of PLEDGE_STATES)
      for (const t of PLEDGE_TRANSITIONS[s]) expect(PLEDGE_STATES).toContain(t);
    expect(PLEDGE_CANCELLABLE).not.toContain("ACCEPTED");
    for (const s of LIEN_STATES)
      for (const t of LIEN_TRANSITIONS[s]) expect(LIEN_STATES).toContain(t);
  });

  it("checks a pledge request: demat by ISIN, once each, never to the pledgor's own account", () => {
    expect(PledgeRequest.safeParse(pledge).success).toBe(true);
    expect(
      PledgeRequest.safeParse({ ...pledge, securities: [{ scheme_code: "120503", units: "1" }] })
        .success,
    ).toBe(false);
    expect(
      PledgeRequest.safeParse({
        ...pledge,
        securities: [
          { isin: A, units: "1" },
          { isin: A, units: "2" },
        ],
      }).success,
    ).toBe(false);
    expect(
      PledgeRequest.safeParse({ ...pledge, pledgeeAccount: pledge.pledgorAccount }).success,
    ).toBe(false);
    expect(PledgeRequest.safeParse({ ...pledge, otp: "123456" }).success).toBe(false);
  });

  it("refuses a PAN or REGULATED class before anything is sent", () => {
    expect(preparePledgeDep("a", PledgeRequest, pledge).pledgeRequestId).toBe("plr_01JA");
    expect(() =>
      preparePledgeDep("a", PledgeRequest, { ...pledge, agreementNo: "ABCPE1234F" }),
    ).toThrow(
      expect.objectContaining({
        code: "IPB-PORT-003",
        meta: expect.objectContaining({ reason: "personal_data" }),
      }),
    );
    expect(() => preparePledgeRef("a", "plr_01JA", { dataClass: "REGULATED" })).toThrow(
      expect.objectContaining({ meta: expect.objectContaining({ reason: "data_class" }) }),
    );
    const lien = {
      lienRequestId: "lnr_01JA",
      folio: "1234567/89",
      lieneeRef: "lender_01",
      agreementNo: "LAMF-2026-0001",
      units: [{ scheme_code: "120503", units: "10.5" }],
      expiresAt: T,
    };
    expect(prepareLienRta("a", LienRequest, lien).folio).toBe("1234567/89");
    expect(LienRequest.safeParse({ ...lien, units: [{ isin: A, units: "1" }] }).success).toBe(
      false,
    );
  });

  it("does not read a demat account id as an Aadhaar number, but refuses one elsewhere", () => {
    let n = 1208160000000000;
    while (findAadhaarLike(String(n)).length === 0) n++;
    const acct = String(n);
    const r = preparePledgeDep("a", PledgeRequest, { ...pledge, pledgorAccount: acct });
    expect(r.pledgorAccount).toBe(acct);
    const f = findAadhaarLike(acct)[0]!;
    const run = acct.slice(f.start, f.end);
    expect(() =>
      preparePledgeDep("a", PledgeRequest, {
        ...pledge,
        agreementNo: `LAS-${run}`,
      }),
    ).toThrow(
      expect.objectContaining({ meta: expect.objectContaining({ reason: "personal_data" }) }),
    );
  });

  it("carries the file's hash and own date; a NAV by scheme code; a file never after the date asked", () => {
    expect(PriceSnapshotSchema.safeParse(snap).success).toBe(true);
    expect(PriceSnapshotSchema.safeParse({ ...snap, fileAsOf: "2026-12-15" }).success).toBe(false);
    expect(
      PriceSnapshotSchema.safeParse({ ...snap, sourceFileSha256: "A".repeat(64) }).success,
    ).toBe(false);
    expect(PriceSnapshotSchema.safeParse({ ...snap, kind: "MF_NAV" }).success).toBe(false);
    expect(
      PriceSnapshotSchema.safeParse({
        ...snap,
        kind: "MF_NAV",
        prices: [{ scheme_code: "120503", price: "45.1234" }],
      }).success,
    ).toBe(true);
    expect(
      PriceSnapshotSchema.safeParse({ ...snap, prices: [{ isin: "INE002A01019", price: "1" }] })
        .success,
    ).toBe(false);
    expect(() =>
      preparePriceQuery("a", "EQUITY_BHAVCOPY", "2026-12-14", { dataClass: "REGULATED" }),
    ).toThrow(expect.objectContaining({ meta: expect.objectContaining({ reason: "data_class" }) }));
  });

  it("ages a file in business days, skipping weekends and holidays", () => {
    // Friday 11 Dec read on Monday 14 Dec: one business day.
    expect(priceSnapshotAge(snap, "2026-12-14")).toBe(1);
    expect(priceSnapshotAge(snap, "2026-12-11")).toBe(0);
    expect(priceSnapshotAge(snap, "2026-12-15")).toBe(2);
    expect(priceSnapshotAge(snap, "2026-12-15", ["2026-12-14"])).toBe(1);
    expect(() => priceSnapshotAge(snap, "2026-12-10")).toThrow(RangeError);
  });

  describe("PR-FBX-928 (R1-D-460): the pledgee's and lienee's statements", () => {
    const pledgee = "IN30000000000002";
    const entry = {
      pledgeRef: "psn-0001",
      pledgorAccount: "1208160000000001",
      isin: A,
      units: "100",
      state: "CONFIRMED",
    };
    const st = {
      pledgeeAccount: pledgee,
      asOf: "2026-12-14",
      statementRef: "CDSL-STMT-0001",
      entries: [entry, { ...entry, isin: B, units: "0.5" }],
      adapter: "cdsl-las",
    };
    const lien = {
      lienRef: "lien-0001",
      folio: "1234567/89",
      scheme_code: "120503",
      units: "10.5",
      state: "MARKED",
    };
    const lst = {
      lieneeRef: "lender_01",
      asOf: "2026-12-14",
      statementRef: "CAMS-STMT-0001",
      entries: [lien],
      adapter: "cams",
    };

    it("lists only what is in force, by id and units, each pledge and ISIN once", () => {
      expect(PLEDGE_IN_FORCE).toEqual(["CONFIRMED", "CLOSURE_REQUESTED", "INVOCATION_REQUESTED"]);
      expect(LIEN_IN_FORCE).toEqual(["MARKED", "REVOCATION_REQUESTED", "INVOCATION_REQUESTED"]);
      expect(PledgeeStatementSchema.safeParse(st).success).toBe(true);
      expect(PledgeeStatementSchema.safeParse({ ...st, entries: [] }).success).toBe(true);
      for (const bad of [
        { ...st, entries: [{ ...entry, state: "ACCEPTED" }] },
        { ...st, entries: [{ ...entry, state: "CLOSED" }] },
        { ...st, entries: [entry, entry] },
        { ...st, entries: [{ ...entry, units: "0" }] },
        { ...st, entries: [{ ...entry, units: "1.23456" }] },
        { ...st, entries: [{ ...entry, pledgorAccount: pledgee }] },
        { ...st, entries: [{ ...entry, pledgor_name: "x" }] },
        { ...st, statementRef: undefined },
        { ...st, pan: "ABCPE1234F" },
      ])
        expect(PledgeeStatementSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
      expect(LieneeStatementSchema.safeParse(lst).success).toBe(true);
      for (const bad of [
        { ...lst, entries: [{ ...lien, state: "REVOKED" }] },
        { ...lst, entries: [lien, lien] },
        { ...lst, entries: [{ ...lien, isin: A }] },
        { ...lst, entries: [{ ...lien, investor_name: "x" }] },
      ])
        expect(LieneeStatementSchema.safeParse(bad).success, JSON.stringify(bad)).toBe(false);
    });

    it("refuses more than 10,000 entries rather than cut a statement short", () => {
      expect(STATEMENT_MAX_ENTRIES).toBe(10_000);
      expect(() => assertPledgeeStatementSize("a", 10_000)).not.toThrow();
      expect(() => assertPledgeeStatementSize("a", 10_001)).toThrow(
        expect.objectContaining({
          code: "IPB-PORT-001",
          meta: expect.objectContaining({ reason: "unsupported" }),
        }),
      );
      expect(() => assertLieneeStatementSize("a", 10_001)).toThrow(
        expect.objectContaining({ meta: expect.objectContaining({ reason: "unsupported" }) }),
      );
      const many = Array.from({ length: 10_001 }, (_, i) => ({ ...entry, pledgeRef: `psn-${i}` }));
      expect(PledgeeStatementSchema.safeParse({ ...st, entries: many }).success).toBe(false);
    });

    it("dates a statement in India and refuses a day that has not begun there", () => {
      // 18:29 UTC on 15 Dec is 23:59 in India; 18:30 UTC is midnight of the 16th.
      expect(indiaDate(new Date("2026-12-15T18:29:00Z"))).toBe("2026-12-15");
      expect(indiaDate(new Date("2026-12-15T18:30:00Z"))).toBe("2026-12-16");
      const before = new Date("2026-12-15T18:29:00Z");
      const q = { pledgeeAccount: pledgee, asOf: "2026-12-15" };
      expect(preparePledgeeStatementQuery("a", q, before)).toEqual(q);
      expect(() => preparePledgeeStatementQuery("a", { ...q, asOf: "2026-12-16" }, before)).toThrow(
        expect.objectContaining({
          code: "IPB-PORT-001",
          meta: expect.objectContaining({ reason: "unsupported" }),
        }),
      );
      expect(
        preparePledgeeStatementQuery(
          "a",
          { ...q, asOf: "2026-12-16" },
          new Date("2026-12-15T18:30:00Z"),
        ).asOf,
      ).toBe("2026-12-16");
      expect(() =>
        prepareLieneeStatementQuery("a", { lieneeRef: "lender_01", asOf: "2026-12-16" }, before),
      ).toThrow(
        expect.objectContaining({ meta: expect.objectContaining({ reason: "unsupported" }) }),
      );
    });

    it("refuses a PAN, a REGULATED call or an unknown field before anything is sent", () => {
      const now = new Date("2026-12-15T06:00:00Z");
      const q = { pledgeeAccount: pledgee, asOf: "2026-12-15" };
      expect(() => preparePledgeeStatementQuery("a", { ...q, note: "ABCPE1234F" }, now)).toThrow(
        expect.objectContaining({
          code: "IPB-PORT-003",
          meta: expect.objectContaining({ reason: "personal_data" }),
        }),
      );
      expect(() => preparePledgeeStatementQuery("a", q, now, { dataClass: "REGULATED" })).toThrow(
        expect.objectContaining({ meta: expect.objectContaining({ reason: "data_class" }) }),
      );
      expect(() => preparePledgeeStatementQuery("a", { ...q, extra: "x" }, now)).toThrow();
      expect(() =>
        prepareLieneeStatementQuery("a", { lieneeRef: "ABCPE1234F", asOf: "2026-12-15" }, now),
      ).toThrow(
        expect.objectContaining({ meta: expect.objectContaining({ reason: "personal_data" }) }),
      );
    });
  });

  describe("PR-FBX-978 (R1-D-474): one reference per pledge, one loan's lines, the last action", () => {
    it("makes and reads one provider reference across the two ports", () => {
      expect(collateralProviderRef("CDSL", "plr_01")).toBe("CDSL:plr_01");
      expect(collateralProviderRef("MF", "lnr:01")).toBe("MF:lnr:01");
      expect(parseCollateralProviderRef("NSDL:plr_01")).toEqual({
        rail: "NSDL",
        requestId: "plr_01",
      });
      expect(parseCollateralProviderRef("MF:lnr:01")).toEqual({ rail: "MF", requestId: "lnr:01" });
      for (const bad of ["plr_01", "BSE:plr_01", "CDSL:", "CDSL:a b", "cdsl:plr_01"])
        expect(parseCollateralProviderRef(bad)).toBeNull();
      expect(() => collateralProviderRef("BSE" as "CDSL", "plr_01")).toThrow();
      expect(() => collateralProviderRef("CDSL", "x")).toThrow();
      expect(COLLATERAL_RAIL_OF_ADAPTER["nsdl-epledge"]).toBe("NSDL");
      expect(COLLATERAL_RAIL_OF_ADAPTER.kfintech).toBe("MF");
    });

    it("reads one loan's lines from a statement, never an entry without its agreement number", () => {
      const st = {
        entries: [
          { pledgeRef: "PSN1", agreementNo: "LAS-1", isin: "INE002A01018" },
          { pledgeRef: "PSN2", agreementNo: "LAS-2", isin: "INE002A01018" },
          { pledgeRef: "PSN3", isin: "INE009A01021" },
          { pledgeRef: "PSN1", agreementNo: "LAS-1", isin: "INE009A01021" },
        ],
      };
      expect(pledgedLinesOfAgreement(st, "LAS-1").map((e) => e.isin)).toEqual([
        "INE002A01018",
        "INE009A01021",
      ]);
      expect(pledgedLinesOfAgreement(st, "LAS-9")).toEqual([]);
    });

    it("carries the closure or revocation last lodged on the record, strictly", () => {
      const base = {
        pledgeRequestId: "plr_01",
        state: "CLOSURE_REQUESTED",
        securities: [{ isin: "INE002A01018", units: "1" }],
        updatedAt: "2026-12-15T10:00:00Z",
        adapter: "fake",
      };
      const ok = { ...base, lastAction: { kind: "CLOSURE", requestId: "cls_01" } };
      expect(PledgeRecordSchema.safeParse(ok).success).toBe(true);
      expect(
        PledgeRecordSchema.safeParse({
          ...base,
          lastAction: { kind: "REVOCATION", requestId: "x01" },
        }).success,
      ).toBe(false);
      expect(
        PledgeRecordSchema.safeParse({ ...ok, lastAction: { ...ok.lastAction, extra: 1 } }).success,
      ).toBe(false);
      expect(
        LienRecordSchema.safeParse({
          lienRequestId: "lnr_01",
          state: "REVOKED",
          units: [{ scheme_code: "120503", units: "1" }],
          lastAction: { kind: "REVOCATION", requestId: "rvk_01" },
          updatedAt: "2026-12-15T10:00:00Z",
          adapter: "fake",
        }).success,
      ).toBe(true);
    });

    it("answers one date's exact price file and refuses another day's as not_found", async () => {
      const snap = (fileAsOf: string) => ({
        kind: "MF_NAV" as const,
        asOf: "2026-12-14",
        fileAsOf,
        sourceFileSha256: "0".repeat(64),
        fetchedAt: "2026-12-14T10:00:00Z",
        prices: [{ scheme_code: "120503", price: "10.5" }],
        adapter: "fake-price",
      });
      const port = (fileAsOf: string) =>
        ({ snapshot: async () => snap(fileAsOf) }) as unknown as PriceFeedPort;
      expect((await exactPriceSnapshot(port("2026-12-14"), "MF_NAV", "2026-12-14")).fileAsOf).toBe(
        "2026-12-14",
      );
      await expect(
        exactPriceSnapshot(port("2026-12-11"), "MF_NAV", "2026-12-14"),
      ).rejects.toMatchObject({
        code: "IPB-PORT-001",
        meta: { reason: "not_found", definite: true },
      });
    });
  });
});
