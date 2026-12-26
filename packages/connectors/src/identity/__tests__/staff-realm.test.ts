import { describe, expect, it } from "vitest";
import { ipbRealm, type KeycloakRealmSpec } from "../keycloak.js";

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
