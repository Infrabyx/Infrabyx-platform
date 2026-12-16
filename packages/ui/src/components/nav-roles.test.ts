// Workspaces by product role (Finbyx PR-FBX-945; R1-D-463 §3.4, R1-D-468): a group that is a
// catalogue workspace shows only for a role that opens it, held with its floor; everything else
// stays as before, and a group left empty is dropped.
import { describe, expect, it } from "vitest";
import { defineProductRoles } from "@infrabyx/contracts/roles";
import { navForRoles } from "./nav-checks.js";
import type { NavTree } from "./nav-core.js";

const FBX = defineProductRoles("FBX", {
  FBX_COLLATERAL: {
    label: "Collateral team",
    workspaces: ["collateral-legal"],
    floor: "ORG_MAKER",
  },
  FBX_CREDIT: { label: "Credit", workspaces: ["credit"], floor: "ORG_MAKER" },
  FBX_CREDIT_HEAD: {
    label: "Credit head",
    workspaces: ["credit"],
    floor: "ORG_CHECKER",
    mfa: true,
  },
});

const tree: NavTree = [
  { id: "home", label: "Home", href: "/" },
  {
    id: "credit",
    label: "Credit",
    modules: [
      { id: "appraisal", label: "Appraisal", href: "/credit/appraisal" },
      { id: "policy", label: "Policy", href: "/credit/policy" },
    ],
  },
  {
    id: "collateral-legal",
    label: "Collateral and legal",
    modules: [{ id: "property", label: "Property", href: "/collateral/property" }],
  },
  {
    id: "reports",
    label: "Reports",
    modules: [{ id: "mis", label: "MIS", href: "/reports/mis" }],
  },
];
const ids = (t: NavTree) => t.map((e) => e.id);

describe("navForRoles (PR-FBX-945)", () => {
  it("shows a credit person the credit workspace, not the collateral one", () => {
    expect(ids(navForRoles(tree, ["ORG_MAKER", "FBX_CREDIT"], FBX))).toEqual([
      "home",
      "credit",
      "reports",
    ]);
    expect(ids(navForRoles(tree, ["ORG_MAKER", "FBX_COLLATERAL"], FBX))).toEqual([
      "home",
      "collateral-legal",
      "reports",
    ]);
  });

  it("opens nothing for a product role held without its floor, or for the floor alone", () => {
    expect(ids(navForRoles(tree, ["ORG_MAKER", "FBX_CREDIT_HEAD"], FBX))).toEqual([
      "home",
      "reports",
    ]);
    expect(ids(navForRoles(tree, ["ORG_CHECKER"], FBX))).toEqual(["home", "reports"]);
    expect(ids(navForRoles(tree, ["ORG_CHECKER", "FBX_CREDIT_HEAD"], FBX))).toEqual([
      "home",
      "credit",
      "reports",
    ]);
  });

  it("applies the product's own filter, and drops a workspace left empty", () => {
    const keep = (n: { id: string }) => n.id !== "appraisal" && n.id !== "policy";
    expect(ids(navForRoles(tree, ["ORG_MAKER", "FBX_CREDIT"], FBX, keep))).toEqual([
      "home",
      "reports",
    ]);
    const noMis = (n: { id: string }) => n.id !== "mis";
    expect(ids(navForRoles(tree, ["ORG_MAKER", "FBX_CREDIT"], FBX, noMis))).toEqual([
      "home",
      "credit",
    ]);
  });
});
