// The stand-ins compare names as the adapters do (R1-D-786). Invented names and numbers.
import { describe, expect, it } from "vitest";
import { FAKE_BUSINESS_NUMBERS, FakeCompanyData } from "./ports/company-data.js";
import { FakeKyc, KYC_FAKE_FIXTURES } from "./ports/kyc.js";

describe("R1-D-786 names without Latin letters", () => {
  it.each([
    ["आशा राव", "match"],
    ["आशा वर्मा", "partial"],
    ["मीना वर्मा", "mismatch"],
    ["Asha Rao", "mismatch"],
  ] as const)("the bank account of आशा राव, asked as %s: %s", async (name, is) => {
    const bank = { ...KYC_FAKE_FIXTURES.bank, name: "आशा राव" };
    const kyc = new FakeKyc({ fixtures: { ...KYC_FAKE_FIXTURES, bank } });
    const r = await kyc.bankAccountVerify({
      ifsc: bank.ifsc,
      accountNumber: bank.accountNumber,
      name,
    });
    expect(r).toMatchObject({ status: "valid", nameMatch: is });
  });

  it.each([
    ["आशा ट्रेडर्स", "match"],
    ["मीना स्टोर्स", "mismatch"],
  ] as const)("the PAN of आशा ट्रेडर्स, asked as %s: %s", async (name, is) => {
    const held = FAKE_BUSINESS_NUMBERS.pans.find((p) => p.valid)!;
    const data = new FakeCompanyData({
      numbers: { ...FAKE_BUSINESS_NUMBERS, pans: [{ ...held, name: "आशा ट्रेडर्स" }] },
    });
    expect(await data.verifyBusinessPan({ pan: held.pan, name })).toMatchObject({ nameMatch: is });
  });
});
