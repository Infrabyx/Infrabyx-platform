// PR-FBX-909 (R1-D-433): the PLEDGE_DEP, LIEN_RTA and PRICE_FEED contracts run against the fakes,
// as every adapter's do; then what only the fakes promise.
import { describe, expect, it } from "vitest";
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
});
