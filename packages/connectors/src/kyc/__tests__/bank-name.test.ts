// The name asked against the name at the bank (R1-D-786). Two names in Devanagari were a "match" before,
// because only Latin letters were compared. Invented names.
import { describe, expect, it } from "vitest";
import { bankNameMatch } from "../bank-account.js";

describe("bankNameMatch", () => {
  it.each([
    ["Asha Rao", "ASHA  RAO", "match"],
    ["Asha Rao.", "asha-rao", "match"],
    ["Asha Rao", "Asha R Rao", "partial"],
    ["Asha Rao", "Meena Rao", "mismatch"],
    ["आशा राव", "आशा राव", "match"],
    ["आशा राव", "आशा  वर्मा", "partial"],
    ["आशा राव", "मीना वर्मा", "mismatch"],
    // The vowel sign is part of the name.
    ["राम", "रमा", "mismatch"],
    ["ஆஷா", "மீனா", "mismatch"],
    // One name in two scripts: nobody can tell here, so a person looks.
    ["आशा राव", "Asha Rao", "mismatch"],
    ["", "", "mismatch"],
    ["123", "456", "mismatch"],
    ["...", "Asha", "mismatch"],
  ] as const)("%s and %s: %s", (asked, atBank, is) =>
    expect(bankNameMatch(asked, atBank)).toBe(is),
  );

  it("reads one letter written in two ways as the same", () => {
    expect(bankNameMatch("Jos\u00e9 Rao", "Jose\u0301 Rao")).toBe("match");
  });
});
