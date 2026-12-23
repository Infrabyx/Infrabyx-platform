// @IPB-09-AT-15 golden archive (IPB-09-35, PL3 plan §7.4): the demo tenant of a freshly seeded
// database, exported with the run-time values normalised, equals the committed golden archive of
// the last release byte for byte. `IPB_UPDATE_GOLDEN=1` rewrites the fixture (with a map bump).
// A second fixture holds the same tenant under a profile with one restricted folder (PR-FBX-903):
// its ciphertext is normalised to the inner archive's hash, which the manifest also signs.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { LocalKms } from "@infrabyx/crypto";
import { platformSeedModule, runSeed } from "@infrabyx/seed";
import { startPostgres, type TestDatabase } from "@infrabyx/testing";
import { diffArchives, loadArchiveFiles } from "../diff.js";
import { goldenArchive } from "../golden.js";
import { REF_EXPORT_MAP } from "../maps.js";
import { defineFolderProfile } from "../profiles.js";
import { kmsArchiveSigner } from "../service.js";

const GOLDEN = fileURLToPath(new URL("../../golden/REF-EXPORT-1.11/", import.meta.url));
const GOLDEN_RESTRICTED = fileURLToPath(
  new URL("../../golden/REF-EXPORT-1.11-restricted/", import.meta.url),
);
/** The reference tenant with its members in a restricted `hr` folder (PR-FBX-903). */
const RESTRICTED_PROFILE = defineFolderProfile({
  id: "reference_restricted_v1",
  folders: [{ name: "01 Data" }, { name: "07 People", restricted: "hr" }],
  datasets: { membership: "07 People" },
});
const kms = new LocalKms();
const KEY = "local:sign:export";
let db: TestDatabase;
const tmp = mkdtempSync(join(tmpdir(), "ipb-golden-"));

beforeAll(async () => {
  db = await startPostgres();
  await runSeed({
    kernel: db.kernel,
    audit: db.audit,
    env: { APP_ENV: "test", SEED_ENABLED: true },
    product: "LD",
    profile: "demo",
    modules: [platformSeedModule],
    randomSeed: 20261025,
    runDate: new Date("2026-10-01T00:00:00Z"),
  } as never);
});

afterAll(async () => {
  await db?.end();
  rmSync(tmp, { recursive: true, force: true });
});

describe("@IPB-09-AT-15 golden archive", () => {
  it("Refactor must not change downloads: the demo tenant export equals the committed golden archive", async () => {
    const built = await goldenArchive({
      kernel: db.kernel,
      map: REF_EXPORT_MAP,
      signer: await kmsArchiveSigner(kms, KEY),
      tenantId: "tnt_demo",
      product: "REF",
    });
    const actual = new Map([...built.files].map(([p, b]) => [`${built.root}/${p}`, b]));
    if (process.env.IPB_UPDATE_GOLDEN === "1") {
      rmSync(GOLDEN, { recursive: true, force: true });
      for (const [p, b] of actual) {
        mkdirSync(join(GOLDEN, dirname(p)), { recursive: true });
        writeFileSync(join(GOLDEN, p), b);
      }
    }
    expect(diffArchives(actual, loadArchiveFiles(GOLDEN))).toEqual([]);
    // The ZIP itself diffs the same way.
    const zipPath = join(tmp, "golden.zip");
    writeFileSync(zipPath, built.zip);
    expect(diffArchives(loadArchiveFiles(zipPath), loadArchiveFiles(GOLDEN))).toEqual([]);
  });

  it("a restricted folder: the same tenant under a profile with one restricted folder equals its golden", async () => {
    const built = await goldenArchive({
      kernel: db.kernel,
      map: REF_EXPORT_MAP,
      signer: await kmsArchiveSigner(kms, KEY),
      tenantId: "tnt_demo",
      product: "REF",
      profile: RESTRICTED_PROFILE,
    });
    expect(built.manifest.restricted_folders?.map((r) => r.folder)).toEqual(["07 People"]);
    const actual = new Map([...built.files].map(([p, b]) => [`${built.root}/${p}`, b]));
    if (process.env.IPB_UPDATE_GOLDEN === "1") {
      rmSync(GOLDEN_RESTRICTED, { recursive: true, force: true });
      for (const [p, b] of actual) {
        mkdirSync(join(GOLDEN_RESTRICTED, dirname(p)), { recursive: true });
        writeFileSync(join(GOLDEN_RESTRICTED, p), b);
      }
    }
    expect(diffArchives(actual, loadArchiveFiles(GOLDEN_RESTRICTED))).toEqual([]);
  });

  it("a changed record is a difference (IPB-ENG-007 in CI)", async () => {
    await db.admin.query(
      "update tenancy.tenant set name = 'Demo Co Renamed' where id = 'tnt_demo'",
    );
    try {
      const built = await goldenArchive({
        kernel: db.kernel,
        map: REF_EXPORT_MAP,
        signer: await kmsArchiveSigner(kms, KEY),
        tenantId: "tnt_demo",
        product: "REF",
      });
      const actual = new Map([...built.files].map(([p, b]) => [`${built.root}/${p}`, b]));
      expect(diffArchives(actual, loadArchiveFiles(GOLDEN)).length).toBeGreaterThan(0);
    } finally {
      await db.admin.query("update tenancy.tenant set name = 'Demo Co' where id = 'tnt_demo'");
    }
  });
});
