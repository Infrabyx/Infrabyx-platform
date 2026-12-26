// PR-LD-20 (R1-D-674; docs/phases/R1-deletion-plan.md; @IPB-02-AT-12 @IPB-02-AT-13): a whole workspace,
// erased by `Erasures` on PostgreSQL: its files, search entries, customers' accounts, what the product
// keeps elsewhere, and its rows. Every table is tested in `packages/testing`; S3 in the contract tests.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { ErasureHandler } from "@infrabyx/contracts";
import type { SearchPort } from "@infrabyx/contracts/ports";
import type { Tx } from "@infrabyx/contracts/kernel";
import { MemoryStorage } from "@infrabyx/testing";
import type { AccountErasureIdp } from "../identity/account-erasure.js";
import { workspaceErasure, type WorkspaceErasureOptions } from "../storage/workspace-erasure.js";
import { erasureBench } from "./erasures.js";

const NONE = { none: "this product has nothing of the kind" };
let b: Awaited<ReturnType<typeof erasureBench>>;
let storage: MemoryStorage;
let eraseError: (key: string) => "copy_pending" | undefined;
/** Accounts at the provider: id to enabled. */
let accounts: Map<string, boolean>;
let calls: string[];
let entries: Map<string, string[]>;
let cache: number;
/** A file that a kept row points to. */
let needed: string;

const idp: AccountErasureIdp = {
  account: async (_t, u) =>
    accounts.has(u) ? { enabled: accounts.get(u)!, createdAt: new Date() } : undefined,
  disable: async (_t, u) => void (calls.push(`disable ${u}`), accounts.set(u, false)),
  remove: async (_t, u) => void (calls.push(`remove ${u}`), accounts.delete(u)),
  endSession: async () => undefined,
  untouched: async () => false,
};
const next = async (tx: Tx, after: string | null, limit: number) =>
  (
    await tx.query<{ id: string }>(
      "select id from shop.customer where id > $1 order by id limit $2",
      [after ?? "", limit],
    )
  ).rows.map((r) => r.id);
const own: ErasureHandler = {
  plan: async () => [{ place: "shop.cache", does: "erase", count: cache }],
  close: async () => undefined,
  reopen: async () => undefined,
  eraseBatch: async () => {
    const erased = cache;
    cache = 0;
    return { erased, finished: true };
  },
  remaining: async () => [{ place: "shop.cache", does: "erase", count: cache }],
};
const options = (o: Partial<WorkspaceErasureOptions> = {}): WorkspaceErasureOptions => ({
  storage: { port: storage, keeps: async (_tx, keys) => keys.filter((k) => k === needed) },
  search: {
    port: {
      reindex: async (c, _none, call) => {
        const k = `${call.tenantId}:${c}`;
        const removed = entries.get(k)?.length ?? 0;
        entries.delete(k);
        return { indexed: 0, removed };
      },
    } as Pick<SearchPort, "reindex">,
    collections: ["orders"],
    count: async (t, c) => entries.get(`${t}:${c}`)?.length ?? 0,
  },
  accounts: { idp, next },
  own,
  ...o,
});
const file = (tenant: string, name: string) =>
  `tenant/${tenant}/docs/01JAAAAAAAAAAAAAAAAAAAA${name.toUpperCase()}`;
const put = (key: string) =>
  storage.put(key, new TextEncoder().encode("x"), {
    bucketClass: "DOCUMENTS",
    contentType: "text/plain",
  } as never);
const customer = async (id: string) => {
  accounts.set(id, true);
  await b.db.admin.query("insert into shop.customer (tenant_id, id) values ($1, $2)", [b.A, id]);
};
const rounds = async (n: number) => {
  for (let i = 0; i < n; i++) await b.run();
};

describe("a whole workspace @IPB-02-AT-12 @IPB-02-AT-13", () => {
  beforeAll(async () => {
    b = await erasureBench();
    await b.db.admin.query(`
      create schema shop;
      create table shop.customer (tenant_id text not null, id text primary key);
      alter table shop.customer enable row level security;
      alter table shop.customer force row level security;
      create policy customer_tenant on shop.customer for all
        using (tenant_id = current_setting('app.tenant_id', true));
      grant usage on schema shop to app_rw;
      grant select, insert on shop.customer to app_rw;
      select tenancy.erasure_covers('erase', array['shop.customer']);`);
  }, 180_000);
  afterAll(() => b?.db.end());
  beforeEach(() => {
    eraseError = () => undefined;
    storage = new MemoryStorage(() => new Date(), {
      erasure: true,
      eraseError: (k: string) => eraseError(k),
    } as never);
    [accounts, calls, entries, cache] = [new Map(), [], new Map(), 3];
  });

  it("needs every part named, with a reason where there is nothing", () => {
    for (const k of ["storage", "search", "accounts", "own"] as const) {
      expect(() => workspaceErasure(options({ [k]: undefined }))).toThrow(k);
      expect(() => workspaceErasure(options({ [k]: { none: " " } }))).toThrow(k);
      expect(() => workspaceErasure(options({ [k]: NONE }))).not.toThrow();
    }
    expect(() =>
      workspaceErasure(options({ storage: { port: {}, keeps: async () => [] } as never })),
    ).toThrow("cannot erase");
  });

  it("erases files, entries, accounts and the product's places, and nothing of another one", async () => {
    b.use({ workspace: workspaceErasure(options()) });
    for (let i = 0; i < 45; i++) await put(file(b.A, `f${String(i).padStart(2, "0")}`));
    await put(file(b.B, "zzz"));
    for (let i = 0; i < 25; i++) await customer(`c${String(i).padStart(2, "0")}`);
    entries.set(`${b.A}:orders`, ["1", "2"]).set(`${b.B}:orders`, ["3"]);
    // One lock has a date and one file waits for the store.
    const [locked, slow] = [file(b.A, "f07"), file(b.A, "f30")];
    needed = file(b.A, "f41");
    storage.objects.get(locked)!.retainUntil = new Date(Date.now() + 9e10);
    eraseError = (k) => (k === slow ? "copy_pending" : undefined);

    const x = await b.closedWorkspace();
    expect((await b.state(x)).plan).toEqual(
      expect.arrayContaining([
        { place: "storage:files", does: "erase", count: 45 },
        { place: "search:orders", does: "erase", count: 2 },
        { place: "identity:account", does: "erase", count: 25 },
        { place: "shop.cache", does: "erase", count: 3 },
        { place: "shop.customer", does: "erase", count: 25 },
      ]),
    );
    await b.started(x);
    await expect(rounds(3)).rejects.toThrow("storage:files cannot be erased yet: 1 copy_pending");
    // The file that waits holds up what comes after it: no row goes before its file.
    expect(await b.state(x)).toMatchObject({ state: "held", report: null });
    expect(accounts.size).toBe(25);
    expect([...storage.objects.keys()].sort()).toEqual(
      [locked, slow, needed, file(b.B, "zzz")].sort(),
    );

    eraseError = () => undefined;
    await b.db.admin.query(`
      alter table connectors.workspace_erasure_part disable trigger user;
      update connectors.workspace_erasure_part set paused_at = paused_at - interval '61 minutes';
      alter table connectors.workspace_erasure_part enable trigger user;`);
    await rounds(6);
    const end = await b.state(x);
    expect(end.state).toBe("done");
    expect(b.places(end.report)).toMatchObject({
      "storage:files": [43, 0],
      "storage:kept": [0, 2],
      "search:orders": [2, 0],
      "identity:account": [25, 0],
      "shop.cache": [3, 0],
      "shop.customer": [25, 0],
    });
    expect([...storage.objects.keys()].sort()).toEqual([locked, needed, file(b.B, "zzz")].sort());
    expect(entries.get(`${b.B}:orders`)).toEqual(["3"]);
    expect(calls.slice(0, 2)).toEqual(["disable c00", "remove c00"]);

    // A restore brings the rows back, and a provider that was restored too brings an account back.
    await customer("c03");
    await put(file(b.A, "f01"));
    await b.restored(x);
    await rounds(6);
    expect(accounts.size).toBe(0);
    expect(storage.objects.has(file(b.A, "f01"))).toBe(false);
    expect((await b.db.admin.query("select 1 from shop.customer")).rows).toEqual([]);
    await b.settled();
  }, 120_000);

  it("is written by a batch only", async () => {
    await expect(
      b.db.kernel.mutate(b.service(b.B), (tx) =>
        tx.query(
          `insert into connectors.workspace_erasure_part (tenant_id, erasure_id, place)
           values ($1, 'ers_01JAAAAAAAAAAAAAAAAAAAAAAA', 'storage:files')`,
          [b.B],
        ),
      ),
    ).rejects.toMatchObject({ code: "42501" });
  });
});
