// PR-FBX-909 (R1-D-433): the PLEDGE_DEP, LIEN_RTA and PRICE_FEED contracts run against the fakes,
// as every adapter's do; then what only the fakes promise.
import { describe, expect, it } from "vitest";
import { LieneeStatementSchema, PledgeeStatementSchema } from "@infrabyx/contracts/ports";
import { defineContractSuite } from "../contract.js";
import {
  COLLATERAL_ISINS,
  FakeLienRta,
  FakePledgeDepository,
  FakePriceFeed,
  collateralSamples,
  lienRtaContractCases,
  lienRtaFakeFixtures,
  pledgeDepContractCases,
  pledgeDepFakeFixtures,
  priceFeedContractCases,
  priceFeedFakeFixtures,
} from "./collateral.js";

const pledges = new FakePledgeDepository();
defineContractSuite("PLEDGE_DEP", () => pledges, pledgeDepContractCases(pledgeDepFakeFixtures));
const liens = new FakeLienRta();
defineContractSuite("LIEN_RTA", () => liens, lienRtaContractCases(lienRtaFakeFixtures));
defineContractSuite(
  "PRICE_FEED",
  () => new FakePriceFeed(),
  priceFeedContractCases(priceFeedFakeFixtures),
);

describe("the collateral fakes", () => {
  it("reject a pledge beyond the free balance, and move only along the arrows", async () => {
    const p = new FakePledgeDepository();
    p.seedHoldings("1208160000000009", { [COLLATERAL_ISINS[0]]: "50" });
    const r = await p.requestPledge(
      collateralSamples.pledge({ pledgorAccount: "1208160000000009" }),
    );
    expect(r).toMatchObject({ state: "REJECTED", reason: "INSUFFICIENT_FREE_BALANCE" });
    expect(() => p.advance(r.pledgeRequestId, "CONFIRMED")).toThrow(/no arrow/);
    expect(p.accepted).toBe(1);
  });

  it("state a pledgee's pledges as they stood at the end of the day in India, sorted, with a fixed reference", async () => {
    let now = new Date("2026-12-14T18:00:00Z"); // 23:30 on 14 Dec in India
    const p = new FakePledgeDepository({ now: () => now });
    const pledgee = "IN30000000000928";
    const ids: string[] = [];
    for (const securities of [
      [{ isin: COLLATERAL_ISINS[1], units: "2" }],
      [
        { isin: COLLATERAL_ISINS[1], units: "1" },
        { isin: COLLATERAL_ISINS[0], units: "3.25" },
      ],
    ]) {
      const req = collateralSamples.pledge({ pledgeeAccount: pledgee, securities });
      await p.requestPledge(req);
      for (const s of ["PENDING_DP_APPROVAL", "ACCEPTED", "CONFIRMED"] as const)
        p.advance(req.pledgeRequestId, s);
      ids.push(req.pledgeRequestId);
    }
    now = new Date("2026-12-14T19:00:00Z"); // 00:30 on 15 Dec in India
    const ref = (await p.pledgeStatus(ids[0]!)).pledgeRef!;
    await p.requestClosure(ref, { requestId: "cls_928" });
    p.advance(ids[0]!, "CLOSED");
    // 14 Dec: both in force; 15 Dec: the first closed.
    const d14 = await p.pledgeeStatement({ pledgeeAccount: pledgee, asOf: "2026-12-14" });
    expect(PledgeeStatementSchema.safeParse(d14).success).toBe(true);
    expect(d14.statementRef).toBe("fake-stmt-IN30000000000928-2026-12-14");
    expect(d14.entries.map((e) => [e.pledgeRequestId, e.isin, e.units])).toEqual(
      expect.arrayContaining([
        [ids[0], COLLATERAL_ISINS[1], "2"],
        [ids[1], COLLATERAL_ISINS[0], "3.25"],
        [ids[1], COLLATERAL_ISINS[1], "1"],
      ]),
    );
    expect(d14.entries).toHaveLength(3);
    const sorted = [...d14.entries].sort((a, b) =>
      a.pledgeRef === b.pledgeRef
        ? a.isin.localeCompare(b.isin)
        : a.pledgeRef.localeCompare(b.pledgeRef),
    );
    expect(d14.entries).toEqual(sorted);
    const d15 = await p.pledgeeStatement({ pledgeeAccount: pledgee, asOf: "2026-12-15" });
    expect(d15.entries.map((e) => e.pledgeRequestId)).toEqual([ids[1], ids[1]]);
    expect(
      (await p.pledgeeStatement({ pledgeeAccount: pledgee, asOf: "2026-12-14" })).statementRef,
    ).toBe(d14.statementRef);
    // The 16th has not begun in India at 00:30 on the 15th.
    await expect(
      p.pledgeeStatement({ pledgeeAccount: pledgee, asOf: "2026-12-16" }),
    ).rejects.toMatchObject({ meta: { reason: "unsupported" } });
  });

  it("refuse a statement of more than 10,000 entries rather than cut it short", async () => {
    const l = new FakeLienRta();
    const lieneeRef = "lender_big";
    const units = Array.from({ length: 200 }, (_, i) => ({
      scheme_code: String(100_000 + i),
      units: "1",
    }));
    for (let i = 0; i < 51; i++) {
      const req = collateralSamples.lien({ lieneeRef, units });
      await l.markLien(req);
      l.advance(req.lienRequestId, "MARKED");
    }
    const asOf = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
    await expect(l.lieneeStatement({ lieneeRef, asOf })).rejects.toMatchObject({
      code: "IPB-PORT-001",
      meta: { reason: "unsupported" },
    });
    const small = await l.lieneeStatement({ lieneeRef: "lender_none", asOf });
    expect(LieneeStatementSchema.safeParse(small).success).toBe(true);
    expect(small.entries).toEqual([]);
  });
});
