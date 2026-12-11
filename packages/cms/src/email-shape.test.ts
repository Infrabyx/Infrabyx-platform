import { describe, expect, it } from "vitest";
import { isFormEmail, isLeadEmail } from "./email-shape.js";

describe("e-mail shapes for forms and gated downloads (R1-D-429)", () => {
  it("accepts and refuses the same values as before", () => {
    for (const v of ["asha@example.test", "a.b+c@mail.example.co.in"]) {
      expect(isFormEmail(v)).toBe(true);
      expect(isLeadEmail(v)).toBe(true);
    }
    for (const v of ["nobody", "a@b", "a b@c.de", "a@@b.cd", "@b.cd", "a@.c"]) {
      expect(isFormEmail(v)).toBe(false);
      expect(isLeadEmail(v)).toBe(false);
    }
    expect(isFormEmail("a@b.c")).toBe(false);
    expect(isLeadEmail("a@b.c")).toBe(true);
  });
  it("refuses a long value in linear time", () => {
    const t0 = performance.now();
    expect(isFormEmail(`a@${".".repeat(1024 * 1024)}@`)).toBe(false);
    expect(isLeadEmail(`a@${"a.".repeat(512 * 1024)} `)).toBe(false);
    expect(performance.now() - t0).toBeLessThan(1000);
  });
});
