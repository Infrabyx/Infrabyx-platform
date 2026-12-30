import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { EntitlementChangedData } from "./events/index.js";
import { METERS, isMeterCode, isPlanCode } from "./meters.js";

const spec = readFileSync(
  new URL("../../../docs/ecosystem/infrabyx-integration-spec-v1.2.md", import.meta.url),
  "utf8",
);

describe("the shared meters (PR-LD-69, R1-D-772)", () => {
  it("are the codes of §6.27, no more and no less", () => {
    const row = spec.split("\n").find((l) => l.includes("LD meter codes")) ?? "";
    const named = [...row.slice(row.indexOf("LD meter codes")).matchAll(/`([A-Z][A-Z_]+)`/g)].map(
      (m) => m[1],
    );
    expect(new Set(named)).toEqual(new Set(Object.keys(METERS)));
  });

  it("are limits a licence may carry", () => {
    const limits = Object.fromEntries(Object.keys(METERS).map((m) => [m, 1]));
    expect(EntitlementChangedData.shape.limits.parse(limits)).toEqual(limits);
    expect(isMeterCode("AI_CREDITS")).toBe(true);
    expect(isMeterCode("toString")).toBe(false);
  });

  it("knows the form of a plan's code, not the plans", () => {
    expect(isPlanCode("basic-v2")).toBe(true);
    expect(isPlanCode("Basic plan")).toBe(false);
  });
});
