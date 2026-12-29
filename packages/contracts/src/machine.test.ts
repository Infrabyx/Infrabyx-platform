import { describe, expect, it } from "vitest";
import {
  isMachineRight,
  MACHINE_COMPANY,
  MACHINE_RIGHT_PRODUCTS,
  MACHINE_RIGHTS,
} from "./machine.js";

describe("what one product may ask another (owner answer #391)", () => {
  it("is to read professionals, and only Finbyx may ask", () => {
    expect(MACHINE_RIGHTS).toEqual(["directory.professional:read"]);
    expect(MACHINE_RIGHT_PRODUCTS).toEqual({ "directory.professional:read": ["FINBYX"] });
    expect(isMachineRight("directory.professional:read")).toBe(true);
    for (const v of ["directory.professional:write", "", null, undefined])
      expect(isMachineRight(v)).toBe(false);
  });
  it("a company is an id, never a name, an address or a number", () => {
    expect(MACHINE_COMPANY.test("tnt_acme-1")).toBe(true);
    for (const v of ["Acme Ltd", "a@example.org", "9876543210", "ab"])
      expect(MACHINE_COMPANY.test(v)).toBe(false);
  });
});
