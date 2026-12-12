// PLEDGE_DEP contract legs (Finbyx PR-FBX-909, R1-D-433, ADR-0019). Hermetic: `cdsl-las` and
// `nsdl-epledge` against the depository stub, whose shapes are stub-shaped [VERIFY] until an account
// exists, and the fake (the CI-green alternative). Then what only the adapters promise: off until
// their flag, their host required, the token and the request id on every POST, nothing sent for a
// refused body, the depository's answers checked.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  FakePledgeDepository,
  collateralSamples,
  defineContractSuite,
  pledgeDepContractCases,
  pledgeDepFakeFixtures,
  startPledgeDepStub,
  type PledgeDepFixtures,
  type PledgeDepStub,
} from "@infrabyx/testing";
import {
  createCdslLas,
  createNsdlEpledge,
  depositoryRefusal,
  mapDepositoryHoldings,
  mapDepositoryPledge,
  type DepositoryPledge,
} from "../depository.js";

let stub: PledgeDepStub;
let enabled = true;
let host = "pledge.example.in";

beforeAll(async () => {
  stub = await startPledgeDepStub();
});
afterAll(async () => stub?.close());

const opts = () => ({
  enabled: () => enabled,
  host: () => host,
  token: () => stub.token,
  baseUrl: stub.url,
  allowLoopbackHttp: true,
});
const fixtures: PledgeDepFixtures<DepositoryPledge> = {
  advance: (_p, id, to, reason) => stub.advance(id, to, reason),
  seedHoldings: (_p, a, h) => stub.seedHoldings(a, h),
};

describe("@IPB-01-15 PLEDGE_DEP hermetic leg (cdsl-las, stub)", () => {
  defineContractSuite("PLEDGE_DEP", () => createCdslLas(opts()), pledgeDepContractCases(fixtures), {
    leg: "hermetic",
  });
});
describe("@IPB-01-15 PLEDGE_DEP hermetic leg (nsdl-epledge, stub)", () => {
  defineContractSuite(
    "PLEDGE_DEP",
    () => createNsdlEpledge(opts()),
    pledgeDepContractCases(fixtures),
    {
      leg: "hermetic",
    },
  );
});
describe("@IPB-01-15 PLEDGE_DEP hermetic leg (fake, the alternative)", () => {
  const fake = new FakePledgeDepository();
  defineContractSuite("PLEDGE_DEP", () => fake, pledgeDepContractCases(pledgeDepFakeFixtures), {
    leg: "hermetic",
  });
});

describe("R1-D-433 the depository adapters", () => {
  it("are off until their flag and need their host: nothing is sent, and health is down", async () => {
    const sent = stub.requests.length;
    enabled = false;
    try {
      await expect(
        createCdslLas(opts()).requestPledge(collateralSamples.pledge()),
      ).rejects.toMatchObject({
        code: "IPB-PORT-001",
        meta: { reason: "adapter_disabled" },
      });
      expect((await createNsdlEpledge(opts()).health()).status).toBe("down");
    } finally {
      enabled = true;
    }
    for (const bad of ["", "not a host", "https://pledge.example.in/x"]) {
      host = bad;
      try {
        await expect(createCdslLas(opts()).pledgeStatus("plr_x01")).rejects.toMatchObject({
          meta: { reason: "adapter_unconfigured" },
        });
      } finally {
        host = "pledge.example.in";
      }
    }
    expect(stub.requests.length).toBe(sent);
    expect((await createCdslLas(opts()).health()).status).toBe("up");
  });

  it("sends the token and the request id as the key; nothing for a refused body", async () => {
    const req = collateralSamples.pledge();
    await createCdslLas(opts()).requestPledge(req);
    const sent = stub.requests.at(-1)!;
    expect(sent.path).toBe("/v1/pledges");
    expect(sent.headers.authorization).toBe(`Bearer ${stub.token}`);
    expect(sent.headers["idempotency-key"]).toBe(req.pledgeRequestId);
    expect(sent.json()).toMatchObject({
      pledgor_bo_id: req.pledgorAccount,
      securities: [{ isin: req.securities[0]!.isin, quantity: "100" }],
    });
    const before = stub.requests.length;
    await expect(
      createCdslLas(opts()).requestPledge(collateralSamples.pledge({ agreementNo: "ABCPE1234F" })),
    ).rejects.toMatchObject({ code: "IPB-PORT-003", meta: { reason: "personal_data" } });
    expect(stub.requests.length).toBe(before);
  });

  it("checks the depository's answers and maps its refusals", async () => {
    const pledgorAccount = "1208160000000077";
    stub.seedHoldings(pledgorAccount, { INE002A01018: "5" });
    const st = await createNsdlEpledge(opts()).holdingsStatement({
      account: pledgorAccount,
      asOf: "2026-12-11",
    });
    expect(Object.keys(st)).not.toContain("holder_name");
    expect(st.adapter).toBe("nsdl-epledge");
    expect(() => mapDepositoryPledge("cdsl-las", { status: "CONFIRMED" })).toThrow();
    expect(() => mapDepositoryHoldings("cdsl-las", "a", "2026-12-11", {})).toThrow();
    expect(() =>
      mapDepositoryHoldings("cdsl-las", "a", "2026-12-11", {
        holdings: [{ isin: "INE002A01018", quantity: "-1", pledged_quantity: "0" }],
      }),
    ).toThrow();
    expect(depositoryRefusal("cdsl-las", 409, { code: "other" }, "x")).toMatchObject({
      code: "IPB-PORT-001",
    });
    expect(depositoryRefusal("cdsl-las", 401, {}, "x")).toMatchObject({
      meta: { reason: "credentials" },
    });
  });
});
