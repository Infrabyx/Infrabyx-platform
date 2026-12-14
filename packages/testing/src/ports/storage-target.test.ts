// PR-FBX-904 (R1-D-442): the STORAGE_TARGET contract runs against the fake, as every adapter's does,
// in each of its modes; then what only the fake promises (off, a lock that keeps an object).
import { describe, expect, it } from "vitest";
import { sha256Hex } from "@infrabyx/crypto";
import { defineContractSuite } from "../contract.js";
import {
  FakeStorageTarget,
  expectStorageTargetRefusal,
  storageTargetContractCases,
  storageTargetFakeFixtures,
} from "./storage-target.js";

defineContractSuite(
  "STORAGE_TARGET",
  () => new FakeStorageTarget(),
  storageTargetContractCases(storageTargetFakeFixtures),
);
// A target that only creates exclusively (as SFTP) and receives CONFIDENTIAL only.
defineContractSuite(
  "STORAGE_TARGET",
  () => new FakeStorageTarget({ writeOnce: "EXCLUSIVE_CREATE", dataClasses: ["CONFIDENTIAL"] }),
  storageTargetContractCases(storageTargetFakeFixtures),
);

describe("the STORAGE_TARGET fake", () => {
  it("is off when its switch is, and keeps a locked object from being removed", async () => {
    let on = false;
    let now = new Date("2026-12-14T00:00:00Z");
    const p = new FakeStorageTarget({ enabled: () => on, now: () => now });
    await expectStorageTargetRefusal(() => p.describe(), "IPB-PORT-001", "adapter_disabled");
    expect((await p.health()).status).toBe("down");
    on = true;
    const b = new Uint8Array([1, 2, 3]);
    await p.put("a.zip", b, sha256Hex(b), {
      writeOnce: true,
      retainUntil: new Date("2026-12-15T00:00:00Z"),
      dataClass: "CONFIDENTIAL",
    });
    expect(() => p.remove("a.zip")).toThrow();
    now = new Date("2026-12-16T00:00:00Z");
    p.remove("a.zip");
    expect(await p.head("a.zip")).toBeNull();
    expect(p.puts).toEqual([
      { path: "a.zip", sha256: sha256Hex(b), dataClass: "CONFIDENTIAL", writeOnce: true },
    ]);
  });
  it("fails residency outside India and when the region is unknown", async () => {
    expect(await new FakeStorageTarget({ region: "eu-west-1" }).verifyResidency()).toMatchObject({
      ok: false,
      reason: "not_in",
    });
    expect(await new FakeStorageTarget({ region: null }).verifyResidency()).toMatchObject({
      ok: false,
      reason: "unverifiable",
    });
  });
});
