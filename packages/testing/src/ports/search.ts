// The SEARCH and VECTOR contract cases (LawDocs PR-LD-08; R1-D-604), for every adapter. An engine that
// shows a write only after a moment is given `settle`.
import { expect } from "vitest";
import type { SearchDoc, SearchPort, VectorPort } from "@infrabyx/contracts/ports";
import type { ContractCase } from "../contract.js";

export { FakeSearch, FakeVector } from "@infrabyx/fakes";

export interface SearchContractOptions {
  /** Two tenants the adapter may write in. */
  tenants: readonly [string, string];
  settle?: () => Promise<void>;
}

let run = 0;
const fresh = (what: string) => `c${String(process.pid)}_${what}_${String(++run)}`;

export function searchContractCases(o: SearchContractOptions): Array<ContractCase<SearchPort>> {
  const [a, b] = o.tenants;
  const settle = o.settle ?? (async () => undefined);
  const ids = async (p: SearchPort, c: string, q: string, over: object = {}, tenantId = a) =>
    (await p.search(c, { tenantId, q, ...over })).hits.map((h) => h.id).sort();
  const fill = async (p: SearchPort, c: string, docs: SearchDoc[], tenantId = a) => {
    await p.bulkIndex(c, docs, { tenantId });
    await settle();
  };
  return [
    {
      name: "finds words, beginnings of words and phrases, in the tenant only",
      method: "search",
      async run(p) {
        const c = fresh("words");
        await fill(p, c, [
          { id: "lease", title: "Lease agreement", text: "The tenant pays rent each month." },
          { id: "loan", title: "Loan agreements", text: "Each payment is due; the month ends." },
        ]);
        await fill(p, c, [{ id: "theirs", text: "Lease agreement of another customer" }], b);
        expect(await ids(p, c, "agreement")).toEqual(["lease", "loan"]);
        expect(await ids(p, c, "LEASE rent")).toEqual(["lease"]);
        expect(await ids(p, c, '"each month"')).toEqual(["lease"]);
        expect(await ids(p, c, "each month")).toEqual(["lease", "loan"]);
        expect(await ids(p, c, "lease", {}, b)).toEqual(["theirs"]);
        expect(await ids(p, c, "nowhere")).toEqual([]);
        expect(await ids(p, c, "?!")).toEqual([]);
        expect(await ids(p, c, "' | 'x':* & !")).toEqual([]);
      },
    },
    {
      name: "finds words of Indian languages whole, in either spelling and with either digits",
      method: "search",
      async run(p) {
        const c = fresh("indic");
        await fill(p, c, [
          { id: "hi", text: "यह किराया समझौता हिन्दी में है, धारा १३८ के अधीन।" },
          { id: "ta", text: "இந்த வாடகை ஒப்பந்தம் தமிழில் உள்ளது" },
          { id: "bn", text: "এই ভাড়া চুক্তি বাংলায় লেখা" },
          { id: "ur", text: "یہ کرایہ نامہ اردو میں ہے" },
        ]);
        expect(await ids(p, c, "किराया")).toEqual(["hi"]);
        expect(await ids(p, c, "हिंदी")).toEqual(["hi"]);
        expect(await ids(p, c, "धारा 138")).toEqual(["hi"]);
        expect(await ids(p, c, '"वाडकै"')).toEqual([]);
        expect(await ids(p, c, "ஒப்பந்தம்")).toEqual(["ta"]);
        expect(await ids(p, c, "চুক্তি")).toEqual(["bn"]);
        expect(await ids(p, c, "کرایہ")).toEqual(["ur"]);
        // The first two letters without their signs are another word.
        expect(await ids(p, c, "कर")).toEqual([]);
      },
    },
    {
      name: "a document with an access list is found only by a caller who has one of its marks",
      method: "search",
      async run(p) {
        const c = fresh("access");
        await fill(p, c, [
          { id: "open", title: "Board note", text: "x" },
          { id: "deal", title: "Board deal", text: "x", access: ["team:deals"] },
          { id: "nobody", title: "Board sealed", text: "x", access: [] },
        ]);
        expect(await ids(p, c, "board")).toEqual(["open"]);
        expect(await ids(p, c, "board", { access: ["team:hr"] })).toEqual(["open"]);
        expect(await ids(p, c, "board", { access: ["team:hr", "team:deals"] })).toEqual([
          "deal",
          "open",
        ]);
        const some = await p.suggest(c, "boa", { tenantId: a });
        expect(some.map((h) => h.id)).toEqual(["open"]);
        expect((await p.search(c, { tenantId: a })).hits.map((h) => h.id)).toEqual(["open"]);
      },
    },
    {
      name: "filters, limits by date, sorts and gives each document once over the pages",
      method: "search",
      async run(p) {
        const c = fresh("pages");
        const docs = Array.from({ length: 7 }, (_, i) => ({
          id: `d${String(i)}`,
          text: "deed",
          attributes: { status: i % 2 ? "signed" : "draft" },
          at: `2026-01-0${String(1 + Math.floor(i / 2))}T00:00:00Z`,
        }));
        await fill(p, c, docs);
        for (const over of [{ q: "deed" }, { sort: "newest" as const }]) {
          const seen: string[] = [];
          let cursor: string | undefined;
          do {
            const r = await p.search(c, { tenantId: a, limit: 3, cursor, ...over });
            seen.push(...r.hits.map((h) => h.id));
            cursor = r.next;
          } while (cursor);
          expect([...seen].sort()).toEqual(docs.map((d) => d.id));
        }
        const newest = await p.search(c, { tenantId: a, limit: 1 });
        expect(newest.hits[0]?.id).toBe("d6");
        expect(await ids(p, c, "deed", { filters: { status: "signed" } })).toEqual([
          "d1",
          "d3",
          "d5",
        ]);
        expect(await ids(p, c, "deed", { filters: { status: ["signed", "draft"] } })).toHaveLength(
          7,
        );
        expect(await ids(p, c, "deed", { filters: { other: "x" } })).toEqual([]);
        expect(
          await ids(p, c, "deed", { from: "2026-01-02T00:00:00Z", to: "2026-01-03T00:00:00Z" }),
        ).toEqual(["d2", "d3"]);
        await expect(
          p.search(c, { tenantId: a, q: "deed", cursor: "not-a-cursor" }),
        ).rejects.toMatchObject({ code: "IPB-PORT-001" });
      },
    },
    {
      name: "replaces and removes a document, in its own tenant only",
      method: "delete",
      async run(p) {
        const c = fresh("remove");
        await fill(p, c, [{ id: "one", text: "first" }]);
        await fill(p, c, [{ id: "one", text: "first" }], b);
        await fill(p, c, [{ id: "one", text: "second" }]);
        expect(await ids(p, c, "first")).toEqual([]);
        expect(await ids(p, c, "second")).toEqual(["one"]);
        expect(await p.delete(c, ["one", "never"], { tenantId: a })).toBe(1);
        await settle();
        expect(await ids(p, c, "second")).toEqual([]);
        expect(await ids(p, c, "first", {}, b)).toEqual(["one"]);
      },
    },
    {
      name: "a rebuild drops what the source lost and brings back nothing removed meanwhile",
      method: "reindex",
      async run(p) {
        const c = fresh("rebuild");
        const call = { tenantId: a };
        await fill(p, c, [
          { id: "gone", text: "old" },
          { id: "erased", text: "old" },
          { id: "kept", text: "old" },
          { id: "changed", text: "old" },
        ]);
        async function* source(): AsyncGenerator<SearchDoc> {
          yield { id: "kept", text: "new" };
          // Read from the records before these two changes, and given to the index after them.
          const stale = [
            { id: "erased", text: "stale" },
            { id: "changed", text: "stale" },
          ];
          await p.delete(c, "erased", call);
          await p.index(c, { id: "changed", text: "newest" }, call);
          await p.index(c, { id: "added", text: "newest" }, call);
          await settle();
          yield* stale;
        }
        expect(await p.reindex(c, source(), call)).toEqual({ indexed: 1, removed: 1 });
        await settle();
        const all = await p.search(c, { tenantId: a });
        expect(all.hits.map((h) => h.id).sort()).toEqual(["added", "changed", "kept"]);
        expect(await ids(p, c, "stale")).toEqual([]);
        expect(await ids(p, c, "newest")).toEqual(["added", "changed"]);
        const failing = (function* (): Generator<SearchDoc> {
          yield { id: "kept", text: "newer" };
          throw new Error("the source failed");
        })();
        await expect(p.reindex(c, failing, call)).rejects.toThrow("the source failed");
        await settle();
        expect((await p.search(c, { tenantId: a })).hits).toHaveLength(3);
      },
    },
    {
      name: "refuses REGULATED text and a malformed document",
      method: "index",
      async run(p) {
        const c = fresh("refuse");
        await expect(
          p.index(c, { id: "x", text: "x" }, { tenantId: a, dataClass: "REGULATED" }),
        ).rejects.toMatchObject({ code: "IPB-PORT-003" });
        await expect(p.index(c, { id: "a b", text: "x" }, { tenantId: a })).rejects.toThrow();
        expect((await p.search(c, { tenantId: a })).hits).toEqual([]);
      },
    },
  ];
}

export function vectorContractCases(o: SearchContractOptions): Array<ContractCase<VectorPort>> {
  const [a, b] = o.tenants;
  const settle = o.settle ?? (async () => undefined);
  return [
    {
      name: "answers the nearest of the tenant's own vectors, by filter, until they are removed",
      method: "query",
      async run(p) {
        const c = fresh("vec");
        const make = { name: c, dims: 3, metric: "cosine" as const };
        await p.createCollection(make, { tenantId: a });
        await p.createCollection(make, { tenantId: a });
        await p.createCollection(make, { tenantId: b });
        await p.upsert(
          c,
          [
            { id: "x", values: [1, 0, 0], attributes: { kind: "deed" } },
            { id: "y", values: [0, 1, 0] },
            { id: "xy", values: [1, 0.2, 0] },
          ],
          { tenantId: a },
        );
        await p.upsert(c, [{ id: "theirs", values: [1, 0, 0] }], { tenantId: b });
        await settle();
        const near = await p.query(c, [1, 0, 0], 2, { tenantId: a });
        expect(near.map((m) => m.id)).toEqual(["x", "xy"]);
        expect(near[0]!.score).toBeGreaterThan(near[1]!.score);
        const deeds = await p.query(c, [0, 1, 0], 5, { tenantId: a, filters: { kind: "deed" } });
        expect(deeds.map((m) => m.id)).toEqual(["x"]);
        expect(await p.delete(c, ["x", "never"], { tenantId: a })).toBe(1);
        await settle();
        expect((await p.query(c, [1, 0, 0], 5, { tenantId: a })).map((m) => m.id)).toEqual([
          "xy",
          "y",
        ]);
        expect(await p.query(c, [1, 0, 0], 5, { tenantId: b })).toHaveLength(1);
      },
    },
    {
      name: "refuses a vector of another size and another collection under the same name",
      method: "createCollection",
      async run(p) {
        const c = fresh("size");
        const call = { tenantId: a };
        await p.createCollection({ name: c, dims: 2, metric: "cosine" }, call);
        await expect(
          p.createCollection({ name: c, dims: 3, metric: "cosine" }, call),
        ).rejects.toMatchObject({ code: "IPB-PORT-004" });
        await expect(p.upsert(c, [{ id: "x", values: [1, 2, 3] }], call)).rejects.toThrow();
        await expect(p.query(c, [1, 2, 3], 1, call)).rejects.toThrow();
      },
    },
  ];
}
