import { IdentityUsernameSchema, ProvisionNamedUserSchema } from "@infrabyx/contracts";
import { describe, expect, it } from "vitest";
import { ipbRealm, KeycloakIdentity, type KeycloakRealmSpec } from "../keycloak.js";

const spec = (over: Partial<KeycloakRealmSpec> = {}): KeycloakRealmSpec => ({
  realm: "staff",
  profile: "staff",
  apiClient: { clientId: "api", redirectUris: ["https://app.example.test/callback"] },
  adminClientId: "admin",
  audience: "https://api.example.test",
  passkeys: false,
  ...over,
});
const MODEL = "2f6a1c0e-5d3b-4a8e-9c71-0b5e8d4f7a21";

describe("a realm's own pages and hardware passkeys (PR-EQ-031, R1-D-567)", () => {
  it("changes nothing when neither is asked for", () => {
    const rep = ipbRealm(spec());
    for (const k of ["loginTheme", "accountTheme", "displayName", "supportedLocales", "attributes"])
      expect(rep).not.toHaveProperty(k);
    expect(rep).not.toHaveProperty("webAuthnPolicyPasswordlessAcceptableAaguids");
  });
  it("keeps the events of passkeys added and removed in a staff realm (#347 (1))", () => {
    const TYPES = ["UPDATE_CREDENTIAL", "REMOVE_CREDENTIAL"];
    const week = { eventsEnabled: true, eventsExpiration: 604_800, enabledEventTypes: TYPES };
    expect(ipbRealm(spec())).toMatchObject(week);
    expect(ipbRealm(spec({ signInEventDays: 0 }))).toMatchObject(week);
    expect(ipbRealm(spec({ signInEventDays: 30 }))).toMatchObject({
      eventsExpiration: 2_592_000,
      enabledEventTypes: ["LOGIN", "LOGIN_ERROR", "LOGOUT", ...TYPES],
    });
    expect(ipbRealm(spec({ passkeyEvents: false }))).not.toHaveProperty("eventsEnabled");
    expect(ipbRealm(spec({ profile: "tenant" }))).not.toHaveProperty("eventsEnabled");
    expect(ipbRealm(spec({ profile: "tenant", passkeyEvents: true }))).toMatchObject(week);
  });
  it("sets the name, the theme and the approved languages", () => {
    const rep = ipbRealm(
      spec({ pages: { displayName: " Example ", languages: ["hi", "en"], defaultLanguage: "en" } }),
    );
    expect(rep).toMatchObject({
      displayName: "Example",
      displayNameHtml: "",
      loginTheme: "infrabyx",
      accountTheme: "infrabyx",
      supportedLocales: ["hi", "en"],
      defaultLocale: "en",
    });
  });
  it.each([
    [{ displayName: "<b>x</b>", languages: ["en"] }],
    [{ displayName: "", languages: ["en"] }],
    [{ displayName: "x", languages: [] }],
    [{ displayName: "x", languages: ["en", "en"] }],
    [{ displayName: "x", languages: ["../en"] }],
    [{ displayName: "x", languages: ["en"], defaultLanguage: "hi" }],
  ])("refuses %j", (pages) => expect(() => ipbRealm(spec({ pages }))).toThrow(RangeError));
  it("asks for attestation from the listed models, in a staff realm only", () => {
    expect(ipbRealm(spec({ hardwarePasskeys: { aaguids: [MODEL] } }))).toMatchObject({
      webAuthnPolicyPasswordlessAttestationConveyancePreference: "direct",
      webAuthnPolicyPasswordlessAcceptableAaguids: [MODEL],
      otpPolicyPeriod: 30,
      otpPolicyLookAheadWindow: 1,
      otpPolicyCodeReusable: false,
      webAuthnPolicyPasswordlessUserVerificationRequirement: "required",
    });
    for (const aaguids of [[], ["x"], ["00000000-0000-0000-0000-000000000000"]])
      expect(() => ipbRealm(spec({ hardwarePasskeys: { aaguids } }))).toThrow(RangeError);
    expect(() =>
      ipbRealm(spec({ profile: "tenant", hardwarePasskeys: { aaguids: [MODEL] } })),
    ).toThrow(TypeError);
  });
});

describe("people with a name and no address, and a passkey that can be proved (PR-OH-58)", () => {
  it("changes nothing when neither is asked for", () => {
    const rep = ipbRealm(spec({ passkeys: true }));
    expect(rep).toMatchObject({ resetPasswordAllowed: true, loginWithEmailAllowed: true });
  });
  it("asks the browser for a passkey it can find again, in the word the browser knows", () => {
    expect(ipbRealm(spec())).toMatchObject({ webAuthnPolicyPasswordlessResidentKey: "required" });
  });
  it("turns off what needs an address", () => {
    expect(ipbRealm(spec({ accountsWithoutEmail: true }))).toMatchObject({
      resetPasswordAllowed: false,
      loginWithEmailAllowed: false,
    });
  });
  it("refuses a realm that asks for two things at once, before any call", async () => {
    const apply = (over: Partial<KeycloakRealmSpec>) =>
      KeycloakIdentity.applyRealm({
        baseUrl: "https://idp.example.test",
        masterAdmin: { username: "a", password: "b" },
        spec: spec(over),
        fetchImpl: () => Promise.reject(new Error("a call was made")),
      });
    await expect(apply({ passkeyProof: {} })).rejects.toThrow("passkeyProof needs passkeys");
    await expect(
      apply({ passkeys: true, passkeyProof: {}, hardwarePasskeys: { aaguids: [MODEL] } }),
    ).rejects.toThrow("each have a flow of their own");
    await expect(apply({ accountsWithoutEmail: true, emailAsUsername: true })).rejects.toThrow(
      "accountsWithoutEmail",
    );
  });
  it.each(["ab", "Asha", "asha@example.test", "asha rao", "-asha", "asha.", "a".repeat(65), "आशा"])(
    "refuses the user name %j",
    (username) => expect(IdentityUsernameSchema.safeParse(username).success).toBe(false),
  );
  it("takes an account with a name, and refuses what would fail at the first sign-in", () => {
    const ok = {
      username: "ab1234",
      firstPassword: "a first password",
      displayName: "Asha Rao",
      tenantId: "t",
      roles: ["PLT_SUPPORT"],
      mfaRequired: false,
    };
    expect(ProvisionNamedUserSchema.safeParse(ok).success).toBe(true);
    for (const bad of [
      { firstPassword: "short" },
      { userId: "usr_1" },
      { roles: ["made up"] },
      { email: "asha@example.test" },
      { displayName: " " },
    ])
      expect(ProvisionNamedUserSchema.safeParse({ ...ok, ...bad }).success).toBe(false);
  });
});
