// What a database holds, as counts and hashes (common part C2; docs/phases/R1-restore-and-crowd-plan.md;
// R1-D-728): two fingerprints are equal when every table has the same rows and the schema is the same
// (columns, constraints, indexes, triggers, functions, row-level security, rights). It holds names, counts
// and hashes, and no value of a row.
import { sha256Hex as sha } from "@infrabyx/crypto";
import type { ClientBase } from "pg";

export interface DatabaseFingerprint {
  format: 1;
  takenAt: string;
  /** The major version of the server: two versions may write the same function in two ways. */
  server: number;
  tables: { name: string; rows: number; hash: string }[];
  sequences: { name: string; value: string | null }[];
  objects: { kind: string; name: string; hash: string }[];
}

export type DifferenceKind =
  | "table_missing"
  | "table_extra"
  | "rows"
  | "content"
  | "sequence"
  | "object_missing"
  | "object_extra"
  | "object";

export interface Difference {
  kind: DifferenceKind;
  /** A table, a sequence, or the kind and name of an object. */
  what: string;
  source?: string | number | null;
  restored?: string | number | null;
}

/** Schemas of the server itself, and of a session. */
const USER_SCHEMA = "n.nspname !~ '^pg_' and n.nspname <> 'information_schema'";
/** What an extension brought belongs to the extension; its version is compared instead. */
const own = (catalog: string, oid: string) =>
  `not exists (select 1 from pg_depend x where x.classid = '${catalog}'::regclass and x.objid = ${oid} and x.deptype = 'e')`;
const rights = (acl: string, kind: string, owner: string) =>
  `(select string_agg(coalesce(gr.rolname, 'public') || ':' || a.privilege_type || case when a.is_grantable then '*' else '' end,
                      ',' order by coalesce(gr.rolname, 'public'), a.privilege_type, a.is_grantable)
      from aclexplode(coalesce(${acl}, acldefault('${kind}', ${owner}))) a left join pg_roles gr on gr.oid = a.grantee)`;

const OBJECTS = `
  select 'table' as kind, c.oid::regclass::text as name,
         concat_ws('|', c.relkind, pg_get_userbyid(c.relowner), c.relrowsecurity, c.relforcerowsecurity, c.reloptions::text,
                   ${rights("c.relacl", "r", "c.relowner")},
                   case when c.relkind in ('v', 'm') then pg_get_viewdef(c.oid) end) as def
    from pg_class c join pg_namespace n on n.oid = c.relnamespace
   where c.relkind in ('r', 'p', 'v', 'm', 'f') and ${USER_SCHEMA} and ${own("pg_class", "c.oid")}
  union all
  select 'column', a.attrelid::regclass::text || '.' || a.attname,
         concat_ws('|', row_number() over (partition by a.attrelid order by a.attnum), format_type(a.atttypid, a.atttypmod),
                   a.attnotnull, a.attidentity, a.attgenerated, pg_get_expr(d.adbin, d.adrelid), a.attacl::text)
    from pg_attribute a join pg_class c on c.oid = a.attrelid join pg_namespace n on n.oid = c.relnamespace
    left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
   where a.attnum > 0 and not a.attisdropped and c.relkind in ('r', 'p', 'v', 'm', 'f') and ${USER_SCHEMA}
     and ${own("pg_class", "c.oid")}
  union all
  select 'constraint', coalesce(nullif(k.conrelid, 0)::regclass::text, k.contypid::regtype::text) || '.' || k.conname,
         concat_ws('|', pg_get_constraintdef(k.oid), k.convalidated)
    from pg_constraint k join pg_namespace n on n.oid = k.connamespace
   where ${USER_SCHEMA} and ${own("pg_constraint", "k.oid")} and k.contype <> 'n'
  union all
  select 'index', i.indexrelid::regclass::text, concat_ws('|', pg_get_indexdef(i.indexrelid), i.indisvalid)
    from pg_index i join pg_class c on c.oid = i.indexrelid join pg_namespace n on n.oid = c.relnamespace
   where ${USER_SCHEMA} and ${own("pg_class", "i.indrelid")}
  union all
  select 'trigger', t.tgrelid::regclass::text || '.' || t.tgname, concat_ws('|', pg_get_triggerdef(t.oid), t.tgenabled)
    from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
   where not t.tgisinternal and ${USER_SCHEMA}
  union all
  select 'policy', p.polrelid::regclass::text || '.' || p.polname,
         concat_ws('|', p.polcmd, p.polpermissive,
                   (select string_agg(coalesce(r.rolname, 'public'), ',' order by r.rolname)
                      from unnest(p.polroles) o(id) left join pg_roles r on r.oid = o.id),
                   pg_get_expr(p.polqual, p.polrelid), '/', pg_get_expr(p.polwithcheck, p.polrelid))
    from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
   where ${USER_SCHEMA}
  union all
  select 'function', f.oid::regprocedure::text,
         concat_ws('|', pg_get_functiondef(f.oid), pg_get_userbyid(f.proowner), ${rights("f.proacl", "f", "f.proowner")})
    from pg_proc f join pg_namespace n on n.oid = f.pronamespace
   where f.prokind in ('f', 'p') and ${USER_SCHEMA} and ${own("pg_proc", "f.oid")}
  union all
  select 'type', y.oid::regtype::text,
         concat_ws('|', y.typtype, pg_get_userbyid(y.typowner), (select string_agg(e.enumlabel, ',' order by e.enumsortorder) from pg_enum e where e.enumtypid = y.oid))
    from pg_type y join pg_namespace n on n.oid = y.typnamespace
   where y.typtype in ('e', 'd') and ${USER_SCHEMA} and ${own("pg_type", "y.oid")}
  union all
  select 'schema', n.nspname, concat_ws('|', pg_get_userbyid(n.nspowner), ${rights("n.nspacl", "n", "n.nspowner")})
    from pg_namespace n where ${USER_SCHEMA} and n.nspname <> 'public'
  union all
  select 'extension', e.extname, e.extversion from pg_extension e
  union all
  select 'default rights', concat_ws('/', pg_get_userbyid(d.defaclrole), n.nspname, d.defaclobjtype),
         (select string_agg(coalesce(gr.rolname, 'public') || ':' || a.privilege_type, ',' order by coalesce(gr.rolname, 'public'), a.privilege_type)
            from aclexplode(d.defaclacl) a left join pg_roles gr on gr.oid = a.grantee)
    from pg_default_acl d left join pg_namespace n on n.oid = d.defaclnamespace
  union all
  select 'database setting', concat_ws('/', coalesce(r.rolname, 'every role'), split_part(c.v, '=', 1)), split_part(c.v, '=', 2)
    from pg_db_role_setting s join pg_database b on b.oid = s.setdatabase left join pg_roles r on r.oid = s.setrole,
         unnest(s.setconfig) c(v)
   where b.datname = current_database()`;

const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/**
 * A rule that was dumped and read again may have other brackets, `a AND b AND c` for `(a AND b) AND c`, and means
 * the same. So brackets and spaces do not count, except in a function, which is kept as it was written.
 */
const wording = (kind: string, def: string | null) =>
  kind === "function" ? (def ?? "") : (def ?? "").replace(/[()\s]/g, "");

/** The same text for the same value on both servers; and an error, never a part, where rows are hidden. */
export async function plainSession(c: ClientBase): Promise<void> {
  await c.query(`set local search_path = pg_catalog`);
  await c.query(`set local row_security = off`);
  await c.query(`set local timezone = 'UTC'`);
  await c.query(`set local datestyle = 'ISO, YMD'`);
  await c.query(`set local intervalstyle = 'postgres'`);
  await c.query(`set local bytea_output = 'hex'`);
  await c.query(`set local extra_float_digits = 3`);
  await c.query(`set local statement_timeout = 0`);
}

/**
 * The fingerprint of the database in the transaction that `c` is in, begun with `plainSession`. The person's
 * role must see every row (a superuser, or `BYPASSRLS`): row security that hides anything is an error.
 */
export async function fingerprintIn(c: ClientBase): Promise<DatabaseFingerprint> {
  const v = await c.query<{ v: string; at: Date }>(
    "select current_setting('server_version_num') as v, now() as at",
  );
  // Before the tables, so that a sequence that goes on is at least this far in what is saved.
  const seqs = await c.query<{ s: string; n: string; value: string | null }>(
    `select schemaname as s, sequencename as n, last_value::text as value from pg_sequences
      where schemaname !~ '^pg_' order by 1, 2`,
  );
  const objects = await c.query<{ kind: string; name: string; def: string | null }>(OBJECTS);
  const list = await c.query<{ s: string; n: string }>(
    `select n.nspname as s, c.relname as n from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'r' and ${USER_SCHEMA} and ${own("pg_class", "c.oid")} order by 1, 2`,
  );
  const tables: DatabaseFingerprint["tables"] = [];
  for (const t of list.rows) {
    // The sum does not depend on the order of the rows, and two equal rows count twice.
    const r = await c.query<{ rows: string; a: string | null; b: string | null }>(
      `select count(*) as rows, sum(('x' || substr(h, 1, 16))::bit(64)::bigint::numeric)::text as a,
              sum(('x' || substr(h, 17, 16))::bit(64)::bigint::numeric)::text as b
         from (select encode(sha256(convert_to(t::text, 'UTF8')), 'hex') as h
                 from only ${quote(t.s)}.${quote(t.n)} t) x`,
    );
    const row = r.rows[0]!;
    tables.push({
      name: `${t.s}.${t.n}`,
      rows: Number(row.rows),
      hash: sha(`${row.a ?? 0}/${row.b ?? 0}`),
    });
  }
  return {
    format: 1,
    takenAt: v.rows[0]!.at.toISOString(),
    server: Math.floor(Number(v.rows[0]!.v) / 10_000),
    tables,
    sequences: seqs.rows.map((r) => ({ name: `${r.s}.${r.n}`, value: r.value })),
    objects: objects.rows
      .map((o) => ({ kind: o.kind, name: o.name, hash: sha(wording(o.kind, o.def)) }))
      .sort((a, b) => (`${a.kind} ${a.name}` < `${b.kind} ${b.name}` ? -1 : 1)),
  };
}

/** The fingerprint in a transaction of its own, which reads one moment and writes nothing. */
export async function fingerprintDatabase(c: ClientBase): Promise<DatabaseFingerprint> {
  await c.query("begin transaction isolation level repeatable read, read only");
  try {
    await plainSession(c);
    return await fingerprintIn(c);
  } finally {
    await c.query("rollback");
  }
}

function pairs<T>(a: readonly T[], b: readonly T[], key: (t: T) => string) {
  const right = new Map(b.map((x) => [key(x), x]));
  const both: [T, T][] = [];
  const missing: T[] = [];
  for (const x of a) {
    const y = right.get(key(x));
    if (y === undefined) missing.push(x);
    else both.push([x, y]);
    right.delete(key(x));
  }
  return { both, missing, extra: [...right.values()] };
}

/** What differs in the restored database; empty when everything is there. */
export function compareFingerprints(
  source: DatabaseFingerprint,
  restored: DatabaseFingerprint,
): Difference[] {
  if ((source.format as number) !== 1 || (restored.format as number) !== 1)
    throw new RangeError("a fingerprint of an unknown format");
  const out: Difference[] = [];
  const t = pairs(source.tables, restored.tables, (x) => x.name);
  for (const x of t.missing) out.push({ kind: "table_missing", what: x.name, source: x.rows });
  for (const x of t.extra) out.push({ kind: "table_extra", what: x.name, restored: x.rows });
  for (const [a, b] of t.both)
    if (a.rows !== b.rows)
      out.push({ kind: "rows", what: a.name, source: a.rows, restored: b.rows });
    else if (a.hash !== b.hash) out.push({ kind: "content", what: a.name });
  const s = pairs(source.sequences, restored.sequences, (x) => x.name);
  for (const x of s.missing) out.push({ kind: "sequence", what: x.name, source: x.value });
  for (const [a, b] of s.both)
    // One that went on while the copy was made is further, which is harmless; behind gives an id twice.
    if (BigInt(b.value ?? -1) < BigInt(a.value ?? -1))
      out.push({ kind: "sequence", what: a.name, source: a.value, restored: b.value });
  const name = (x: { kind: string; name: string }) => `${x.kind} ${x.name}`;
  const o = pairs(source.objects, restored.objects, name);
  for (const x of o.missing) out.push({ kind: "object_missing", what: name(x) });
  for (const x of o.extra) out.push({ kind: "object_extra", what: name(x) });
  for (const [a, b] of o.both) if (a.hash !== b.hash) out.push({ kind: "object", what: name(a) });
  return out;
}
