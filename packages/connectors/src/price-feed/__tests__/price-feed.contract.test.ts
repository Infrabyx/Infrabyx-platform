// PRICE_FEED contract legs (Finbyx PR-FBX-909, R1-D-433, ADR-0019). Hermetic: `nse-bhavcopy`,
// `amfi-nav` and `bond-valuer` against one price-file stub serving each source's shape (stub-shaped
// [VERIFY] until checked against the live sources), and the fake. Then what only the adapters
// promise: off until their flag, the newest file found by walking back, columns read by name, the
// hash of the bytes read.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FakePriceFeed,
  defineContractSuite,
  priceFeedContractCases,
  priceFeedFakeFixtures,
  startPriceFileStub,
  type PriceFeedFixtures,
  type PriceFileStub,
} from "@infrabyx/testing";
import { sha256Hex } from "@infrabyx/crypto";
import {
  createAmfiNav,
  createBondValuer,
  createNseBhavcopy,
  parseAmfiNav,
  parseBhavcopy,
  type PriceFile,
} from "../files.js";

let stub: PriceFileStub;
let enabled = true;

beforeAll(async () => {
  stub = await startPriceFileStub();
});
afterAll(async () => stub?.close());

const opts = () => ({
  enabled: () => enabled,
  host: () => "prices.example.in",
  token: () => stub.token,
  baseUrl: stub.url,
  allowLoopbackHttp: true,
});
const seed: PriceFeedFixtures<PriceFile>["seedFile"] = (_p, f) => stub.seed(f);

describe("@IPB-01-15 PRICE_FEED hermetic leg (nse-bhavcopy, stub)", () => {
  defineContractSuite(
    "PRICE_FEED",
    () => createNseBhavcopy(opts()),
    priceFeedContractCases({ kinds: ["EQUITY_BHAVCOPY"], seedFile: seed }),
    { leg: "hermetic" },
  );
});
describe("@IPB-01-15 PRICE_FEED hermetic leg (amfi-nav, stub)", () => {
  defineContractSuite(
    "PRICE_FEED",
    () => createAmfiNav(opts()),
    priceFeedContractCases({ kinds: ["MF_NAV"], seedFile: seed }),
    { leg: "hermetic" },
  );
});
describe("@IPB-01-15 PRICE_FEED hermetic leg (bond-valuer, stub)", () => {
  defineContractSuite(
    "PRICE_FEED",
    () => createBondValuer(opts()),
    priceFeedContractCases({ kinds: ["BOND_VALUATION"], seedFile: seed }),
    { leg: "hermetic" },
  );
});
describe("@IPB-01-15 PRICE_FEED hermetic leg (fake, the alternative)", () => {
  defineContractSuite(
    "PRICE_FEED",
    () => new FakePriceFeed(),
    priceFeedContractCases(priceFeedFakeFixtures),
    { leg: "hermetic" },
  );
});

describe("R1-D-433 the price-file adapters", () => {
  it("are off until their flag: nothing is fetched, and health is down", async () => {
    const sent = stub.requests.length;
    enabled = false;
    try {
      await expect(
        createNseBhavcopy(opts()).snapshot("EQUITY_BHAVCOPY", "2026-12-11"),
      ).rejects.toMatchObject({
        meta: { reason: "adapter_disabled" },
      });
      expect((await createAmfiNav(opts()).health()).status).toBe("down");
    } finally {
      enabled = true;
    }
    expect(stub.requests.length).toBe(sent);
    expect((await createAmfiNav(opts()).health()).status).toBe("up");
  });

  it("hashes the bytes read and prefers the EQ series", async () => {
    stub.seed({
      kind: "EQUITY_BHAVCOPY",
      fileAsOf: "2026-12-04",
      prices: [{ isin: "INE002A01018", price: "99.5" }],
    });
    const s = await createNseBhavcopy(opts()).snapshot("EQUITY_BHAVCOPY", "2026-12-04");
    const res = await fetch(`${stub.url}/content/cm/BhavCopy_NSE_CM_0_0_0_20261204_F_0000.csv`);
    expect(s.sourceFileSha256).toBe(sha256Hex(new Uint8Array(await res.arrayBuffer())));
    expect(s.prices).toEqual([{ isin: "INE002A01018", price: "99.5" }]);
  });

  it("reads columns by their names and skips what is not a price", () => {
    const csv =
      "ClsPric,SctySrs,ISIN,TradDt\n10.5,EQ,INE002A01018,2026-12-11\n1,EQ,INE002A01019,2026-12-11\n";
    expect(parseBhavcopy(csv, "2026-12-11")).toEqual({
      fileAsOf: "2026-12-11",
      prices: [{ isin: "INE002A01018", price: "10.5" }],
    });
    expect(() => parseBhavcopy("A,B\n1,2", "2026-12-11")).toThrow();
    const nav =
      "Scheme Code;Net Asset Value;Date\n120503;45.12;11-Dec-2026\n118550;N.A.;11-Dec-2026\n118551;9;10-Dec-2026";
    expect(parseAmfiNav(nav, "2026-12-11").prices).toEqual([
      { scheme_code: "120503", price: "45.12" },
    ]);
    expect(() => parseAmfiNav("no header", "2026-12-11")).toThrow();
  });
});
