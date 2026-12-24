// Record numbers on PostgreSQL (PR-LD-06): unique across customers, never given twice, no waiting.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { PgKernel } from "./kernel.js";
import { parseRecordNumber, RecordNumbers } from "./record-number.js";
import { freshDb, type TestDb } from "./__tests__/pg.js";

const audit: AuditSink = {
  async record(tx: Tx) {
    tx.markAudited();
    return { id: "led_x" };
  },
};
let db: TestDb;
let kernel: PgKernel;
const numbers = new RecordNumbers({
  product: "LD",
  sequences: { DOC: "num_test.doc_number", INV: "num_test.inv_number", NONE: "num_test.none" },
});
const ctx = (tenantId: string): KernelContext => ({
  tenantId,
  principal: { id: newId("usr"), type: "user", roles: ["ORG_OWNER"] },
});
const take = (
  tenantId: string,
  kind: "DOC" | "INV" | "NONE" = "DOC",
  after?: () => Promise<void>,
) =>
  kernel.mutate(
    ctx(tenantId),
    async (tx) => {
      const n = await numbers.nextIn(tx, kind);
      await audit.record(tx, {
        action: "test.number",
        resourceType: "t",
        resourceId: n,
        after: {},
      });
      await after?.();
      return n;
    },
    { action: "test.number" },
  );
const serial = (n: string) => parseRecordNumber(n)!.serial;

beforeAll(async () => {
  db = await freshDb();
  kernel = new PgKernel({ pool: db.pool });
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B');
     create schema num_test; grant usage on schema num_test to app_rw;
     create sequence num_test.doc_number; create sequence num_test.inv_number;
     grant usage on sequence num_test.doc_number, num_test.inv_number to app_rw`,
  );
});
afterAll(async () => {
  await db?.end();
});

describe("RecordNumbers", () => {
  it("counts each kind for itself, with the year in India", async () => {
    const { rows } = await db.admin.query<{ y: number }>(
      "select extract(year from now() at time zone 'Asia/Kolkata')::int as y",
    );
    expect(await take("tnt_a")).toBe(`LD-DOC-${rows[0]!.y}-000001`);
    expect(await take("tnt_b")).toBe(`LD-DOC-${rows[0]!.y}-000002`);
    expect(await take("tnt_a", "INV")).toBe(`LD-INV-${rows[0]!.y}-000001`);
  });

  it("gives every one of many at once its own number, across customers", async () => {
    const all = await Promise.all(
      Array.from({ length: 40 }, (_, i) => take(i % 2 ? "tnt_a" : "tnt_b")),
    );
    expect(new Set(all).size).toBe(40);
  });

  it("never gives a number again after a failed transaction, and makes nobody wait", async () => {
    let lost = "";
    let during = "";
    await expect(
      kernel.mutate(
        ctx("tnt_a"),
        async (tx) => {
          lost = await numbers.nextIn(tx, "DOC");
          // Another customer takes one while this transaction is still open.
          during = await take("tnt_b");
          throw new Error("the record was refused");
        },
        { action: "test.number" },
      ),
    ).rejects.toThrow("the record was refused");
    expect(serial(during)).toBe(serial(lost) + 1);
    expect(serial(await take("tnt_a"))).toBe(serial(lost) + 2);
  });

  it("the app can take the next number and cannot set the count back", async () => {
    await expect(
      kernel.mutate(ctx("tnt_a"), (tx) => tx.query("select setval('num_test.doc_number', 1)"), {
        action: "test.number",
      }),
    ).rejects.toThrow(/permission denied/);
    await expect(take("tnt_a", "NONE")).rejects.toThrow(/does not exist/);
  });
});
