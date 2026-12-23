// PR-LDC-02 (R1-D-79): the COMPANY_DATA contract runs against the fake, as every adapter will.
import { describe, expect, it } from "vitest";
import type { CompanyDataPort } from "@infrabyx/contracts/ports";
import { defineContractSuite } from "../contract.js";
import {
  COMPANY_DATA_FAKE_FIXTURES,
  FakeCompanyData,
  companyDataContractCases,
} from "./company-data.js";

defineContractSuite(
  "COMPANY_DATA",
  () => new FakeCompanyData(),
  companyDataContractCases(COMPANY_DATA_FAKE_FIXTURES),
);

describe("the COMPANY_DATA fake", () => {
  it("refuses a malformed identifier without reaching the source", async () => {
    const f = new FakeCompanyData();
    await expect(f.lookupCin("not-a-cin")).rejects.toThrow();
    await expect(f.getCharges("AAZ-01")).rejects.toThrow();
    expect(f.calls).toBe(0);
    await f.lookupCin(COMPANY_DATA_FAKE_FIXTURES.unknownCin);
    expect(f.calls).toBe(1);
  });

  it("labels a stale cache with the register date it reflects", async () => {
    const f = new FakeCompanyData({ asOf: "2026-10-15", stale: true });
    const r = await f.lookupCin("L65910MH1995PLC000002");
    expect(r).toMatchObject({ stale: true, asOf: "2026-10-15", listed: true });
    const charges = await f.getCharges("L65910MH1995PLC000002");
    expect(charges.charges).toEqual([]);
  });

  it("returns copies: a caller's change does not reach the register", async () => {
    const f = new FakeCompanyData();
    const a = await f.getDirectors(COMPANY_DATA_FAKE_FIXTURES.company.cin);
    a.directors[0]!.name = "changed";
    const b = await f.getDirectors(COMPANY_DATA_FAKE_FIXTURES.company.cin);
    expect(b.directors[0]!.name).toBe("Asha Rao");
  });

  it("has a struck-off company, by every number a reviewer may be given (PR-EQ-023)", async () => {
    const f = new FakeCompanyData();
    expect(await f.lookupCin("U51909MH2012PTC000003")).toMatchObject({ status: "strike_off" });
    expect(await f.gstinLookup("27AAACF0003C1Z0")).toMatchObject({ status: "cancelled" });
    expect(
      await f.verifyBusinessPan({ pan: "AAACF0003C", name: "Fixture Struck Off Private Limited" }),
    ).toMatchObject({ status: "invalid", nameMatch: "mismatch" });
    expect(await f.lookupUdyam("UDYAM-MH-01-0000003")).toMatchObject({ status: "cancelled" });
    expect(await f.lookupLei("FAKE00FIXTURE0000300")).toMatchObject({ status: "lapsed" });
  });

  it("asks for the fixtures of an optional lookup the adapter provides, and passes one without", async () => {
    const { gstin: _g, ...without } = COMPANY_DATA_FAKE_FIXTURES;
    const run = (port: CompanyDataPort) =>
      companyDataContractCases(without)
        .find((c) => c.name.startsWith("a GSTIN"))!
        .run(port);
    await expect(run(new FakeCompanyData())).rejects.toThrow(/fixtures/);
    const older = new FakeCompanyData();
    Object.defineProperty(older, "gstinLookup", { value: undefined });
    await run(older);
  });
});
