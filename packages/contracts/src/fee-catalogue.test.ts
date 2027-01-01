import { describe, expect, it } from "vitest";
import { FeeCatalogueDocument, feeCatalogueRefusal } from "./fee-catalogue.js";
import { UsageRecordedData } from "./events/index.js";
import { METERS } from "./meters.js";

const doc: FeeCatalogueDocument = {
  format: 1,
  issuer: "urn:infrabyx:oh:demo",
  product: "UDF",
  code: "UDF_LENDERS",
  number: 3,
  modules_sha256: "a".repeat(64),
  streams: [
    {
      kind: "LSP_FEES",
      market: "IN",
      tenant_class: "REGULATED",
      channel: "DIRECT",
      active_from: "2027-01-01",
    },
  ],
  items: [
    {
      code: "PLATFORM_USE",
      name: "Use of the platform",
      kind: "LSP_FEES",
      modules: ["udf.deals"],
      meter: null,
      tax: { code: "GST18", sac: "998314", rate_bp: 1800, place_rule: "GENERAL" },
    },
  ],
  plans: [
    {
      code: "LENDER_BASE",
      name: "Base",
      explainer: "What every lender has.",
      limits: { LOANS: null },
      items: [{ code: "PLATFORM_USE", quantity: 1 }],
      always: ["EXPORT", "EXIT_EXPORT"],
    },
  ],
  prices: [
    {
      item: "PLATFORM_USE",
      market: "IN",
      channel: "DIRECT",
      valid_from: "2027-01-01",
      valid_to: null,
      model: "FLAT",
      period: "MONTH",
      unit_paise: 100,
      bands: null,
      minimum_paise: 0,
    },
  ],
};
const own = { product: "UDF", modules: ["udf.deals"], holds: 3 };
const price = (p: object) => ({ ...doc, prices: [{ ...doc.prices[0]!, ...p }] });
const takes = (d: unknown) => FeeCatalogueDocument.safeParse(d).success;

describe("the signed catalogue of fees (PR-UDF-1010, R1-D-837)", () => {
  it("has one price or rising bands with an open end", () => {
    expect(takes(doc)).toBe(true);
    const bands = (...b: [number | null, number][]) =>
      price({
        model: "BANDS",
        unit_paise: null,
        bands: b.map(([up_to, unit_paise]) => ({ up_to, unit_paise })),
      });
    expect(takes(bands([10, 5], [20, 4], [null, 3]))).toBe(true);
    for (const bad of [
      bands([10, 5]),
      bands([20, 5], [10, 4], [null, 3]),
      bands([null, 5], [null, 4]),
    ])
      expect(takes(bad)).toBe(false);
    expect(takes(price({ unit_paise: null }))).toBe(false);
    expect(takes(price({ unit_paise: 1.5 }))).toBe(false);
    expect(takes(price({ valid_to: "2026-12-31" }))).toBe(false);
    expect(takes({ ...doc, items: [...doc.items, ...doc.items] })).toBe(false);
    expect(takes(price({ model: "SHARE" }))).toBe(true);
  });

  it("is taken only where the product knows all of it, and never an older one", () => {
    const no = (change: Partial<FeeCatalogueDocument>, mine: Partial<typeof own> = {}) =>
      feeCatalogueRefusal({ ...doc, ...change }, { ...own, ...mine });
    expect(no({})).toBeNull();
    expect(feeCatalogueRefusal(doc, { product: "UDF", modules: ["udf.deals"] })).toBeNull();
    expect(no({ product: "FBX" })).toBe("product");
    expect(no({ number: 2 })).toBe("older");
    expect(no({ streams: [] })).toBe("stream");
    expect(no({}, { modules: [] })).toBe("module");
    expect(no({ items: [] })).toBe("item");
    expect(no({ plans: [{ ...doc.plans[0]!, always: ["EXPORT"] }] })).toBe("export");
  });
});

describe("Udofin's six counts for a lender (PR-UDF-1010)", () => {
  it("travel in UsageRecorded, the money of a month as rupees", () => {
    for (const [meter, quantity] of [
      ["APPLICATIONS", "12"],
      ["LOANS", "7"],
      ["PAID_OUT", "1234567890.50"],
      ["ACTIVE_LOANS", "41"],
      ["CONNECTOR_CALLS", "900"],
      ["SITE_DAYS", "31"],
    ] as const) {
      expect(METERS[meter].products, meter).toContain("UDF");
      const r = UsageRecordedData.safeParse({
        legal_entity_id: "tnt_demo",
        meter,
        meter_kind: "USAGE",
        period: "2027-01",
        quantity,
        statement_version: 1,
        statement_sha256: "a".repeat(64),
      });
      expect(r.error, meter).toBeUndefined();
    }
  });
});
