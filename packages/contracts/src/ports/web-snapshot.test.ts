import { expect, it } from "vitest";
import { WebSnapshotRequest } from "./web-snapshot.js";
it("a snapshot to keep goes to REGULATED unless another class is asked for (PR-085)", () => {
  const read = (over: object) =>
    WebSnapshotRequest.parse({
      url: "https://example.org/",
      outputPrefix: "tenant/tnt_1/files",
      ...over,
    }).bucketClass;
  const retainUntil = "2030-01-01T00:00:00Z";
  expect(read({})).toBe("CONFIDENTIAL");
  expect(read({ retainUntil })).toBe("REGULATED");
  expect(read({ retainUntil, bucketClass: "GENERAL" })).toBe("GENERAL");
});
