// PgSearch on PostgreSQL (PR-LD-08, R1-D-604; connectors/0021): the port's contract, the caller's
// transaction, RLS, the ledger, and a document too large for one row.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  defineContractSuite,
  searchContractCases,
  startPostgres,
  type TestDatabase,
} from "@infrabyx/testing";
import { PgSearch, searchVector } from "../search/index.js";

let db: TestDatabase;
let search: PgSearch;
const context = (tenantId: string) => ({
  tenantId,
  principal: { id: "svc_search", type: "service" as const, roles: [] },
});
const count = async (tenant: string) =>
  Number(
    (
      await db.admin.query<{ n: string }>(
        "select count(*) as n from connectors.search_document where tenant_id = $1",
        [tenant],
      )
    ).rows[0]!.n,
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B')",
  );
  search = new PgSearch({ kernel: db.kernel, audit: db.audit, context, db: db.pool });
});
afterAll(async () => db?.end());

defineContractSuite("SEARCH", () => search, searchContractCases({ tenants: ["tnt_a", "tnt_b"] }), {
  leg: "hermetic",
});

describe("PgSearch", () => {
  it("changes with the caller's transaction, and not when it fails", async () => {
    await search.index("tx", { id: "one", text: "deed" }, { tenantId: "tnt_a" });
    const act = { action: "test.erase" };
    await expect(
      db.kernel.mutate(
        context("tnt_a"),
        async (tx) => {
          expect(await search.deleteIn(tx, "tx", "one")).toBe(1);
          throw new Error("refused");
        },
        act,
      ),
    ).rejects.toThrow("refused");
    expect((await search.search("tx", { tenantId: "tnt_a", q: "deed" })).hits).toHaveLength(1);
    await db.kernel.mutate(context("tnt_a"), (tx) => search.deleteIn(tx, "tx", "one"), act);
    expect((await search.search("tx", { tenantId: "tnt_a", q: "deed" })).hits).toEqual([]);
  });

  it("writes the ledger with ids and no text", async () => {
    await search.index("led", { id: "one", text: "secretword" }, { tenantId: "tnt_a" });
    const { rows } = await db.admin.query<{ row: string }>(
      `select to_jsonb(e)::text as row from audit.ledger e
        where tenant_id = 'tnt_a' and resource_id = 'led'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]!.row).toContain("connectors.search.index");
    expect(rows[0]!.row).not.toContain("secretword");
  });

  it("RLS hides another tenant's rows, and a context of another tenant is refused", async () => {
    await search.index("rls", { id: "one", text: "deed" }, { tenantId: "tnt_b" });
    const seen = await db.kernel.read(context("tnt_a"), (tx) =>
      tx.query("select 1 from connectors.search_document where collection = 'rls'"),
    );
    expect(seen.rows).toEqual([]);
    const wrong = new PgSearch({
      kernel: db.kernel,
      audit: db.audit,
      context: () => context("tnt_b"),
      db: db.pool,
    });
    await expect(wrong.search("rls", { tenantId: "tnt_a" })).rejects.toMatchObject({
      code: "IPB-PORT-001",
    });
  });

  it("keeps what fits of a very long text and says so", async () => {
    const words = Array.from({ length: 120_000 }, (_, i) => `word${String(i)}`);
    expect(searchVector({ text: words.slice(0, 1000).join(" ") }).truncated).toBe(false);
    const r = await search.index(
      "long",
      { id: "big", title: "Annexure", text: words.join(" ") },
      { tenantId: "tnt_a" },
    );
    expect(r).toEqual({ id: "big", truncated: true });
    const hits = async (q: string) => (await search.search("long", { tenantId: "tnt_a", q })).hits;
    expect(await hits("annexure word7")).toHaveLength(1);
    // A phrase is never found by chance among the words past the last place kept.
    expect(await hits('"word7 word9"')).toEqual([]);
    expect(await hits('"word20000 word20001"')).toEqual([]);
  });

  it("answers up from the table, and down without it", async () => {
    expect((await search.health()).status).toBe("up");
    const down = new PgSearch({
      kernel: db.kernel,
      audit: db.audit,
      context,
      db: { query: () => Promise.reject(new Error("no")) },
    });
    expect((await down.health()).status).toBe("down");
    expect(await count("tnt_b")).toBeGreaterThan(0);
  });
});
