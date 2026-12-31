// An error of an identity adapter never names the person who was looked up (LDC-97; R1-D-799).
import { describe, expect, it } from "vitest";
import { KeycloakIdentity } from "../index.js";
import { callName, keycloakHint, zitadelErrorId } from "../error-text.js";

const ADDRESS = "asha.reader@example.test";
const answer = (status: number, content: unknown) => {
  const text = JSON.stringify(content);
  return {
    status,
    body: new TextEncoder().encode(text),
    text: () => text,
    json: <T>() => JSON.parse(text) as T,
  };
};
/** An identity provider that signs the service in and then answers everything with `status`. */
const refuses =
  (status: number, body: unknown): typeof fetch =>
  async (input) =>
    String(input).endsWith("/token")
      ? Response.json({ access_token: "t", expires_in: 60 })
      : Response.json(body, { status });
const said = async (p: Promise<unknown>) => {
  const e = await p.then(
    () => null,
    (x: Error & { detail?: string }) => x,
  );
  expect(e).toBeInstanceOf(Error);
  return `${e!.message} ${JSON.stringify(e)} ${String(e!.stack)}`;
};
const revocations = { isRevoked: async () => false } as never;

describe("the words of an identity error (LDC-97)", () => {
  it("name the call without its query", () => {
    expect(callName("GET", `/users?exact=true&email=${ADDRESS}`, 1)).toBe("GET /users");
    expect(callName("GET", `/admin/realms/r/users?email=a/b`, 4)).toBe("GET /admin/realms/r/users");
    expect(callName("GET", `/users#${ADDRESS}`, 1)).toBe("GET /users");
    expect(callName("POST", "/users/id-1/logout", 1)).toBe("POST /users");
  });

  it("keep Zitadel's id of the error and not its sentence", () => {
    expect(zitadelErrorId(answer(400, { message: `${ADDRESS} is taken (COMMAND-0pk2nu)` }))).toBe(
      " (COMMAND-0pk2nu)",
    );
    expect(zitadelErrorId(answer(400, { message: `${ADDRESS} is taken` }))).toBe("");
  });

  it("keep Keycloak's reason and not its body", () => {
    expect(keycloakHint(answer(400, { field: "email", errorMessage: "error-invalid-email" }))).toBe(
      " (email: error-invalid-email)",
    );
    expect(keycloakHint(answer(400, { value: ADDRESS }))).toBe("");
    expect(keycloakHint(answer(503, { errorMessage: ADDRESS }))).toBe("");
    expect(keycloakHint(answer(400, { error_description: "minimum length 12." }))).toBe(
      " (minimum length 12.)",
    );
    for (const errorMessage of [`${ADDRESS} is taken`, "9198765432 is taken"])
      expect(keycloakHint(answer(400, { errorMessage }))).toBe("");
  });

  it.each([400, 403, 404])("hold no address when Keycloak answers %i", async (status) => {
    const kc = new KeycloakIdentity({
      baseUrl: "https://kc.example.test",
      realm: "staff",
      clientId: "web",
      clientSecret: "s",
      audience: "api",
      adminClientId: "api",
      adminClientSecret: "s",
      revocations,
      fetchImpl: refuses(status, { value: ADDRESS }),
    });
    const words = await said(kc.findUser({ email: ADDRESS, tenantId: "tnt_a" }));
    expect(words).toContain("/users");
    expect(words).not.toMatch(/asha|example\.test|email=/);
  });
});
