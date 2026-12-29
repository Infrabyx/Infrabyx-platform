// PR-UDF-169 (R1-D-717): files that live for days in a workspace that an erasure has closed. The kernel
// refuses ordinary work there; the job and the store's own question must go on, or a held file is lost to
// the bucket's rule and the purge never ends.
import { afterAll, beforeAll, expect, it } from "vitest";
import { MemoryStorage, withTenant } from "@infrabyx/testing";
import { workspaceErasure } from "../storage/workspace-erasure.js";
import { TransientFiles, transientHeld } from "../storage/transient/index.js";
import { erasureBench } from "./erasures.js";

const NONE = { none: "this product has nothing of the kind" };
let b: Awaited<ReturnType<typeof erasureBench>>;
beforeAll(async () => {
  b = await erasureBench();
}, 120_000);
afterAll(async () => b?.db.end());

it("the job copies what is held, and the purge erases the rest", async () => {
  const held = new Set<string>();
  const legalHolds = async (q: { records: readonly { id: string }[] }) =>
    q.records.map((r) => r.id).filter((id) => held.has(id));
  const kernel = b.db.kernel;
  const storage = new MemoryStorage(undefined, {
    erasure: true,
    keyRefs: () => ["lender:a"],
    transient: { decision: "R1-D-900", held: transientHeld({ kernel, legalHolds }) },
  });
  const files = new TransientFiles({
    kernel,
    audit: b.db.audit,
    product: "udofin",
    enabled: "R1-D-900",
    settings: { get: (async () => ["udofin:R1-D-900"]) as never },
    storage,
    purposes: { scan: { basis: "no_duty", reason: "A second copy, for the scan only" } },
    legalHolds,
    keepYears: 8,
  });
  b.use({
    workspace: workspaceErasure({
      storage: { port: storage, keeps: async () => [] },
      search: NONE,
      accounts: NONE,
      own: NONE,
    }),
  });
  const user = withTenant(b.A, ["ORG_ADMIN"]);
  const put = () =>
    files.put(user, { purpose: "scan", body: new Uint8Array([1]), keyRef: "lender:a" });
  const [one, two] = [await put(), await put()];
  const x = await b.closedWorkspace();

  await expect(put()).rejects.toMatchObject({ meta: { reason: "workspace_closed" } });
  await expect(files.read(user, one.id)).rejects.toMatchObject({
    meta: { reason: "workspace_closed" },
  });
  held.add(one.id);
  expect(await files.tidy(user)).toEqual({ erased: 0, kept: 1, failed: [] });
  held.clear();

  await b.started(x);
  for (let i = 0; i < 6; i++) await b.run();
  expect((await b.state(x)).state).toBe("done");
  // The copy in REGULATED stays until its lock ends; both files are gone, and so are their rows.
  expect([...storage.objects.values()].map((o) => o.meta.bucketClass)).toEqual(["REGULATED"]);
  const rows = await b.db.admin.query("select 1 from connectors.transient_file");
  expect(rows.rows).toHaveLength(0);
  expect(two.state).toBe("there");
});
