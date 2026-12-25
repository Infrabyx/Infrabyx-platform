import { describe, expect, it } from "vitest";
import { luhnValid, searchRefusal, verhoeffValid } from "./search-refusal.js";

// A Verhoeff-valid twelve-digit number and a Verhoeff-valid sixteen-digit VID (synthetic).
const AADHAAR = "234567890124";
const VID = "9134567890123450";

describe("@IPB-07-AT-03 protected identifier patterns (IPB-07-17, IPB-UX-003)", () => {
  it("checks the Verhoeff and Luhn digits", () => {
    expect(verhoeffValid(AADHAAR)).toBe(true);
    expect(verhoeffValid("234567890123")).toBe(false);
    expect(verhoeffValid(VID)).toBe(true);
    expect(luhnValid("4111111111111111")).toBe(true);
    expect(luhnValid("4111111111111112")).toBe(false);
    expect(verhoeffValid("12a")).toBe(false);
  });

  it.each([
    ["2345 6789 0123", "aadhaar_pattern"],
    ["234567890123", "aadhaar_pattern"],
    ["2345-6789-0123", "aadhaar_pattern"],
    ["loan for 2345 6789 0124", "aadhaar_pattern"],
    [VID, "aadhaar_pattern"],
    ["ABCDE1234F", "pan_pattern"],
    ["pan abcde1234f please", "pan_pattern"],
    ["4111 1111 1111 1111", "card_pattern"],
    ["4111-1111-1111-1111", "card_pattern"],
    ["378282246310005", "card_pattern"],
  ])("refuses %s as %s and never echoes the text", (query, cls) => {
    const r = searchRefusal(query);
    expect(r).toEqual({ code: "IPB-UX-003", patternClass: cls, messageKey: "ui.search.refused" });
    expect(JSON.stringify(r)).not.toContain(query.replace(/\D/g, "").slice(0, 6) || query);
  });

  it("refuses full-width digits after normalisation", () => {
    expect(searchRefusal("２３４５６７８９０１２３")?.patternClass).toBe("aadhaar_pattern");
  });

  it.each([
    "Ratnaa Finance",
    "LN-2026-000123",
    "4111111111111112",
    "ABCDE12345",
    "XABCDE1234FY",
    "98765 43210",
    "",
  ])("lets %s through", (query) => {
    expect(searchRefusal(query)).toBeNull();
  });
});

describe("PR-LD-31 a protected number inside a longer identifier, and written with full stops", () => {
  it.each([
    "MHAU010012342023",
    "mhau010012342023",
    "case MHAU010012342023, Pune",
    "MHAU01-001234-2023",
    "HCBM010567891998",
  ])("lets a court's case number through: %s", (q) => expect(searchRefusal(q)).toBeNull());

  it.each([
    // Not that form: an ending that is no year, too few or too many letters, a label for the number.
    "MHAU234567890124",
    "MHA234567892023",
    "id234567890124",
    "XMHAU010012342023",
    "AADH234567892023",
    "UIDA234567892023",
    "MHAU 010012342023",
    // One beside a case number is still found.
    "MHAU010012342023 234567890124",
    "MHAU010012342023,2345 6789 0124",
  ])("still refuses %s", (q) => expect(searchRefusal(q)?.patternClass).toBe("aadhaar_pattern"));

  it.each([
    ["4111.1111.1111.1111", "card_pattern"],
    ["4111 . 1111 . 1111 . 1111", "card_pattern"],
    ["4111–1111–1111–1111", "card_pattern"],
    ["3782.822463.10005", "card_pattern"],
    ["pay 4111.1111.1111.1111.", "card_pattern"],
    ["2345.6789.0124", "aadhaar_pattern"],
    ["9134.5678.9012.3450", "aadhaar_pattern"],
  ])("refuses %s as %s", (q, cls) => expect(searchRefusal(q)?.patternClass).toBe(cls));

  it.each(["01.04.2025 31.03.2026", "12.34.567.890", "10.20.30.40", "v1.2.3", "Rs 12,34,567.00"])(
    "lets a date, an amount and a version through: %s",
    (q) => expect(searchRefusal(q)).toBeNull(),
  );

  it.each(["27ABCCE1234F1Z5", "27abcfe1234f1z5", "27 ABCCE1234F 1Z5", "gstin 27ABCTE1234F1Z5 ok"])(
    "lets the GSTIN of a body through: %s",
    (q) => expect(searchRefusal(q)).toBeNull(),
  );

  it.each([
    "27ABCPE1234F1Z5",
    "27abcpe1234f1z5",
    "27 ABCPE1234F 1Z5",
    "27ABCPE1234F",
    "27ABCPE1234F1",
    "२७ABCPE१२३४F1Z5",
  ])("refuses a GSTIN with a person's PAN, and says why: %s", (q) =>
    expect(searchRefusal(q)).toEqual({
      code: "IPB-UX-003",
      patternClass: "pan_pattern",
      messageKey: "ui.search.refused_gstin",
    }),
  );

  it("refuses a PAN beside a GSTIN, and a company's PAN alone", () => {
    expect(searchRefusal("27ABCCE1234F1Z5 ABCCE1234F")?.messageKey).toBe("ui.search.refused");
    expect(searchRefusal("ABCCE1234F")?.patternClass).toBe("pan_pattern");
  });

  it("answers at once on a long text made to be slow", () => {
    const start = performance.now();
    for (const q of [
      "1 ".repeat(20_000),
      "1234.".repeat(8_000),
      "ABCD".repeat(10_000),
      "27 ".repeat(9_000),
    ])
      searchRefusal(q);
    expect(performance.now() - start).toBeLessThan(1_500);
  });
});

describe("digits of the Indian scripts (PR-FBX-1002)", () => {
  it.each([
    ["Devanagari", "२३४५ ६७८९ ०१२४", "aadhaar_pattern"],
    ["Bengali", "২৩৪৫৬৭৮৯০১২৪", "aadhaar_pattern"],
    ["Tamil", "௨௩௪௫௬௭௮௯௦௧௨௪", "aadhaar_pattern"],
    ["Arabic-Indic", "٢٣٤٥٦٧٨٩٠١٢٤", "aadhaar_pattern"],
    ["Devanagari in a PAN", "ABCDE१२३४F", "pan_pattern"],
  ])("refuses %s as it does 0 to 9", (_, text, cls) =>
    expect(searchRefusal(text)?.patternClass).toBe(cls),
  );
  it("still allows a short number in them", () => expect(searchRefusal("ऋण १२३")).toBeNull());
});
