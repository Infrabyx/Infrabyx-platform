// The export snapshot (PL3 plan §7.2–7.3): one read-only kernel transaction in the tenant's context
// reads every mapped entity's columns (with their data class), rows and foreign keys, then counts
// each table again in the same REPEATABLE READ snapshot; any difference from the rows read fails the job (IPB-EXP-003), so the control
// totals in the manifest are reconciled to the live system at the snapshot instant.
// PR-FBX-913 (R1-D-435): an as-of instant before the snapshot cuts each dataset at its map `asOf`
// column (a dataset without one is refused, IPB-EXP-007); an incremental's window reads the rows
// whose column falls after `since` less the overlap. The audit trail is cut lane by lane at a
// position, never by time alone: a lane is a strict chain, so an archive holds a whole prefix of it
// (a cut) or the positions after the predecessor's head (a window), and its chains still verify.
import { IpbError } from "@infrabyx/contracts/errors";
import type { ExportMap } from "@infrabyx/contracts/export";
import type { KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import type { ColumnInfo, DatasetInput, Relationship } from "./archive.js";
import { assertExportable, assertOpenable } from "./maps.js";

/** An incremental's window (PR-FBX-913). */
export interface SnapshotWindow {
  /** The predecessor's as-of instant. */
  since: Date;
  /** Seconds before `since` the window also reads (rows written while the predecessor ran). */
  overlapSeconds: number;
  /** The predecessor's last audit position per lane (`{ "<lane>": <position> }`). */
  auditHeads: Readonly<Record<string, number>>;
}

export interface SnapshotOptions {
  /** The instant asked; absent, the snapshot's own time. A past instant cuts every dataset. */
  asOf?: Date;
  /** An incremental's window; absent, a full archive. */
  window?: SnapshotWindow;
  /** The one subject a product's own map is read for; every entity then names its column. */
  subject?: string;
}

export interface Snapshot {
  asOf: Date;
  /** When the snapshot transaction ran (equal to `asOf` unless an instant was asked). */
  snapshotAt: Date;
  /** The last audit position per lane in this archive (with the predecessor's, for a window). */
  auditHeads: Record<string, number>;
  ownerName: string;
  datasets: DatasetInput[];
  relationships: Relationship[];
}

const IDENT = /^[a-z][a-z0-9_]*$/;
const q = (s: string) => {
  if (!IDENT.test(s)) throw new Error(`invalid identifier ${s}`);
  return `"${s}"`;
};

async function columnsOf(tx: Tx, source: string): Promise<ColumnInfo[]> {
  const [schema, table] = source.split(".") as [string, string];
  const r = await tx.query<{
    name: string;
    type: string;
    nullable: string;
    comment: string | null;
  }>(
    `select c.column_name as name, c.data_type as type, c.is_nullable as nullable,
            col_description(format('%I.%I', c.table_schema, c.table_name)::regclass, c.ordinal_position) as comment
       from information_schema.columns c
      where c.table_schema = $1 and c.table_name = $2
      order by c.ordinal_position`,
    [schema, table],
  );
  return r.rows.map((c) => ({
    name: c.name,
    pgType: c.type,
    nullable: c.nullable === "YES",
    dataClass: /dataclass:([A-Z]+)/.exec(c.comment ?? "")?.[1] ?? "UNCLASSIFIED",
  }));
}

/**
 * The mapped tables whose rows the database may hide by branch from this transaction (PR-FBX-117,
 * R1-D-721). Such rows are missing without an error, and the count of the reconciliation misses them
 * too. A table counts when a policy for reading it, or a function that policy calls, asks for the
 * branch; for a view, the tables under it. Empty when the transaction sees every branch.
 */
async function hiddenByBranch(tx: Tx, sources: readonly string[]): Promise<string[]> {
  const r = await tx.query<{ source: string }>(
    `with recursive rel as (
         select s.source, to_regclass(s.source)::oid as id
           from unnest($1::text[]) as s(source)
       union
         select rel.source, d.refobjid
           from rel
           join pg_catalog.pg_rewrite w on w.ev_class = rel.id
           join pg_catalog.pg_depend d
             on d.classid = 'pg_catalog.pg_rewrite'::regclass and d.objid = w.oid
            and d.refclassid = 'pg_catalog.pg_class'::regclass and d.refobjid <> rel.id
     ), policy as (
       select rel.source, p.oid, pg_catalog.pg_get_expr(p.polqual, p.polrelid) as qual
         from rel
         join pg_catalog.pg_class c on c.oid = rel.id and c.relrowsecurity
         join pg_catalog.pg_policy p on p.polrelid = rel.id and p.polcmd in ('r', '*')
     )
     select distinct policy.source
       from policy
      where coalesce(current_setting('app.branch_scope', true), '') <> 'all'
        and (policy.qual ~ 'branch_allowed|app[.]branch_'
             or exists (
               select 1
                 from pg_catalog.pg_depend d
                 join pg_catalog.pg_proc f on f.oid = d.refobjid
                where d.classid = 'pg_catalog.pg_policy'::regclass and d.objid = policy.oid
                  and d.refclassid = 'pg_catalog.pg_proc'::regclass
                  and f.prosrc ~ 'branch_allowed|app[.]branch_'))
      order by 1`,
    [sources],
  );
  return r.rows.map((x) => x.source);
}

/** Every `standsFor` names a table that the entity's view reads (LDC-1002); a typing error is told. */
async function assertStandsFor(tx: Tx, map: ExportMap, entities: readonly string[]): Promise<void> {
  const named = entities.flatMap((n) => {
    const e = map.entities[n];
    return e?.standsFor ? [{ n, source: e.source, table: e.standsFor }] : [];
  });
  if (!named.length) return;
  const r = await tx.query<{ n: string }>(
    `with recursive named as (
       select * from jsonb_to_recordset($1::jsonb) as x(n text, source text, "table" text)
     ), rel as (
         select named.n, to_regclass(named.source)::oid as id from named
       union
         select rel.n, d.refobjid
           from rel
           join pg_catalog.pg_rewrite w on w.ev_class = rel.id
           join pg_catalog.pg_depend d
             on d.classid = 'pg_catalog.pg_rewrite'::regclass and d.objid = w.oid
            and d.refclassid = 'pg_catalog.pg_class'::regclass and d.refobjid <> rel.id
     )
     select named.n from named
       join rel on rel.n = named.n and rel.id = to_regclass(named."table")::oid
      where named.source <> named."table"`,
    [JSON.stringify(named)],
  );
  const found = new Set(r.rows.map((x) => x.n));
  for (const x of named)
    if (!found.has(x.n))
      throw new Error(`export map ${x.n}: ${x.source} is not a view that reads ${x.table}`);
}

/** Entities an export of `scope` covers (FULL_TENANT: all; DATASET: the listed ones; AUDIT_PACK). */
export function entitiesFor(map: ExportMap, scope: { type: string; ref: string | null }): string[] {
  const all = Object.keys(map.entities).sort();
  if (scope.type === "FULL_TENANT") return all;
  if (scope.type === "AUDIT_PACK")
    return all.filter((e) => map.entities[e]?.source === "audit.ledger");
  if (scope.type === "DATASET") {
    const want = (scope.ref ?? "")
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean);
    if (!want.length || want.some((w) => !map.entities[w]))
      throw new IpbError("IPB-EXP-002", { detail: "DATASET scope needs map entity names" });
    return [...new Set(want)].sort();
  }
  throw new IpbError("IPB-EXP-002", { meta: { scope: scope.type } });
}

const AUDIT_SOURCE = "audit.ledger";
/** A ledger entry's lane (none: lane 0) and its position in it (no lane: its seq), as the verifier. */
const LANE = "coalesce(t.lane, 0)";
const POS = "coalesce(t.lane_seq, t.seq)";

/** The rows one dataset of a snapshot reads: the `where` clause and its parameters. */
function datasetFilter(
  ctx: KernelContext,
  name: string,
  e: ExportMap["entities"][string],
  all: readonly ColumnInfo[],
  cut: Date | null,
  window: SnapshotWindow | undefined,
  subject: string | undefined,
): { sql: string; params: unknown[]; windowed: boolean } {
  const f = scopeFilter(ctx, name, e, all, cut, window, subject);
  if (!e.leaveOut) return f;
  // Rows a rule leaves out. A null is not a value of a rule, so such a row stays.
  const params = [...f.params];
  const rules = leaveOutRules(name, e, all, params).map((r) => `not (${r})`);
  return { ...f, sql: `${f.sql ? `${f.sql} and ` : "where "}${rules.join(" and ")}`, params };
}

/** The condition of each `leaveOut` rule (PR-LD-61); its values go onto `params`. */
function leaveOutRules(
  name: string,
  e: ExportMap["entities"][string],
  all: readonly ColumnInfo[],
  params: unknown[],
): string[] {
  return (e.leaveOut ?? []).map((r) => {
    if (!all.some((c) => c.name === r.column))
      throw new Error(`export map leaves out by ${name}.${r.column}, which does not exist`);
    if (r.set) return `t.${q(r.column)} is not null`;
    params.push(r.values);
    return `coalesce(t.${q(r.column)}::text = any($${params.length}::text[]), false)`;
  });
}

/** The rows of the scope asked for, before any rule leaves one out. */
function scopeFilter(
  ctx: KernelContext,
  name: string,
  e: ExportMap["entities"][string],
  all: readonly ColumnInfo[],
  cut: Date | null,
  window: SnapshotWindow | undefined,
  subject: string | undefined,
): { sql: string; params: unknown[]; windowed: boolean } {
  const params: unknown[] = [];
  const p = (v: unknown) => {
    params.push(v);
    return `$${params.length}`;
  };
  const parts: string[] = [];
  if (e.source === "tenancy.tenant") parts.push(`t.id = ${p(ctx.tenantId)}`);
  else if (all.some((c) => c.name === "tenant_id")) parts.push(`t.tenant_id = ${p(ctx.tenantId)}`);
  if (subject !== undefined) {
    // An entity without the column would carry every subject's rows.
    if (!e.subject) throw new Error(`export map entity ${name} names no subject column`);
    parts.push(`t.${q(e.subject.column)} = ${p(subject)}`);
  }
  if (e.source === AUDIT_SOURCE) {
    const tenant = parts.length ? "and l.tenant_id = t.tenant_id" : "";
    if (cut)
      parts.push(
        `${POS} < coalesce((select min(coalesce(l.lane_seq, l.seq)) from audit.ledger l
                             where coalesce(l.lane, 0) = ${LANE} ${tenant}
                               and l.occurred_at > ${p(cut)}), 9223372036854775807)`,
      );
    if (window)
      parts.push(
        `${POS} > coalesce((${p(JSON.stringify(window.auditHeads))}::jsonb ->> ${LANE}::text)::bigint, 0)`,
      );
    return { sql: parts.length ? `where ${parts.join(" and ")}` : "", params, windowed: false };
  }
  const column = e.asOf?.column;
  if (column && !all.some((c) => c.name === column))
    throw new Error(`export map asOf column ${name}.${column} does not exist in the database`);
  if (cut) {
    if (!column)
      throw new IpbError("IPB-EXP-007", {
        detail: `${name} changes in place and cannot be cut at a past instant`,
        meta: { dataset: name, reason: "export_as_of_not_cuttable" },
      });
    parts.push(`t.${q(column)} <= ${p(cut)}`);
  }
  let windowed = false;
  const changed = e.changedAt?.column;
  if (changed && !all.some((c) => c.name === changed))
    throw new Error(
      `export map changedAt column ${name}.${changed} does not exist in the database`,
    );
  if (window && changed) {
    const from = new Date(window.since.getTime() - window.overlapSeconds * 1000);
    // A row that does not say when it was changed may have been: it is carried each time.
    parts.push(`(t.${q(changed)} > ${p(from)} or t.${q(changed)} is null)`);
    windowed = true;
  }
  if (window && column) {
    const from = new Date(window.since.getTime() - window.overlapSeconds * 1000);
    parts.push(`t.${q(column)} > ${p(from)}`);
    windowed = true;
  }
  return { sql: parts.length ? `where ${parts.join(" and ")}` : "", params, windowed };
}

/** How many files the rows of these entities name, and their size where the map names its column. */
export async function countFiles(
  kernel: MutationKernel,
  ctx: KernelContext,
  map: ExportMap,
  entities: readonly string[],
  o: { subject?: string; asOf?: Date } = {},
): Promise<{ files: number; bytes: number | null; largest: number | null }> {
  return kernel.read(ctx, async (tx) => {
    let files = 0;
    let bytes: number | null = 0;
    let largest: number | null = 0;
    for (const name of entities) {
      const e = map.entities[name];
      if (!e?.attach) continue;
      const all = await columnsOf(tx, e.source);
      const size = e.attach.bytes;
      for (const c of [e.attach.key, ...(size ? [size] : [])])
        if (!all.some((x) => x.name === c))
          throw new Error(`export map attach column ${name}.${c} does not exist in the database`);
      const where = datasetFilter(ctx, name, e, all, o.asOf ?? null, undefined, o.subject);
      const [schema, table] = e.source.split(".") as [string, string];
      const n = size ? `t.${q(size)}` : "null::bigint";
      const r = await tx.query<{ files: number; known: number; bytes: string; largest: string }>(
        `select count(*)::int as files, count(${n})::int as known,
                coalesce(sum(${n}), 0)::text as bytes, coalesce(max(${n}), 0)::text as largest
           from ${q(schema)}.${q(table)} t
          ${where.sql ? `${where.sql} and` : "where"} coalesce(t.${q(e.attach.key)}::text, '') <> ''`,
        where.params,
      );
      const x = r.rows[0]!;
      files += x.files;
      // A size that one row lacks makes the sum too small, so none is told.
      const known = x.known === x.files;
      bytes = bytes === null || !known ? null : bytes + Number(x.bytes);
      largest = largest === null || !known ? null : Math.max(largest, Number(x.largest));
    }
    return { files, bytes, largest };
  });
}

export async function readSnapshot(
  kernel: MutationKernel,
  ctx: KernelContext,
  map: ExportMap,
  entities: readonly string[],
  o: SnapshotOptions = {},
): Promise<Snapshot> {
  return kernel.read(
    ctx,
    async (tx) => {
      const head = await tx.query<{ as_of: Date; owner: string | null }>(
        "select now() as as_of, (select name from tenancy.tenant where id = $1) as owner",
        [ctx.tenantId],
      );
      const snapshotAt = head.rows[0]?.as_of as Date;
      // An instant at or after the snapshot is the snapshot itself: nothing to cut.
      const cut = o.asOf && o.asOf.getTime() < snapshotAt.getTime() ? o.asOf : null;
      const datasets: DatasetInput[] = [];
      const filters = new Map<string, { sql: string; params: unknown[] }>();
      let auditHeads: Record<string, number> = { ...(o.window?.auditHeads ?? {}) };
      const hidden = await hiddenByBranch(tx, [
        ...new Set(entities.flatMap((n) => map.entities[n]?.source ?? [])),
      ]);
      if (hidden.length)
        throw new IpbError("IPB-EXP-003", {
          detail: "rows of a mapped table are hidden by branch from the export",
          meta: { reason: "export_rows_hidden", tables: hidden },
        });
      for (const name of entities) {
        const e = map.entities[name];
        if (!e) throw new Error(`entity ${name} is not in ${map.map_version}`);
        const all = await columnsOf(tx, e.source);
        assertExportable(name, e.fields, all);
        const columns = e.fields.map((f) => all.find((c) => c.name === f) as ColumnInfo);
        const where = datasetFilter(ctx, name, e, all, cut, o.window, o.subject);
        filters.set(name, where);
        const [schema, table] = e.source.split(".") as [string, string];
        // Sealed values and file columns come beside the fields, under names no field can have.
        const extra: Array<[string, string]> = [];
        const sealed = (e.opens ?? []).map((x, i) => {
          const c = assertOpenable(name, x, all);
          extra.push([x.column, `#s${i}`]);
          if (x.keyIdColumn) extra.push([x.keyIdColumn, `#k${i}`]);
          return { field: x.field, column: x.column, as: x.as, dataClass: c.dataClass };
        });
        if (e.attach) {
          extra.push([e.attach.key, "#file"]);
          if (e.attach.sha256) extra.push([e.attach.sha256, "#sha"]);
          if (e.attach.name) extra.push([e.attach.name, "#name"]);
        }
        const list = [
          ...e.fields.map((f) => `t.${q(f)}`),
          ...extra.map(([c, as]) => `t.${q(c)} as "${as}"`),
        ].join(", ");
        const r = await tx.query<Record<string, unknown>>(
          `select ${list} from ${q(schema)}.${q(table)} t ${where.sql}`,
          where.params,
        );
        let rows = r.rows;
        let cols = columns;
        // Rows that change in place can also go: every id there is now says which are still there.
        let ids: DatasetInput["ids"];
        if (e.changedAt && where.windowed) {
          const now = datasetFilter(ctx, name, e, all, cut, undefined, o.subject);
          const k = await tx.query<{ id: string }>(
            `select t.${q(e.id)}::text as id from ${q(schema)}.${q(table)} t ${now.sql}`,
            now.params,
          );
          ids = { column: e.id, values: k.rows.map((x) => x.id) };
        }
        // What the rules left out is counted, never named. A row counts for the first rule it meets.
        const leftOut: Array<{ rows: number; reason: string }> = [];
        if (e.leaveOut) {
          const scope = scopeFilter(ctx, name, e, all, cut, o.window, o.subject);
          const params = [...scope.params];
          const rules = leaveOutRules(name, e, all, params);
          const c = await tx.query<{ rule: number; n: number }>(
            `select x.rule, count(*)::int as n
               from (select case ${rules.map((x, i) => `when ${x} then ${i}`).join(" ")} end as rule
                       from ${q(schema)}.${q(table)} t ${scope.sql}) x
              where x.rule is not null group by 1`,
            params,
          );
          for (const [i, rule] of e.leaveOut.entries())
            leftOut.push({
              rows: c.rows.find((x) => x.rule === i)?.n ?? 0,
              reason: rule.reason,
            });
        }
        if (e.source === AUDIT_SOURCE) {
          // The chain hashes `seq` as a JSON number; keep it one in the archive.
          rows = rows.map((x) => ({ ...x, seq: Number(x.seq) }));
          cols = columns.map((c) => (c.name === "seq" ? { ...c, pgType: "integer" } : c));
          const h = await tx.query<{ lane: string; pos: string }>(
            `select ${LANE}::text as lane, max(${POS})::text as pos
               from ${q(schema)}.${q(table)} t ${where.sql} group by 1`,
            where.params,
          );
          for (const x of h.rows) auditHeads[x.lane] = Number(x.pos);
          auditHeads = Object.fromEntries(
            Object.entries(auditHeads).sort(([a], [b]) => Number(a) - Number(b)),
          );
        }
        datasets.push({
          name,
          source: e.source,
          columns: cols,
          rows,
          ...(sealed.length ? { sealed } : {}),
          ...(leftOut.length ? { leftOut } : {}),
          ...(ids ? { ids } : {}),
          ...(e.attach
            ? {
                files: rows
                  .filter((x) => typeof x["#file"] === "string" && x["#file"] !== "")
                  .map((x) => ({
                    recordId: String(x[e.id]),
                    key: x["#file"] as string,
                    sha256: typeof x["#sha"] === "string" ? x["#sha"].toLowerCase() : null,
                    name: typeof x["#name"] === "string" ? x["#name"] : null,
                  })),
              }
            : {}),
          ...(where.windowed
            ? {
                windowed: true,
                ...(e.reversalOf ? { reversalColumn: e.reversalOf.column } : {}),
              }
            : {}),
        });
      }
      // Foreign keys between exported columns become relationships.csv.
      const fk = await tx.query<{ ft: string; fc: string; tt: string; tc: string }>(
        `select c.conrelid::regclass::text as ft, a.attname as fc,
              c.confrelid::regclass::text as tt, af.attname as tc
         from pg_constraint c
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
         join pg_attribute af on af.attrelid = c.confrelid and af.attnum = c.confkey[1]
        where c.contype = 'f' and array_length(c.conkey, 1) = 1`,
      );
      const bySource = new Map<string, string[]>(
        entities.map((n) => [map.entities[n]?.source as string, [n]] as const),
      );
      // A view has no foreign key of its own: it is listed with those of the table it stands for.
      await assertStandsFor(tx, map, entities);
      for (const n of entities) {
        const table = map.entities[n]?.standsFor;
        if (table) bySource.set(table, [...(bySource.get(table) ?? []), n]);
      }
      const relationships: Relationship[] = [];
      for (const k of fk.rows) {
        for (const from of bySource.get(k.ft) ?? [])
          for (const to of bySource.get(k.tt) ?? [])
            if (
              map.entities[from]?.fields.includes(k.fc) &&
              map.entities[to]?.fields.includes(k.tc)
            )
              relationships.push({
                fromDataset: from,
                fromField: k.fc,
                toDataset: to,
                toField: k.tc,
              });
      }
      // Reconcile: each table counted again in the same transaction, under the same filter.
      for (const d of datasets) {
        const [schema, table] = d.source.split(".") as [string, string];
        const f = filters.get(d.name) as { sql: string; params: unknown[] };
        const c = await tx.query<{ n: number }>(
          `select count(*)::int as n from ${q(schema)}.${q(table)} t ${f.sql}`,
          f.params,
        );
        if ((c.rows[0]?.n ?? -1) !== d.rows.length)
          throw new IpbError("IPB-EXP-003", {
            meta: { dataset: d.name, reason: "export_control_total_mismatch" },
          });
      }
      return {
        asOf: cut ?? snapshotAt,
        snapshotAt,
        auditHeads,
        ownerName: head.rows[0]?.owner ?? ctx.tenantId,
        datasets,
        relationships,
      };
    },
    { snapshot: true },
  );
}
