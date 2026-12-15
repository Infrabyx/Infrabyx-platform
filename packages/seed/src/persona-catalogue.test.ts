// Persona roles under the product's role catalogue (Finbyx PR-FBX-945; R1-D-463 §3.5, R1-D-468): a
// persona's product role must be declared, and its floor must be the persona's platform role.
import { describe, expect, it } from "vitest";
import { defineProductRoles } from "@infrabyx/contracts/roles";
import { personaRoleProblems, personasFor } from "./personas/index.js";
import { seedPersonas } from "./platform.js";

const FBX = defineProductRoles("FBX", {
  FBX_CREDIT: { label: "Credit", workspaces: ["credit"], floor: "ORG_MAKER" },
  FBX_CREDIT_HEAD: {
    label: "Credit head",
    workspaces: ["credit"],
    floor: "ORG_CHECKER",
    mfa: true,
  },
});
const LDC = defineProductRoles("LDC", {
  LDC_COMPLIANCE_HEAD: {
    label: "Compliance head",
    workspaces: [],
    floor: "ORG_CHECKER",
    mfa: true,
  },
});

describe("persona roles under the role catalogue (PR-FBX-945)", () => {
  it("accepts declared roles on personas holding their floor", () => {
    const roles = {
      "test.credit_officer": ["FBX_CREDIT"],
      "test.credit_approver": ["FBX_CREDIT_HEAD"],
    };
    expect(personaRoleProblems("FBX", roles, FBX)).toEqual([]);
    const ps = personasFor("FBX", undefined, roles, FBX);
    expect(ps.find((p) => p.key === "test.credit_approver")?.productRoles).toEqual([
      "FBX_CREDIT_HEAD",
    ]);
    expect(
      seedPersonas({ product: "FBX", personaRoles: roles, productRoleCatalogue: FBX }).length,
    ).toBe(ps.length);
  });

  it("refuses an undeclared role, a role whose floor the persona lacks, and another product's catalogue", () => {
    expect(personaRoleProblems("FBX", { "test.credit_officer": ["FBX_RISK"] }, FBX)).toEqual([
      "test.credit_officer: FBX_RISK is not in the FBX role catalogue",
    ]);
    expect(personaRoleProblems("FBX", { "test.credit_officer": ["FBX_CREDIT_HEAD"] }, FBX)).toEqual(
      ["test.credit_officer: FBX_CREDIT_HEAD needs the floor ORG_CHECKER, not ORG_MAKER"],
    );
    expect(personaRoleProblems("FBX", {}, LDC)).toEqual(["the role catalogue is LDC's, not FBX's"]);
    expect(() => personasFor("FBX", undefined, { "test.ops": ["FBX_CREDIT"] }, FBX)).toThrow(
      /persona roles refused/,
    );
  });

  it("checks names only without a catalogue, as before", () => {
    expect(personaRoleProblems("FBX", { "test.credit_officer": ["FBX_RISK"] })).toEqual([]);
  });
});
