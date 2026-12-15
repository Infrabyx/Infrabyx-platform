// The product role catalogue (Finbyx PR-FBX-945; R1-D-463, R1-D-468): IPB-02-02 for the MFA rule,
// the floor rule of the plan's §3.2, and the catalogue checks.
import { describe, expect, it } from "vitest";
import { IpbError } from "./errors.js";
import {
  MAX_CATALOGUE_ROLES,
  PLATFORM_MFA_FLOOR,
  assertProductRoleFloors,
  catalogueWorkspaces,
  defineProductRoles,
  isCatalogueRole,
  mfaFloor,
  mfaRequiredBy,
  missingProductRoleFloors,
  productRoleMfaFloor,
  productRolesNeedingMfa,
  smsExcludedBy,
  workspacesForRoles,
} from "./roles.js";

const FBX = defineProductRoles("FBX", {
  FBX_COLLATERAL: {
    label: "Collateral team",
    workspaces: ["collateral-legal"],
    floor: "ORG_MAKER",
  },
  FBX_CREDIT: { label: "Credit", workspaces: ["credit"], floor: "ORG_MAKER" },
  FBX_CREDIT_POLICY: { label: "Credit policy", workspaces: ["credit"], floor: "ORG_MAKER" },
  FBX_CREDIT_HEAD: {
    label: "Credit head",
    workspaces: ["credit"],
    floor: "ORG_CHECKER",
    mfa: true,
  },
  FBX_VIEWER: { label: "Viewer", workspaces: [], floor: "ORG_MEMBER" },
});

const define = (prefix: string, roles: Record<string, unknown>) => () =>
  defineProductRoles(prefix, roles as never);

describe("defineProductRoles (PR-FBX-945)", () => {
  it("keeps the declaration frozen, in order, with help keys and the MFA flag", () => {
    expect(FBX.prefix).toBe("FBX");
    expect(FBX.names).toEqual([
      "FBX_COLLATERAL",
      "FBX_CREDIT",
      "FBX_CREDIT_POLICY",
      "FBX_CREDIT_HEAD",
      "FBX_VIEWER",
    ]);
    expect(FBX.roles.FBX_CREDIT_HEAD).toEqual({
      label: "Credit head",
      workspaces: ["credit"],
      floor: "ORG_CHECKER",
      mfa: true,
      helpKey: "hlp.fbx.role.fbx_credit_head",
    });
    expect(FBX.roles.FBX_CREDIT.mfa).toBe(false);
    expect(Object.isFrozen(FBX)).toBe(true);
    expect(Object.isFrozen(FBX.roles)).toBe(true);
    expect(Object.isFrozen(FBX.roles.FBX_CREDIT)).toBe(true);
    expect(Object.isFrozen(FBX.roles.FBX_CREDIT.workspaces)).toBe(true);
    expect(isCatalogueRole(FBX, "FBX_CREDIT")).toBe(true);
    expect(isCatalogueRole(FBX, "FBX_UNKNOWN")).toBe(false);
    expect(isCatalogueRole(FBX, "toString")).toBe(false);
    expect(catalogueWorkspaces(FBX)).toEqual(new Set(["collateral-legal", "credit"]));
  });

  it("refuses a prefix that is not the product's, or is the platform's", () => {
    const ok = { label: "Credit", workspaces: [], floor: "ORG_MAKER" };
    expect(define("F", { F_CREDIT: ok })).toThrow(/2 to 4 capitals/);
    expect(define("FBXXX", { FBXXX_CREDIT: ok })).toThrow(/2 to 4 capitals/);
    expect(define("fbx", { fbx_CREDIT: ok })).toThrow(/2 to 4 capitals/);
    for (const p of ["PLT", "ORG", "OPS", "AGT", "SVC"])
      expect(define(p, { [`${p}_CREDIT`]: ok })).toThrow(/platform's/);
  });

  it("refuses a bad name, a wrong prefix, an empty or oversized catalogue", () => {
    const ok = { label: "Credit", workspaces: [], floor: "ORG_MAKER" };
    expect(define("FBX", { LDC_CREDIT: ok })).toThrow(/not a FBX_ role name/);
    expect(define("FBX", { FBX_credit: ok })).toThrow(/not a FBX_ role name/);
    expect(define("FBX", { FBX_: ok })).toThrow(/not a FBX_ role name/);
    expect(define("FBX", { [`FBX_${"A".repeat(130)}`]: ok })).toThrow(/not a FBX_ role name/);
    expect(define("FBX", {})).toThrow(/at least one role/);
    const many = Object.fromEntries(
      Array.from({ length: MAX_CATALOGUE_ROLES + 1 }, (_, i) => [`FBX_R${i}`, ok]),
    );
    expect(define("FBX", many)).toThrow(/at most 64 roles/);
  });

  it("refuses a bad label, workspace or floor", () => {
    const role = (o: Record<string, unknown>) => ({
      FBX_CREDIT: { label: "Credit", workspaces: [], floor: "ORG_MAKER", ...o },
    });
    expect(define("FBX", role({ label: "C" }))).toThrow(/2 to 60/);
    expect(define("FBX", role({ label: "x".repeat(61) }))).toThrow(/2 to 60/);
    expect(define("FBX", role({ workspaces: ["9credit"] }))).toThrow(/navigation group id/);
    expect(define("FBX", role({ workspaces: ["credit", "credit"] }))).toThrow(/twice/);
    expect(define("FBX", role({ workspaces: "credit" }))).toThrow(/workspaces/);
    expect(define("FBX", role({ floor: "ORG_OWNER" }))).toThrow(/floor "ORG_OWNER"/);
    expect(define("FBX", role({ floor: "ORG_ADMIN" }))).toThrow(/floor "ORG_ADMIN"/);
    expect(define("FBX", role({ floor: "PLT_SUPER_ADMIN" }))).toThrow(/floor/);
    expect(define("FBX", role({ mfa: "yes" }))).toThrow(/mfa is a boolean/);
  });
});

describe("@IPB-02-02 a product role on ORG_CHECKER needs MFA", () => {
  it("refuses an ORG_CHECKER floor without mfa: true", () => {
    const head = { label: "Credit head", workspaces: [], floor: "ORG_CHECKER" };
    expect(define("FBX", { FBX_CREDIT_HEAD: head })).toThrow(/needs mfa: true \(IPB-02-02\)/);
    expect(define("FBX", { FBX_CREDIT_HEAD: { ...head, mfa: false } })).toThrow(/mfa: true/);
  });

  it("puts every mfa role on the floor, keeping the platform floor and SMS exclusions", () => {
    expect(productRolesNeedingMfa(FBX)).toEqual(["FBX_CREDIT_HEAD"]);
    const floor = productRoleMfaFloor(FBX);
    expect(floor.roles).toEqual(expect.arrayContaining([...PLATFORM_MFA_FLOOR.roles]));
    expect(mfaRequiredBy(floor, ["FBX_CREDIT_HEAD"])).toBe(true);
    expect(mfaRequiredBy(floor, ["FBX_CREDIT"])).toBe(false);
    const base = mfaFloor({
      roles: ["FBX_RISK"],
      smsExcludedRoles: ["FBX_RISK"],
      smsExcludeOps: true,
    });
    const both = productRoleMfaFloor(FBX, base);
    expect(both.roles).toEqual(expect.arrayContaining(["FBX_RISK", "FBX_CREDIT_HEAD"]));
    expect(smsExcludedBy(both, ["FBX_RISK"])).toBe(true);
    expect(smsExcludedBy(both, ["OPS_DESK"])).toBe(true);
  });
});

describe("the floor rule: a product role never stands in for its ORG_* role (R1-D-463 §3.2)", () => {
  it("refuses a product role held without its floor, with IPB-UX-011", () => {
    expect(missingProductRoleFloors(["FBX_CREDIT_HEAD"], FBX)).toEqual([
      { role: "FBX_CREDIT_HEAD", floor: "ORG_CHECKER" },
    ]);
    const err = (() => {
      try {
        assertProductRoleFloors(["ORG_MAKER", "FBX_CREDIT_HEAD"], [FBX]);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(IpbError);
    expect((err as IpbError).code).toBe("IPB-UX-011");
    expect((err as IpbError).message).toMatch(/FBX_CREDIT_HEAD needs ORG_CHECKER/);
  });

  it("accepts the role with its floor, and leaves undeclared roles to the product", () => {
    expect(() => assertProductRoleFloors(["ORG_CHECKER", "FBX_CREDIT_HEAD"], FBX)).not.toThrow();
    expect(() => assertProductRoleFloors(["ORG_MAKER", "FBX_OTHER"], FBX)).not.toThrow();
    expect(() => assertProductRoleFloors(["ORG_MAKER"], FBX)).not.toThrow();
  });

  it("is met only by the named role: no ORG_* role implies another", () => {
    for (const r of ["ORG_OWNER", "ORG_ADMIN", "ORG_CHECKER"])
      expect(missingProductRoleFloors([r, "FBX_CREDIT"], FBX)).toEqual([
        { role: "FBX_CREDIT", floor: "ORG_MAKER" },
      ]);
    expect(missingProductRoleFloors(["ORG_MAKER", "FBX_VIEWER"], FBX)).toEqual([
      { role: "FBX_VIEWER", floor: "ORG_MEMBER" },
    ]);
  });
});

describe("workspacesForRoles", () => {
  it("opens the workspaces of each role held with its floor, and nothing without it", () => {
    expect(workspacesForRoles(["ORG_MAKER", "FBX_CREDIT"], FBX)).toEqual(new Set(["credit"]));
    expect(workspacesForRoles(["ORG_MAKER", "FBX_COLLATERAL", "FBX_CREDIT"], FBX)).toEqual(
      new Set(["collateral-legal", "credit"]),
    );
    expect(workspacesForRoles(["FBX_CREDIT"], FBX)).toEqual(new Set());
    expect(workspacesForRoles(["ORG_MAKER", "ORG_CHECKER"], FBX)).toEqual(new Set());
  });
});
