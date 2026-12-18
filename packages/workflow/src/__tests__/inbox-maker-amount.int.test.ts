// The Work Inbox's From and Amount (FinbyxCl PR-FBX-994, R1-D-495; workflow/0012) on PostgreSQL 18
// with every platform migration applied: an item carries who it is from (by default the maker it
// excludes) and an amount in minor units; a read returns the maker's display name through the
// product's lookup, called once per page with the distinct makers; no name is stored in the inbox;
// the ledger entry digests the maker and the amount; an amount is both parts or none, held in the table too.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { InboxItemInput, KernelContext } from "@infrabyx/contracts/kernel";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { InboxService } from "../inbox.js";

let db: TestDatabase;
let plain: InboxService;
let named: InboxService;
const lookups: string[][] = [];

const ctx = (id: string, roles: string[], tenantId = "tnt_a"): KernelContext =>
  withTenant(tenantId, roles, { principal: { id } });
const checker = ctx("usr_checker", ["ORG_MEMBER"]);
const raiser = ctx("usr_raiser", ["ORG_ADMIN"]);
const NAMES = new Map([
  ["usr_maker", "Rohan Verma"],
  ["usr_other", "Sunita Rao"],
]);

let n = 0;
async function raise(over: Partial<InboxItemInput> = {}, opts = {}): Promise<string> {
  n += 1;
  const { id } = await db.kernel.mutate(raiser, (tx) =>
    plain.raise(
      tx,
      {
        type: "approval",
        productModule: "lending",
        recordRef: `app_${n}`,
        title: `Sanction ${n}`,
        assignee: { kind: "role", id: "ORG_MEMBER" },
        deepLink: "/x",
        helpKey: "hlp.lending.item",
        ...over,
      },
      opts,
    ),
  );
  return id;
}
const listed = async (svc: InboxService, id: string) =>
  (await svc.list(checker, { productModule: "lending", limit: 500 })).find((i) => i.id === id)!;

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'FBX', 'A') on conflict do nothing",
  );
  plain = new InboxService({ kernel: db.kernel, audit: db.audit, product: "FBX" });
  named = new InboxService({
    kernel: db.kernel,
    audit: db.audit,
    product: "FBX",
    makerNames: async (c, ids) => {
      expect(c.principal.id).toBe("usr_checker");
      lookups.push([...ids]);
      return new Map(ids.flatMap((i) => (NAMES.has(i) ? [[i, NAMES.get(i)!] as const] : [])));
    },
  });
});
afterAll(async () => db?.end());

describe("@IPB-07-AT-10 inbox From and Amount (PR-FBX-994)", () => {
  it("reads the maker and the amount; the maker defaults to the excluded principal", async () => {
    const a = await raise(
      { amount: { minor: 75_000_000, currency: "INR" } },
      { excludePrincipal: "usr_maker" },
    );
    const b = await raise({ makerId: "usr_other", excludePrincipal: "usr_maker" });
    const c = await raise();
    expect((await listed(plain, a)).maker).toEqual({ id: "usr_maker", displayName: null });
    expect((await listed(plain, a)).amount).toEqual({ minor: 75_000_000, currency: "INR" });
    expect((await listed(plain, b)).maker).toEqual({ id: "usr_other", displayName: null });
    expect((await listed(plain, b)).amount).toBeNull();
    expect((await listed(plain, c)).maker).toBeNull();
    expect((await listed(plain, c)).amount).toBeNull();
  });

  it("names the makers through the product's lookup, once per page with the distinct ids", async () => {
    const a = await raise({ makerId: "usr_maker" });
    const b = await raise({ makerId: "usr_maker" });
    const c = await raise({ makerId: "usr_gone" });
    lookups.length = 0;
    const page = await named.list(checker, { productModule: "lending", limit: 500 });
    expect(lookups).toHaveLength(1);
    expect(new Set(lookups[0])).toEqual(new Set(["usr_maker", "usr_other", "usr_gone"]));
    expect(lookups[0]!.length).toBe(new Set(lookups[0]).size);
    const byId = new Map(page.map((i) => [i.id, i]));
    expect(byId.get(a)!.maker).toEqual({ id: "usr_maker", displayName: "Rohan Verma" });
    expect(byId.get(b)!.maker!.displayName).toBe("Rohan Verma");
    expect(byId.get(c)!.maker).toEqual({ id: "usr_gone", displayName: null });
  });

  it("stores no name, ledgers the item, and keeps amounts beyond 2^31", async () => {
    const id = await raise({
      makerId: "usr_maker",
      amount: { minor: 900_000_000_025, currency: "INR" },
    });
    const row = (
      await db.admin.query<Record<string, unknown>>(
        "select * from workflow.inbox_item where id = $1",
        [id],
      )
    ).rows[0]!;
    expect(row["maker_id"]).toBe("usr_maker");
    expect(JSON.stringify(row)).not.toContain("Rohan");
    expect((await listed(named, id)).amount).toEqual({ minor: 900_000_000_025, currency: "INR" });
    const ledger = await db.admin.query<{ after_digest: string | null }>(
      "select after_digest from audit.ledger where action = 'inbox.item.create' and resource_id = $1",
      [id],
    );
    expect(ledger.rows).toHaveLength(1);
    expect(ledger.rows[0]!.after_digest).toMatch(/^[0-9a-f]{64}$/);
  });

  it("refuses a bad amount before the insert, and the table holds the pair together", async () => {
    for (const amount of [
      { minor: -1, currency: "INR" },
      { minor: 1.5, currency: "INR" },
      { minor: Number.MAX_SAFE_INTEGER + 1, currency: "INR" },
      { minor: 100, currency: "inr" },
      { minor: 100, currency: "" },
    ])
      await expect(raise({ amount })).rejects.toThrow(RangeError);
    const id = await raise({ amount: { minor: 100, currency: "INR" } });
    await expect(
      db.admin.query("update workflow.inbox_item set amount_currency = null where id = $1", [id]),
    ).rejects.toThrow(/inbox_item_amount_pair/);
    await expect(
      db.admin.query("update workflow.inbox_item set amount_minor = -5 where id = $1", [id]),
    ).rejects.toThrow(/check/);
  });

  it("an escalation keeps the item's From and Amount", async () => {
    const id = await raise(
      { makerId: "usr_other", amount: { minor: 1_12_875_25, currency: "INR" } },
      { excludePrincipal: "usr_maker" },
    );
    await plain.escalate(raiser, id);
    const admin = ctx("usr_admin", ["ORG_ADMIN"]);
    const esc = (await plain.list(admin, { productModule: "lending", limit: 500 })).find(
      (i) => i.title === `Escalated: Sanction ${n}`,
    );
    expect(esc?.maker).toEqual({ id: "usr_other", displayName: null });
    expect(esc?.amount).toEqual({ minor: 1_12_875_25, currency: "INR" });
  });
});
