import { describe, expect, it } from "vitest";
import { amountInWords, numberInWords } from "./amount-words.js";

describe("an amount in Indian words (R1-D-763)", () => {
  it.each([
    [0, "Rupees Zero Only"],
    [1, "One Paisa Only"],
    [50, "Fifty Paise Only"],
    [100, "Rupees One Only"],
    [10_100, "Rupees One Hundred One Only"],
    [1_999_900, "Rupees Nineteen Thousand Nine Hundred Ninety-Nine Only"],
    [
      12_345_678,
      "Rupees One Lakh Twenty-Three Thousand Four Hundred Fifty-Six and Seventy-Eight Paise Only",
    ],
    [1_000_000_000, "Rupees One Crore Only"],
    [1_000_000_005, "Rupees One Crore and Five Paise Only"],
    [100_000_000_000_000, "Rupees One Lakh Crore Only"],
    [-2_050, "Minus Rupees Twenty and Fifty Paise Only"],
  ])("%i paise", (paise, text) => expect(amountInWords(paise)).toBe(text));

  it("counts too", () => {
    expect(numberInWords(30)).toBe("Thirty");
    expect(numberInWords(1_250_000)).toBe("Twelve Lakh Fifty Thousand");
    expect(numberInWords(-7)).toBe("Minus Seven");
    expect(numberInWords(20_00_00_001)).toBe("Twenty Crore One");
  });

  it("refuses what is not a whole number of paise", () => {
    for (const n of [1.5, Number.NaN, Infinity, 2 ** 53])
      expect(() => amountInWords(n)).toThrow(RangeError);
    expect(amountInWords(Number.MAX_SAFE_INTEGER)).toMatch(/^Rupees Ninety Lakh .* Only$/);
  });

  it("gives every number below one lakh words of its own", () => {
    const seen = new Set<string>();
    for (let n = 0; n < 100_000; n++) seen.add(numberInWords(n));
    expect(seen.size).toBe(100_000);
  });
});
