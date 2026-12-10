// PR-FBX-905 (R1-D-414): the §6.26 portability and storage events. Every value here is synthetic.
import { describe, expect, it } from "vitest";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";
import {
  BackupCompletedData,
  PORTABILITY_EVENTS,
  RestoreTestedData,
  StorageTargetConnectedData,
  portabilityIdempotencyKey,
} from "./portability-events.js";

const target = {
  target_id: "tgt_01JA0000000000000000000001",
  version: 1,
  provider: "S3_COMPATIBLE",
  region: "ap-south-1",
  data_classes_allowed: ["INTERNAL", "CONFIDENTIAL", "FINANCIAL", "PII"],
  key_mode: "CUSTOMER_MANAGED",
  write_once: true,
  connector_certification_version: "1.0.0",
};
const backup = {
  archive_id: "arc_01JA0000000000000000000001",
  type: "DAILY_INCREMENTAL",
  bytes: 1_234_567,
  manifest_hash: "d".repeat(64),
  target_id: target.target_id,
};

describe("@IPB-01 §6.26 portability events (PR-FBX-905)", () => {
  it("lists the five §6.26 events in its order; only ExportCompleted is regulated", () => {
    expect(Object.keys(PORTABILITY_EVENTS)).toEqual([
      "ExportRequested",
      "ExportCompleted",
      "StorageTargetConnected",
      "BackupCompleted",
      "RestoreTested",
    ]);
    for (const [name, s] of Object.entries(PORTABILITY_EVENTS)) {
      expect(s.type).toBe(`in.infrabyx.portability.${name}.v1`);
      expect(s.type).toMatch(ECOSYSTEM_TYPE_REGEX);
      expect(s.regulated).toBe(name === "ExportCompleted");
    }
    expect(portabilityIdempotencyKey("BackupCompleted", backup)).toBe(
      `target_id=${target.target_id}|archive_id=${backup.archive_id}`,
    );
  });

  it("StorageTargetConnected: never the wellness class, no class twice", () => {
    expect(StorageTargetConnectedData.safeParse(target).success).toBe(true);
    const wellness = { ...target, data_classes_allowed: ["INTERNAL", "WELLNESS"] };
    expect(StorageTargetConnectedData.safeParse(wellness).success).toBe(false);
    const twice = { ...target, data_classes_allowed: ["PII", "PII"] };
    expect(StorageTargetConnectedData.safeParse(twice).success).toBe(false);
    expect(
      StorageTargetConnectedData.safeParse({ ...target, data_classes_allowed: ["SECRET"] }).success,
    ).toBe(false);
  });

  it("BackupCompleted: §6.26's types; a hash, never content", () => {
    expect(BackupCompletedData.safeParse(backup).success).toBe(true);
    expect(BackupCompletedData.safeParse({ ...backup, type: "HOURLY" }).success).toBe(false);
    expect(BackupCompletedData.safeParse({ ...backup, manifest_hash: "not-a-hash" }).success).toBe(
      false,
    );
  });

  it("RestoreTested: a pass has no discrepancies", () => {
    const t = {
      test_id: "rst_01",
      type: "REHYDRATION",
      archive_id: backup.archive_id,
      result: "PASS",
      discrepancy_count: 0,
      approver_role: "CTO",
    };
    expect(RestoreTestedData.safeParse(t).success).toBe(true);
    expect(RestoreTestedData.safeParse({ ...t, discrepancy_count: 2 }).success).toBe(false);
    expect(
      RestoreTestedData.safeParse({ ...t, result: "FAIL", discrepancy_count: 2 }).success,
    ).toBe(true);
    expect(RestoreTestedData.safeParse({ ...t, type: "DR_DRILL" }).success).toBe(true);
  });
});
