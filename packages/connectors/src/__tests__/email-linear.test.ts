// The e-mail patterns of the telemetry scrubber and the provisioning detail check read a long
// value in linear time and find the same addresses (R1-D-429).
import { describe, expect, it } from "vitest";
import { scrubText } from "../observability/scrub.js";
import { carriesPersonalData } from "../provisioning/operations-hub.js";

const MiB = 1024 * 1024;

describe("e-mail patterns in linear time (R1-D-429)", () => {
  it("the telemetry scrubber", () => {
    for (const long of ["a.".repeat(MiB / 2), `a@${"a-".repeat(MiB / 2)}!`]) {
      const t0 = performance.now();
      expect(scrubText(long)).toBe(long);
      expect(performance.now() - t0).toBeLessThan(1000);
    }
    expect(scrubText(`${"a".repeat(4096)} mail .asha@example.test now`)).not.toContain(
      "asha@example.test",
    );
  });
  it("the provisioning detail check", () => {
    const t0 = performance.now();
    expect(carriesPersonalData("a".repeat(MiB))).toBe(false);
    expect(carriesPersonalData("a.".repeat(MiB / 2))).toBe(false);
    expect(performance.now() - t0).toBeLessThan(1000);
    expect(carriesPersonalData(`${"a".repeat(4096)} asha@example.test`)).toBe(true);
  });
});
