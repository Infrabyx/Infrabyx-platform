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
  mapRegistrarLieneeStatement,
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

describe("R1-D-460 the lienee's statement (PR-FBX-928)", () => {
  const item = (o: Record<string, unknown> = {}) => ({
    lien_ref: "lien-0001",
    folio_no: "1234567/89",
    scheme_code: "120503",
    quantity: "10.5",
    status: "MARKED",
    ...o,
  });

  it("reads the registrar's statement and drops the investor's name", async () => {
    const lieneeRef = "lender_928";
    const req = collateralSamples.lien({ lieneeRef });
    await createCams(opts()).markLien(req);
    stub.advance(req.lienRequestId, "MARKED");
    const asOf = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
    const st = await createKfintech(opts()).lieneeStatement({ lieneeRef, asOf });
    expect(stub.requests.at(-1)!.path).toBe(`/v1/lienees/${lieneeRef}/statement`);
    expect(st).toMatchObject({ lieneeRef, asOf, adapter: "kfintech" });
    expect(st.entries).toEqual([
      {
        lienRef: expect.any(String),
        lienRequestId: req.lienRequestId,
        folio: req.folio,
        agreementNo: req.agreementNo,
        scheme_code: "120503",
        units: "10.5",
        state: "MARKED",
      },
    ]);
    expect(JSON.stringify(st)).not.toContain("investor_name");
  });

  it("sends nothing for a date after today or a PAN; checks items; refuses more than 10,000", async () => {
    const before = stub.requests.length;
    const p = createMfCentral({ ...opts(), now: () => new Date("2026-12-15T18:29:00Z") });
    await expect(
      p.lieneeStatement({ lieneeRef: "lender_928", asOf: "2026-12-16" }),
    ).rejects.toMatchObject({ code: "IPB-PORT-001", meta: { reason: "unsupported" } });
    await expect(
      p.lieneeStatement({ lieneeRef: "ABCPE1234F", asOf: "2026-12-15" }),
    ).rejects.toMatchObject({ code: "IPB-PORT-003", meta: { reason: "personal_data" } });
    expect(stub.requests.length).toBe(before);
    const ok = mapRegistrarLieneeStatement("cams", "lender_928", "2026-12-15", {
      statement_ref: "CAMS-STMT-1",
      liens: [item({ investor_name: "x" })],
    });
    expect(ok.entries).toEqual([
      {
        lienRef: "lien-0001",
        folio: "1234567/89",
        scheme_code: "120503",
        units: "10.5",
        state: "MARKED",
      },
    ]);
    for (const bad of [
      {},
      { statement_ref: "CAMS-STMT-1", liens: [item({ status: "REVOKED" })] },
      { statement_ref: "CAMS-STMT-1", liens: [item({ folio_no: "x" })] },
      { statement_ref: "CAMS-STMT-1", liens: [item(), item()] },
    ])
      expect(() => mapRegistrarLieneeStatement("cams", "lender_928", "2026-12-15", bad)).toThrow();
    expect(() =>
      mapRegistrarLieneeStatement("cams", "lender_928", "2026-12-15", {
        statement_ref: "CAMS-STMT-1",
        liens: Array.from({ length: 10_001 }, (_, i) => item({ lien_ref: `lien-${i}` })),
      }),
    ).toThrow(
      expect.objectContaining({ meta: expect.objectContaining({ reason: "unsupported" }) }),
    );
  });
});

describe("PR-FBX-978 (R1-D-474) the agreement on each line and the last action", () => {
  const line = {
    lien_ref: "lien-0001",
    folio_no: "1234567/89",
    scheme_code: "120503",
    quantity: "10.5",
    status: "MARKED",
  };

  it("keeps the agreement number a line carries and drops one holding a PAN", () => {
    const st = mapRegistrarLieneeStatement("cams", "lender_928", "2026-12-15", {
      statement_ref: "CAMS-STMT-1",
      liens: [
        { ...line, agreement_no: "LAS-0001" },
        { ...line, lien_ref: "lien-0002", agreement_no: "ABCPE1234F" },
      ],
    });
    expect(st.entries[0]!.agreementNo).toBe("LAS-0001");
    expect(st.entries[1]).not.toHaveProperty("agreementNo");
  });

  it("maps the last action on a lien and refuses an unknown kind", () => {
    const body = {
      lien_request_id: "lnr_978",
      lien_ref: "lien-978",
      status: "REVOKED",
      units: [{ scheme_code: "120503", quantity: "10.5" }],
      last_action: { kind: "REVOCATION", request_id: "rvk_978" },
      updated_at: "2026-12-15T10:00:00Z",
    };
    expect(mapRegistrarLien("cams", body).lastAction).toEqual({
      kind: "REVOCATION",
      requestId: "rvk_978",
    });
    expect(() =>
      mapRegistrarLien("cams", { ...body, last_action: { kind: "CLOSURE", request_id: "x_978" } }),
    ).toThrow();
  });
});
