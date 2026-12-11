// LIEN_RTA contract legs (Finbyx PR-FBX-909, R1-D-433, ADR-0019). Hermetic: `mf-central`, `cams` and
// `kfintech` against the registrar stub (stub-shaped [VERIFY] until an account exists) and the fake.
// Then what only the adapters promise: off until their flag, the token and key, nothing sent for a
// refused body, the registrar's answers checked (no investor name carried).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FakeLienRta,
  collateralSamples,
  defineContractSuite,
  lienRtaContractCases,
  lienRtaFakeFixtures,
  startLienRtaStub,
  type LienRtaFixtures,
  type LienRtaStub,
} from "@infrabyx/testing";
import {
  createCams,
  createKfintech,
  createMfCentral,
  mapRegistrarLien,
  mapRegistrarStatement,
  registrarRefusal,
  type RegistrarLien,
} from "../registrar.js";

let stub: LienRtaStub;
let enabled = true;

beforeAll(async () => {
  stub = await startLienRtaStub();
});
afterAll(async () => stub?.close());

const opts = () => ({
  enabled: () => enabled,
  host: () => "lien.example.in",
  token: () => stub.token,
  baseUrl: stub.url,
  allowLoopbackHttp: true,
});
const fixtures: LienRtaFixtures<RegistrarLien> = {
  advance: (_p, id, to, reason) => stub.advance(id, to, reason),
  seedFolio: (_p, f, u) => stub.seedFolio(f, u),
};

for (const [name, make] of [
  ["mf-central", createMfCentral],
  ["cams", createCams],
  ["kfintech", createKfintech],
] as const)
  describe(`@IPB-01-15 LIEN_RTA hermetic leg (${name}, stub)`, () => {
    defineContractSuite("LIEN_RTA", () => make(opts()), lienRtaContractCases(fixtures), {
      leg: "hermetic",
    });
  });
describe("@IPB-01-15 LIEN_RTA hermetic leg (fake, the alternative)", () => {
  const fake = new FakeLienRta();
  defineContractSuite("LIEN_RTA", () => fake, lienRtaContractCases(lienRtaFakeFixtures), {
    leg: "hermetic",
  });
});

describe("R1-D-433 the registrar adapters", () => {
  it("are off until their flag: nothing is sent, and health is down", async () => {
    const sent = stub.requests.length;
    enabled = false;
    try {
      await expect(createCams(opts()).markLien(collateralSamples.lien())).rejects.toMatchObject({
        meta: { reason: "adapter_disabled" },
      });
      expect((await createKfintech(opts()).health()).status).toBe("down");
    } finally {
      enabled = true;
    }
    expect(stub.requests.length).toBe(sent);
  });

  it("sends the token and key; nothing for a refused body; drops the investor's name", async () => {
    const req = collateralSamples.lien();
    await createMfCentral(opts()).markLien(req);
    const sent = stub.requests.at(-1)!;
    expect(sent.headers.authorization).toBe(`Bearer ${stub.token}`);
    expect(sent.headers["idempotency-key"]).toBe(req.lienRequestId);
    const before = stub.requests.length;
    await expect(
      createMfCentral(opts()).markLien(collateralSamples.lien({ agreementNo: "ABCPE1234F" })),
    ).rejects.toMatchObject({ meta: { reason: "personal_data" } });
    expect(stub.requests.length).toBe(before);
    stub.seedFolio("998877665", { "120503": "3" });
    const st = await createMfCentral(opts()).statement({ folio: "998877665", asOf: "2026-12-11" });
    expect(Object.keys(st)).not.toContain("investor_name");
    expect(() => mapRegistrarLien("cams", { status: "MARKED" })).toThrow();
    expect(() => mapRegistrarStatement("cams", "1234", "2026-12-11", {})).toThrow();
    expect(registrarRefusal("cams", 401, {}, "x")).toMatchObject({
      meta: { reason: "credentials" },
    });
  });
});
