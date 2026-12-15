// The realm specs take the product role catalogue (Finbyx PR-FBX-945; R1-D-463 §3.3, R1-D-468): each
// declared role is created with its label, and every `mfa` role joins the realm's MFA floor
// (@IPB-02-02), beside the product's own floor and its SMS exclusions.
import { describe, expect, it } from "vitest";
import { defineProductRoles, mfaFloor, mfaRequiredBy, smsExcludedBy } from "@infrabyx/contracts";
import {
  ipbRealm,
  KEYCLOAK_MFA_MARKER_ROLE,
  realmMfaFloor,
  type KeycloakRealmSpec,
} from "../keycloak.js";
import { zitadelProjectRoles } from "../zitadel.js";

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
  FBX_RISK: { label: "Risk", workspaces: [], floor: "ORG_MEMBER", mfa: true },
});
const spec = (over: Partial<KeycloakRealmSpec> = {}): KeycloakRealmSpec => ({
  realm: "fbx",
  profile: "tenant",
  apiClient: { clientId: "ipb-api", redirectUris: ["https://app.example.test/cb"] },
  adminClientId: "ipb-admin",
  audience: "ipb-api",
  passkeys: false,
  productRoleCatalogue: FBX,
  ...over,
});
type RoleRep = {
  name: string;
  description?: string;
  composite?: boolean;
  composites?: { realm: string[] };
};
const realmRoles = (rep: Record<string, unknown>) => (rep.roles as { realm: RoleRep[] }).realm;
const role = (rep: Record<string, unknown>, name: string) =>
  realmRoles(rep).find((r) => r.name === name);
const marked = (rep: Record<string, unknown>, name: string) =>
  role(rep, name)?.composites?.realm.includes(KEYCLOAK_MFA_MARKER_ROLE) === true;

describe("@IPB-02-02 the Keycloak realm takes the catalogue (PR-FBX-945)", () => {
  it("creates every declared role with its label, and marks every mfa role for MFA", () => {
    const rep = ipbRealm(spec());
    for (const name of FBX.names)
      expect(role(rep, name)?.description).toBe(FBX.roles[name as keyof typeof FBX.roles].label);
    expect(marked(rep, "FBX_CREDIT_HEAD")).toBe(true);
    expect(marked(rep, "FBX_RISK")).toBe(true);
    expect(marked(rep, "FBX_CREDIT")).toBe(false);
    expect(marked(rep, "FBX_COLLATERAL")).toBe(false);
    // The platform floor stays.
    expect(marked(rep, "ORG_CHECKER")).toBe(true);
    expect(role(rep, "ORG_CHECKER")?.description).toBeUndefined();
  });

  it("adds the catalogue to the product's own floor and keeps its SMS exclusions", () => {
    const own = mfaFloor({ roles: ["FBX_OPS_LEAD"], smsExcludedRoles: ["FBX_OPS_LEAD"] });
    const rep = ipbRealm(spec({ productRoles: ["FBX_OPS_LEAD"], mfaFloor: own }));
    expect(marked(rep, "FBX_OPS_LEAD")).toBe(true);
    expect(marked(rep, "FBX_CREDIT_HEAD")).toBe(true);
    const floor = realmMfaFloor(own, FBX);
    expect(mfaRequiredBy(floor, ["FBX_CREDIT_HEAD"])).toBe(true);
    expect(mfaRequiredBy(floor, ["FBX_OPS_LEAD"])).toBe(true);
    expect(smsExcludedBy(floor, ["FBX_OPS_LEAD"])).toBe(true);
    expect(smsExcludedBy(floor, ["FBX_CREDIT_HEAD"])).toBe(false);
  });

  it("is the product's floor alone without a catalogue, as before", () => {
    const own = mfaFloor({ roles: ["FBX_OPS_LEAD"] });
    expect(realmMfaFloor(own, undefined)).toBe(own);
    expect(mfaRequiredBy(realmMfaFloor(undefined, undefined), ["FBX_CREDIT_HEAD"])).toBe(false);
    const { productRoleCatalogue: _, ...plain } = spec({ productRoles: ["FBX_CREDIT"] });
    const rep = ipbRealm(plain);
    expect(role(rep, "FBX_CREDIT")).toEqual({ name: "FBX_CREDIT" });
    expect(role(rep, "FBX_CREDIT_HEAD")).toBeUndefined();
  });
});

describe("Zitadel project roles take the catalogue (PR-FBX-945)", () => {
  it("lists the given roles, then each catalogue role with its label, once", () => {
    expect(zitadelProjectRoles(["ORG_MAKER", "FBX_CREDIT"], FBX)).toEqual([
      { key: "ORG_MAKER", displayName: "ORG_MAKER" },
      { key: "FBX_CREDIT", displayName: "Credit" },
      { key: "FBX_COLLATERAL", displayName: "Collateral team" },
      { key: "FBX_CREDIT_HEAD", displayName: "Credit head" },
      { key: "FBX_RISK", displayName: "Risk" },
    ]);
    expect(zitadelProjectRoles(["ORG_MAKER"])).toEqual([
      { key: "ORG_MAKER", displayName: "ORG_MAKER" },
    ]);
  });
});
