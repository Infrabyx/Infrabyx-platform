// The entry of the tenant map (Ecosystem Spec §4.1; PR-OH-50, R1-D-744).
import { describe, expect, it } from "vitest";
import { TenantMapEntry } from "./tenant-map.js";

const entry = {
  tenantid: "tnt_01HZZZZZZZZZZZZZZZZZZZZZZZ",
  org_id: "org_1",
  environment: "PRODUCTION",
  status: "ACTIVE",
};

describe("TenantMapEntry", () => {
  it("reads what the Specification names and lets the rest through", () => {
    expect(TenantMapEntry.parse(entry)).toEqual(entry);
    const more = { ...entry, brand_pack_id: null, from: "2026-12-29" };
    expect(TenantMapEntry.parse(more)).toEqual(more);
  });
  it.each(["tenantid", "org_id", "environment", "status"])("needs %s", (k) => {
    expect(TenantMapEntry.safeParse({ ...entry, [k]: undefined }).success).toBe(false);
  });
  it("refuses a tenant id of another form and an unknown environment", () => {
    expect(TenantMapEntry.safeParse({ ...entry, tenantid: "t1" }).success).toBe(false);
    expect(TenantMapEntry.safeParse({ ...entry, environment: "LIVE" }).success).toBe(false);
  });
});
