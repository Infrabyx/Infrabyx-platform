import { describe, expect, it } from "vitest";
import { PORTS, selectPorts } from "../../scripts/port-matrix.mjs";

describe("port-contract matrix path filters (PL2-D-13)", () => {
  it("runs only the ports whose files changed", () => {
    expect(selectPorts(["packages/connectors/src/payments/razorpay/index.ts"])).toEqual([
      "PAYMENTS",
    ]);
    expect(selectPorts(["packages/contracts/src/ports/feature-flag.ts", "docs/STATUS.md"])).toEqual(
      ["FEATURE_FLAG"],
    );
    expect(selectPorts(["docs/STATUS.md"])).toEqual([]);
    // PR-UDF-048: the port's contract, its fake and its adapters select its leg alone.
    for (const f of [
      "packages/contracts/src/ports/statement-analysis.ts",
      "packages/fakes/src/ports/statement-analysis.ts",
      "packages/connectors/src/statement-analysis/http.ts",
    ])
      expect(selectPorts([f])).toEqual(["STATEMENT_ANALYSIS"]);
    // PR-FBX-51: the GRC port, its events, its fake and its adapter select its leg alone.
    for (const f of [
      "packages/contracts/src/ports/grc.ts",
      "packages/contracts/src/events/grc-events.ts",
      "packages/fakes/src/ports/grc.ts",
      "packages/connectors/src/grc/generic.ts",
    ])
      expect(selectPorts([f])).toEqual(["GRC"]);
    // PR-UDF-071: the FILE_TRANSFER port, its §3.11 helpers, its fake and its adapter (its cases are
    // under the shared packages/testing/src/ports/).
    for (const f of [
      "packages/contracts/src/ports/file-exchange.ts",
      "packages/fakes/src/ports/file-transfer.ts",
    ])
      expect(selectPorts([f])).toEqual(["FILE_TRANSFER"]);
    // The SFTP client and the path rule also carry STORAGE_TARGET's `target-sftp` (PR-FBX-904).
    for (const f of [
      "packages/contracts/src/ports/file-transfer.ts",
      "packages/connectors/src/file-transfer/sftp.ts",
    ])
      expect(selectPorts([f])).toEqual(["FILE_TRANSFER", "STORAGE_TARGET"]);
    // PR-FBX-909: each port and adapter selects its own leg; the shared fake file selects all three.
    expect(selectPorts(["packages/contracts/src/ports/pledge-dep.ts"])).toEqual(["PLEDGE_DEP"]);
    expect(selectPorts(["packages/connectors/src/lien-rta/registrar.ts"])).toEqual(["LIEN_RTA"]);
    expect(selectPorts(["packages/connectors/src/price-feed/files.ts"])).toEqual(["PRICE_FEED"]);
    expect(selectPorts(["packages/fakes/src/ports/collateral.ts"])).toEqual([
      "PLEDGE_DEP",
      "LIEN_RTA",
      "PRICE_FEED",
    ]);
    // PR-FBX-904: the storage target's own files, and the SFTP client it runs on.
    expect(selectPorts(["packages/connectors/src/storage-target/s3.ts"])).toEqual([
      "STORAGE_TARGET",
    ]);
    expect(selectPorts(["packages/fakes/src/ports/storage-target.ts"])).toEqual(["STORAGE_TARGET"]);
  });
  it("runs every port for a shared change, nightly and before a release", () => {
    expect(selectPorts(["packages/connectors/src/core/router.ts"])).toEqual(PORTS);
    expect(selectPorts(["pnpm-lock.yaml"])).toEqual(PORTS);
    expect(selectPorts([], { all: true })).toEqual(PORTS);
  });
  it("drops ports that have no adapters yet", () => {
    expect(selectPorts([], { all: true, has: (p) => p === "QUEUE" })).toEqual(["QUEUE"]);
  });
});
