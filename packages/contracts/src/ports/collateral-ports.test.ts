// PR-FBX-909 (R1-D-433): the PLEDGE_DEP, LIEN_RTA and PRICE_FEED ports' registration, state
// machines and the checks every adapter shares.
import { describe, expect, it } from "vitest";
import { findAadhaarLike } from "../aadhaar.js";
import { PORT_CATALOGUE, R1_PORTS } from "./catalogue.js";
import { portDefaultDataClass } from "./common.js";
import { LIEN_STATES, LIEN_TRANSITIONS, LienRequest, prepareLienRta } from "./lien-rta.js";
import {
  PLEDGE_CANCELLABLE,
  PLEDGE_STATES,
  PLEDGE_TRANSITIONS,
  PledgeRequest,
  pledgeTransitionAllowed,
  preparePledgeDep,
  preparePledgeRef,
} from "./pledge-dep.js";
import {
  PriceSnapshotSchema,
  preparePriceQuery,
  priceSnapshotAge,
  type PriceSnapshot,
} from "./price-feed.js";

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
});
