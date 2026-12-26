// The tables of a whole workspace (PR-LD-20; docs/phases/R1-deletion-plan.md, approved 24 Dec 2026;
// R1-D-674). Every package and every product names its tables in a migration
// (`tenancy.erasure_covers`, tenancy/0054). Here they are compared with what the database has, brought
// into an order in which rows can go, counted and erased. The database deletes; this only asks it to.
import type { ErasureHandler, ErasurePlace } from "@infrabyx/contracts";
import type { Tx } from "@infrabyx/contracts/kernel";
import { ConflictError } from "../errors.js";

interface Named {
  name: string;
  does: "erase" | "strip" | "stay" | "shared";
  why: string | null;
  keep_if: string | null;
}
/** Where the rows are counted that an erased table keeps for a reason. */
const KEPT = ":kept";
/** Goes last: it marks the workspace as erased. */
const LAST = "tenancy.tenant";

const TABLES = `select n.nspname || '.' || c.relname as name
    from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('r', 'p', 'm', 'f') and not c.relispartition
     and n.nspname !~ '^pg_' and n.nspname <> 'information_schema'
     and not exists (select 1 from pg_catalog.pg_depend d where d.classid = 'pg_catalog.pg_class'::regclass
                      and d.objid = c.oid and d.deptype = 'e')
   order by 1`;
// A key that only one partition has is one of its table. A partition is not named: its table is.
const POINTS = `select n.nspname || '.' || c.relname as child, m.nspname || '.' || p.relname as parent,
         k.confdeltype not in ('n', 'd') as holds,
         k.confdeltype in ('c', 'n', 'd') and not exists (select 1 from pg_catalog.pg_trigger g
           where g.tgrelid = k.conrelid and g.tgname = 'workspace_erasure_other' and g.tgenabled in ('O', 'A')) as open
    from pg_catalog.pg_constraint k
    join pg_catalog.pg_class c on c.oid = coalesce(pg_catalog.pg_partition_root(k.conrelid), k.conrelid)
    join pg_catalog.pg_namespace n on n.oid = c.relnamespace
    join pg_catalog.pg_class p on p.oid = coalesce(pg_catalog.pg_partition_root(k.confrelid), k.confrelid)
    join pg_catalog.pg_namespace m on m.oid = p.relnamespace
   where k.contype = 'f' and k.conparentid = 0 and c.oid <> p.oid`;

const few = (names: readonly string[]) =>
  names.slice(0, 10).join(", ") + (names.length > 10 ? ` and ${names.length - 10} more` : "");

/** What is named, for every table the database has; it throws when one is not named. */
async function named(tx: Tx): Promise<Map<string, Named>> {
  const rows = (
    await tx.query<Named>(
      "select name, does, why, keep_if from tenancy.erasure_table order by name",
    )
  ).rows;
  const by = new Map(rows.map((r) => [r.name, r]));
  const there = (await tx.query<{ name: string }>(TABLES)).rows.map((r) => r.name);
  const out = new Map<string, Named>();
  const nobody: string[] = [];
  for (const name of there) {
    const n = by.get(name) ?? by.get(`${name.slice(0, name.indexOf("."))}.*`);
    if (n) out.set(name, { ...n, name });
    else nobody.push(name);
  }
  if (nobody.length)
    throw new ConflictError(
      `nobody says what an erased workspace leaves in ${few(nobody)}: name them with tenancy.erasure_covers`,
    );
  return out;
}

/** The tables whose rows go, each before the ones it points to. */
async function inOrder(tx: Tx, all: ReadonlyMap<string, Named>): Promise<string[]> {
  const goes = (t: string) => all.get(t)?.does === "erase";
  const points = (
    await tx.query<{ child: string; parent: string; holds: boolean; open: boolean }>(POINTS)
  ).rows.filter((p) => goes(p.parent));
  // A kept row would hold its parent for ever, or go with it (`on delete cascade`): the parent needs a
  // rule of its own for the rows that stay.
  const stays = points.filter(
    (p) => !goes(p.child) || (p.holds && all.get(p.child)!.keep_if && !all.get(p.parent)!.keep_if),
  );
  if (stays.length)
    throw new ConflictError(
      `rows that stay point to rows that go: ${few(stays.map((p) => `${p.child} to ${p.parent}`))}`,
    );
  // A foreign key that came after the table was named: the row of another workspace is not guarded.
  const open = points.filter((p) => p.open);
  if (open.length)
    throw new ConflictError(
      `a foreign key is newer than its table's name: name ${few(open.map((p) => p.child))} again with tenancy.erasure_covers`,
    );
  const left = new Set([...all.keys()].filter(goes));
  const order: string[] = [];
  while (left.size) {
    const next = [...left].filter((t) => !points.some((p) => p.parent === t && left.has(p.child)));
    if (!next.length)
      throw new ConflictError(`tables point to each other in a circle: ${few([...left])}`);
    for (const t of next) left.delete(t);
    order.push(...next);
  }
  const strips = [...all.values()].filter((t) => t.does === "strip" && t.name !== LAST);
  return [...strips.map((t) => t.name), ...order, ...(all.has(LAST) ? [LAST] : [])];
}

const countOf = async (tx: Tx, table: string): Promise<{ todo: number; kept: number }> => {
  const r = (
    await tx.query<{ todo: string; kept: string }>("select * from tenancy.erasure_count($1)", [
      table,
    ])
  ).rows[0]!;
  return { todo: Number(r.todo), kept: Number(r.kept) };
};

async function places(tx: Tx): Promise<ErasurePlace[]> {
  const all = await named(tx);
  const out: ErasurePlace[] = [];
  for (const place of await inOrder(tx, all)) {
    const n = all.get(place)!;
    const { todo, kept } = await countOf(tx, place);
    out.push({ place, does: "erase", count: todo });
    if (n.keep_if) out.push({ place: `${place}${KEPT}`, does: "stay", count: kept, why: n.why! });
  }
  for (const n of all.values())
    if (n.does === "stay" || n.does === "shared")
      out.push({ place: n.name, does: "stay", count: null, why: n.why! });
  return out;
}

/**
 * The handler for the tables of a workspace. It closes the workspace too: from then on the kernel
 * refuses everybody in it. Use it through `workspaceErasure` of `@infrabyx/connectors`, which adds the
 * files, the search entries, the accounts and what your product keeps elsewhere.
 */
export const workspaceTables: ErasureHandler = {
  plan: (tx) => places(tx),
  async close(tx, w) {
    await tx.query(
      `insert into tenancy.workspace_closure (tenant_id, erasure_id) values ($1, $2)
       on conflict (tenant_id, erasure_id) do update set opened_at = null`,
      [w.tenantId, w.id],
    );
  },
  async reopen(tx, w) {
    await tx.query(
      `update tenancy.workspace_closure set opened_at = clock_timestamp()
        where tenant_id = $1 and erasure_id = $2 and opened_at is null`,
      [w.tenantId, w.id],
    );
  },
  async eraseBatch(tx, w) {
    const r = await tx.query<{ n: string }>("select tenancy.erasure_rows($1, $2, $3) as n", [
      w.id,
      w.place,
      w.size,
    ]);
    const erased = Number(r.rows[0]!.n);
    // A table that points to itself gives its rows level by level, so a small batch is not yet the last.
    const last = erased < w.size && (await countOf(tx, w.place)).todo === 0;
    return { erased, finished: erased === 0 || last };
  },
  remaining: (tx) => places(tx),
};
