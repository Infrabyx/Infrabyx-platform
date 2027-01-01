// PR-FBX-2013, PR-FBX-2014 (R1-D-833): invented references only.
import { describe, expect, it } from "vitest";
import { LICENCE_PARTS, TRIAL_SKUS, unknownLicenceParts } from "../licence-parts.js";
import { LicenceSku } from "../module-lifecycle.js";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";
import {
  AppliedEntitlements,
  domainIdempotencyKey,
  EntitlementChangedData,
  USAGE_DISPUTE_EVENTS,
  UsageDisputeAnsweredData,
  UsageDisputeRequest,
  UsageDisputeTaken,
} from "./index.js";

const AT = "2027-01-04T10:00:00+05:30";
const licence = {
  entitlement_id: "ent_01JF7R",
  version: 2,
  sku: "FBX_BASIC",
  modules: ["fbx.basic", "fbx.risk"],
  limits: { NAMED_USERS: 25 },
};
const applied = {
  tenantid: "tnt_01JF7Q",
  as_of: AT,
  entitlements: [licence],
  modules: [
    { module_id: "fbx.basic", state: "ENABLED" },
    { module_id: "fbx.risk", state: "LICENSED" },
  ],
};
const which = { meter: "ACTIVE_LOANS", period: "2026-12", statement_version: 1 };
const asked = { tenantid: "tnt_01JF7Q", ...which, reason: "the count is higher than our own" };
const answered = { dispute_id: "udp_01JF7Q", ...which, decision: "UPHELD", decided_at: AT };

describe("the parts of a product (PR-FBX-2013)", () => {
  it("are names a licence may carry, each once", () => {
    for (const parts of Object.values(LICENCE_PARTS))
      expect(EntitlementChangedData.shape.modules.parse([...parts])).toEqual(parts);
    for (const sku of Object.values(TRIAL_SKUS)) expect(LicenceSku.parse(sku)).toBe(sku);
    expect(LICENCE_PARTS.FBX).toHaveLength(18);
  });
  it("tells the names a product does not know", () => {
    expect(unknownLicenceParts("FBX", ["fbx.basic", "fbx.other", "toString"])).toEqual([
      "fbx.other",
      "toString",
    ]);
  });
});

describe("the licences as applied (PR-FBX-2013)", () => {
  const ok = (change: object) => AppliedEntitlements.safeParse({ ...applied, ...change }).success;
  it("takes a client with licences and one without", () => {
    expect(ok({})).toBe(true);
    expect(ok({ entitlements: [], modules: [] })).toBe(true);
    expect(ok({ entitlements: [{ ...licence, modules: [], limits: {}, state: "OVER" }] })).toBe(
      true,
    );
  });
  it.each([
    ["a licence twice", { entitlements: [licence, licence] }],
    ["a part twice", { modules: [applied.modules[0], applied.modules[0]] }],
    ["an unknown state", { modules: [{ module_id: "fbx.basic", state: "ON" }] }],
    ["a field of its own", { borrowers: 3 }],
    ["a field of its own in a licence", { entitlements: [{ ...licence, price: 1 }] }],
    ["no time", { as_of: undefined }],
  ])("refuses %s", (_, change) => expect(ok(change)).toBe(false));
});

describe("a dispute about a count (PR-FBX-2014)", () => {
  it("asks with the count and a reason, and gets an id with a day", () => {
    expect(UsageDisputeRequest.safeParse(asked).success).toBe(true);
    expect(UsageDisputeRequest.safeParse({ ...asked, reason: "COUNT_TOO_HIGH" }).success).toBe(
      true,
    );
    expect(UsageDisputeTaken.safeParse({ dispute_id: "udp_01JF7Q", decide_by: AT }).success).toBe(
      true,
    );
  });
  it.each([
    ["a day", { period: "2026-12-25" }],
    ["no version", { statement_version: 0 }],
    ["no reason", { reason: "  " }],
    ["a telephone number", { reason: "call 9876543210 about it" }],
    ["an address of mail", { reason: "write to someone@mail.example" }],
    ["a link", { reason: "see https://files.example/a" }],
    ["the id of a loan", { loan_id: "ln_1" }],
  ])("refuses %s", (_, change) =>
    expect(UsageDisputeRequest.safeParse({ ...asked, ...change }).success).toBe(false),
  );
  it("is answered once, and a refusal says why", () => {
    const { type, schema, regulated } = USAGE_DISPUTE_EVENTS.UsageDisputeAnswered;
    expect(type).toMatch(ECOSYSTEM_TYPE_REGEX);
    expect(regulated).toBe(false);
    expect(schema.safeParse(answered).success).toBe(true);
    const no = { ...answered, decision: "REJECTED" };
    expect(UsageDisputeAnsweredData.safeParse(no).success).toBe(false);
    expect(
      UsageDisputeAnsweredData.safeParse({ ...no, answer: "the count matches the register" })
        .success,
    ).toBe(true);
    expect(domainIdempotencyKey(USAGE_DISPUTE_EVENTS.UsageDisputeAnswered, answered)).toBe(
      "dispute_id=udp_01JF7Q",
    );
  });
});
