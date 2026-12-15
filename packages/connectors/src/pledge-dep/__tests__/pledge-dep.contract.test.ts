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
  mapDepositoryPledgeeStatement,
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

describe("R1-D-460 the pledgee's statement (PR-FBX-928)", () => {
  const pledgee = "IN30000000009280";
  const item = (o: Record<string, unknown> = {}) => ({
    psn: "psn-0001",
    pledgor_bo_id: "1208160000000928",
    isin: "INE002A01018",
    quantity: "100",
    status: "CONFIRMED",
    ...o,
  });

  it("reads the depository's statement, drops the pledgor's name, keeps its reference", async () => {
    const req = collateralSamples.pledge({ pledgeeAccount: pledgee });
    await createCdslLas(opts()).requestPledge(req);
    for (const s of ["PENDING_DP_APPROVAL", "ACCEPTED", "CONFIRMED"] as const)
      stub.advance(req.pledgeRequestId, s);
    const asOf = new Date(Date.now() + 19_800_000).toISOString().slice(0, 10);
    const st = await createNsdlEpledge(opts()).pledgeeStatement({ pledgeeAccount: pledgee, asOf });
    const sent = stub.requests.at(-1)!;
    expect(sent.path).toBe(`/v1/pledgees/${pledgee}/statement`);
    expect(sent.headers.authorization).toBe(`Bearer ${stub.token}`);
    expect(st).toMatchObject({ pledgeeAccount: pledgee, asOf, adapter: "nsdl-epledge" });
    expect(st.statementRef).toBe(`fake-stmt-${pledgee}-${asOf}`);
    expect(st.entries).toEqual([
      {
        pledgeRef: expect.any(String),
        pledgeRequestId: req.pledgeRequestId,
        pledgorAccount: req.pledgorAccount,
        agreementNo: req.agreementNo,
        isin: "INE002A01018",
        units: "100",
        state: "CONFIRMED",
      },
    ]);
    expect(JSON.stringify(st)).not.toContain("pledgor_name");
  });

  it("sends nothing for a date after today, a PAN, a REGULATED call or while off", async () => {
    const before = stub.requests.length;
    const p = createCdslLas({ ...opts(), now: () => new Date("2026-12-15T18:29:00Z") });
    // 23:59 in India on 15 Dec: the 16th has not begun.
    await expect(
      p.pledgeeStatement({ pledgeeAccount: pledgee, asOf: "2026-12-16" }),
    ).rejects.toMatchObject({ code: "IPB-PORT-001", meta: { reason: "unsupported" } });
    await expect(
      p.pledgeeStatement({
        pledgeeAccount: pledgee,
        asOf: "2026-12-15",
        agreementNo: "ABCPE1234F",
      } as never),
    ).rejects.toMatchObject({ code: "IPB-PORT-003", meta: { reason: "personal_data" } });
    await expect(
      p.pledgeeStatement(
        { pledgeeAccount: pledgee, asOf: "2026-12-15" },
        { dataClass: "REGULATED" },
      ),
    ).rejects.toMatchObject({ meta: { reason: "data_class" } });
    enabled = false;
    try {
      await expect(
        p.pledgeeStatement({ pledgeeAccount: pledgee, asOf: "2026-12-15" }),
      ).rejects.toMatchObject({ meta: { reason: "adapter_disabled" } });
    } finally {
      enabled = true;
    }
    expect(stub.requests.length).toBe(before);
  });

  it("checks each item and refuses more than 10,000 rather than cut the statement short", () => {
    const ok = mapDepositoryPledgeeStatement("cdsl-las", pledgee, "2026-12-15", {
      statement_ref: "CDSL-STMT-1",
      pledges: [item({ pledge_request_id: "plr_1", pledgor_name: "x" })],
    });
    expect(ok.entries).toEqual([
      {
        pledgeRef: "psn-0001",
        pledgeRequestId: "plr_1",
        pledgorAccount: "1208160000000928",
        isin: "INE002A01018",
        units: "100",
        state: "CONFIRMED",
      },
    ]);
    for (const bad of [
      {},
      { statement_ref: "CDSL-STMT-1", pledges: [item({ status: "CLOSED" })] },
      { statement_ref: "CDSL-STMT-1", pledges: [item({ quantity: "-1" })] },
      { statement_ref: "CDSL-STMT-1", pledges: [item({ pledgor_bo_id: pledgee })] },
      { statement_ref: "CDSL-STMT-1", pledges: [item(), item()] },
      { pledges: [item()] },
    ])
      expect(() => mapDepositoryPledgeeStatement("cdsl-las", pledgee, "2026-12-15", bad)).toThrow();
    expect(() =>
      mapDepositoryPledgeeStatement("cdsl-las", pledgee, "2026-12-15", {
        statement_ref: "CDSL-STMT-1",
        pledges: Array.from({ length: 10_001 }, (_, i) => item({ psn: `psn-${i}` })),
      }),
    ).toThrow(
      expect.objectContaining({
        code: "IPB-PORT-001",
        meta: expect.objectContaining({ reason: "unsupported" }),
      }),
    );
  });
});

describe("PR-FBX-978 (R1-D-474) the agreement on each line and the last action", () => {
  const pledgee = "IN30000000009280";
  const line = {
    psn: "psn-0001",
    pledgor_bo_id: "1208160000000928",
    isin: "INE002A01018",
    quantity: "100",
    status: "CONFIRMED",
  };

  it("keeps the agreement number a line carries and drops one holding a PAN", () => {
    const st = mapDepositoryPledgeeStatement("cdsl-las", pledgee, "2026-12-15", {
      statement_ref: "CDSL-STMT-1",
      pledges: [
        { ...line, agreement_no: "LAS-0001" },
        { ...line, psn: "psn-0002", agreement_no: "ABCPE1234F" },
      ],
    });
    expect(st.entries[0]!.agreementNo).toBe("LAS-0001");
    expect(st.entries[1]).not.toHaveProperty("agreementNo");
  });

  it("maps the last action on a pledge and refuses an unknown kind", () => {
    const body = {
      pledge_request_id: "plr_978",
      psn: "psn-978",
      status: "CLOSED",
      securities: [{ isin: "INE002A01018", quantity: "100" }],
      last_action: { kind: "CLOSURE", request_id: "cls_978" },
      updated_at: "2026-12-15T10:00:00Z",
    };
    expect(mapDepositoryPledge("cdsl-las", body).lastAction).toEqual({
      kind: "CLOSURE",
      requestId: "cls_978",
    });
    expect(() =>
      mapDepositoryPledge("cdsl-las", {
        ...body,
        last_action: { kind: "RELEASE", request_id: "x_978" },
      }),
    ).toThrow();
  });
});
