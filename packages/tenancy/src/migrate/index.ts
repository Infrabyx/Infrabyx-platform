// Migration runner (PL1-D-02 / D-04, IPB-01 §01.4.6, IPB-09-32): applies platform package
// migrations in dependency order, then the product's own, records SHA-256 checksums in
// meta.migration_checksums and refuses a released file that has changed.
import { existsSync } from "node:fs";
import { readFile, readdir } from "node:fs/promises";
import { createRequire } from "node:module";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type pg from "pg";
import { IpbError } from "@infrabyx/contracts/errors";
import { sha256Hex } from "@infrabyx/crypto";

/**
 * Platform packages that ship migrations, in apply order (PL1 plan §3.1). A package that is not
 * installed is skipped, so a product keeps one migrate command: installing @infrabyx/connectors
 * adds its schema to the next run (PL2-D-34). `platformSources` names what it skipped, and refuses
 * instead with `missing: "error"` (PR-FBX-06).
 */
export const PLATFORM_MIGRATION_PACKAGES = [
  "@infrabyx/tenancy",
  "@infrabyx/audit",
  "@infrabyx/config",
  "@infrabyx/seed",
  "@infrabyx/connectors",
  "@infrabyx/rules",
  "@infrabyx/workflow",
  "@infrabyx/notify",
  "@infrabyx/export",
  "@infrabyx/ai",
  "@infrabyx/vidhi",
  "@infrabyx/brand",
  "@infrabyx/cms",
  "@infrabyx/consent",
  "@infrabyx/feedback",
  "@infrabyx/trust",
  // R1-D-335: from its 1.0.0 (R1-D-323 (4)); after tenancy and audit, which it uses.
  "@infrabyx/registers",
] as const;

export interface MigrationSource {
  /** Package name or product label recorded with each file. */
  name: string;
  dir: string;
}

export interface MigrationFile {
  source: string;
  file: string;
  sql: string;
  sha256: string;
}

export interface MigrateResult {
  applied: string[];
  skipped: string[];
}

/** Statements that must run outside a transaction mark themselves with this header line. */
export const NO_TRANSACTION_MARKER = "-- infrabyx:no-transaction";
export { asOrdinaryOwner, ORDINARY_OWNER } from "./ordinary-owner.js";

const LOCK_KEY = 7_270_140_001; // advisory lock id for concurrent runners

export interface PlatformSourcesOptions {
  /**
   * A package in `names` that cannot be resolved: `skip` (the default, PL2-D-34) leaves it out,
   * `error` refuses with IPB-MOD-001 naming every one, before anything is applied (PR-FBX-06).
   */
  missing?: "skip" | "error";
  /** Called once with the packages left out, when any are. */
  onSkipped?: (names: string[]) => void;
}

/**
 * Locate installed platform packages' migrations/ directories, resolving each from `fromDir`
 * (default cwd) or, given several, from the first that has it.
 */
export function platformSources(
  fromDir: string | readonly string[] = process.cwd(),
  names: readonly string[] = PLATFORM_MIGRATION_PACKAGES,
  o: PlatformSourcesOptions = {},
): MigrationSource[] {
  const reqs = (typeof fromDir === "string" ? [fromDir] : fromDir).map((d) =>
    createRequire(join(resolve(d), "package.json")),
  );
  const out: MigrationSource[] = [];
  const missing: string[] = [];
  for (const name of names) {
    let pkgJson = resolveFirst(reqs, `${name}/package.json`);
    if (!pkgJson) {
      // Not installed from `fromDir` (e.g. the platform repository root): use the sibling package.
      const sibling = join(
        dirname(fileURLToPath(import.meta.url)),
        "../../..",
        name.split("/")[1] as string,
        "package.json",
      );
      if (existsSync(sibling)) pkgJson = sibling;
    }
    if (pkgJson) out.push({ name, dir: join(dirname(pkgJson), "migrations") });
    else missing.push(name);
  }
  if (missing.length && o.missing === "error")
    throw new IpbError("IPB-MOD-001", {
      detail: `platform packages with migrations are not installed: ${missing.join(", ")}; add them to this package's dependencies`,
      meta: { rule: "platform-migrations-missing", missing },
    });
  if (missing.length) o.onSkipped?.(missing);
  return out;
}

function resolveFirst(reqs: readonly NodeRequire[], id: string): string | undefined {
  for (const req of reqs)
    try {
      return req.resolve(id);
    } catch {
      // not resolvable from this directory
    }
  return undefined;
}

export async function readMigrations(
  sources: readonly MigrationSource[],
): Promise<MigrationFile[]> {
  const files: MigrationFile[] = [];
  for (const s of sources) {
    let names: string[];
    try {
      names = (await readdir(s.dir)).filter((f) => /^\d{4}_[a-z0-9_]+\.sql$/.test(f)).sort();
    } catch {
      continue;
    }
    for (const f of names) {
      const sql = await readFile(join(s.dir, f), "utf8");
      files.push({ source: s.name, file: f, sql, sha256: sha256Hex(sql) });
    }
  }
  return files;
}

const META_SQL = `
create schema if not exists meta;
revoke all on schema meta from public;
create table if not exists meta.migration_checksums (
  source      text        not null,
  file        text        not null,
  sha256      text        not null check (sha256 ~ '^[0-9a-f]{64}$'),
  applied_at  timestamptz not null default now(),
  primary key (source, file)
);
comment on column meta.migration_checksums.source is 'dataclass:INTERNAL';
comment on column meta.migration_checksums.file is 'dataclass:INTERNAL';
comment on column meta.migration_checksums.sha256 is 'dataclass:INTERNAL';
comment on column meta.migration_checksums.applied_at is 'dataclass:INTERNAL';`;

export interface MigrateOptions {
  /** Connection as the owner of the database, a superuser or not (guide §7ng). */
  client: pg.Client | pg.PoolClient;
  sources: readonly MigrationSource[];
  /** Report what would run without applying. */
  dryRun?: boolean;
  log?: (line: string) => void;
}

export async function migrate(o: MigrateOptions): Promise<MigrateResult> {
  const log = o.log ?? (() => undefined);
  const files = await readMigrations(o.sources);
  const c = o.client;
  await c.query("select pg_advisory_lock($1)", [LOCK_KEY]);
  try {
    // A managed database (Amazon RDS, Cloud SQL, Azure) gives its owner no superuser.
    const plain = !(
      await c.query<{ rolsuper: boolean }>(
        "select rolsuper from pg_roles where rolname = current_user",
      )
    ).rows[0]?.rolsuper;
    // Then the roles that the files create are the owner's to use: PostgreSQL 16 and later.
    if (plain) await c.query("set createrole_self_grant = 'set, inherit'");
    await c.query(META_SQL);
    const known = new Map(
      (
        await c.query<{ source: string; file: string; sha256: string }>(
          "select source, file, sha256 from meta.migration_checksums",
        )
      ).rows.map((r) => [`${r.source}/${r.file}`, r.sha256]),
    );
    // Refuse edits to released files before applying anything (IPB-09 checksum-immutable).
    const edited = files.filter(
      (f) => known.has(`${f.source}/${f.file}`) && known.get(`${f.source}/${f.file}`) !== f.sha256,
    );
    if (edited.length) {
      throw new IpbError("IPB-ENG-005", {
        detail: `released migrations changed: ${edited.map((f) => `${f.source}/${f.file}`).join(", ")}`,
        meta: { rule: "checksum-immutable" },
      });
    }
    const result: MigrateResult = { applied: [], skipped: [] };
    for (const f of files) {
      const id = `${f.source}/${f.file}`;
      if (known.has(id)) {
        result.skipped.push(id);
        continue;
      }
      if (o.dryRun) {
        result.applied.push(id);
        continue;
      }
      const inTx = !f.sql.startsWith(NO_TRANSACTION_MARKER);
      // A multi-statement query is one implicit transaction in PostgreSQL, so a no-transaction
      // file (CREATE INDEX CONCURRENTLY) is sent one statement at a time (PR-UDF-031).
      const statements = inTx && !plain ? [f.sql] : splitStatements(f.sql);
      let done = 0;
      try {
        if (inTx) {
          await c.query("begin");
          // The file being applied, for this transaction only: `audit.retire_capture` runs only
          // inside a migration (OWNER-QUESTIONS #122, R1-D-102).
          await c.query("select set_config('ipb.migration', $1, true)", [id]);
        }
        for (const sql of statements) {
          if (plain) await asOwner(c, sql);
          else await c.query(sql);
          done++;
        }
        await c.query(
          "insert into meta.migration_checksums (source, file, sha256) values ($1, $2, $3)",
          [f.source, f.file, f.sha256],
        );
        if (inTx) await c.query("commit");
      } catch (e) {
        if (inTx) await c.query("rollback").catch(() => undefined);
        const partial = inTx
          ? ""
          : ` (no-transaction file: ${done} of ${statements.length} statements applied; it is not recorded, so the next run repeats it from the start)`;
        throw new Error(`migration ${id} failed: ${(e as Error).message}${partial}`, { cause: e });
      }
      log(`applied ${id}`);
      result.applied.push(id);
    }
    return result;
  } finally {
    await c.query("select pg_advisory_unlock($1)", [LOCK_KEY]).catch(() => undefined);
  }
}

const OWNER_CHANGE =
  /^(?:\s|--[^\n]*\n)*alter\s+(?:function|procedure|table|view|sequence|type)\s+([a-z_][a-z0-9_]*)\.[^;]*?\sowner\s+to\s+([a-z_][a-z0-9_]*)\s*$/i;

/**
 * One statement for an owner without superuser. PostgreSQL lets such an owner hand an object to
 * another role only when that role may create in the schema; it gets that right for this statement.
 */
async function asOwner(c: MigrateOptions["client"], sql: string): Promise<void> {
  const m = OWNER_CHANGE.exec(sql);
  if (!m) return void (await c.query(sql));
  const [, schema, role] = m;
  const had = await c.query<{ yes: boolean }>(
    "select has_schema_privilege($1, $2, 'create') as yes",
    [role, schema],
  );
  const may = had.rows[0]?.yes === true;
  if (!may) await c.query(`grant create on schema "${schema}" to "${role}"`);
  await c.query(sql);
  if (!may) await c.query(`revoke create on schema "${schema}" from "${role}"`);
}

/**
 * Split a SQL script into its statements, keeping each statement's text as written. Semicolons
 * inside quotes ('…', "…"), dollar-quoted bodies ($$…$$, $tag$…$tag$) and comments do not split.
 * Comment-only and empty pieces are dropped. Used for no-transaction migrations (PR-UDF-031).
 */
export function splitStatements(sql: string): string[] {
  const out: string[] = [];
  let start = 0;
  let i = 0;
  let meaningful = false;
  const n = sql.length;
  const push = (end: number) => {
    const text = sql.slice(start, end).trim();
    if (meaningful && text) out.push(text);
    meaningful = false;
  };
  while (i < n) {
    const ch = sql[i] as string;
    const next = sql[i + 1];
    if (ch === "-" && next === "-") {
      const nl = sql.indexOf("\n", i);
      i = nl === -1 ? n : nl + 1;
      continue;
    }
    if (ch === "/" && next === "*") {
      let depth = 1;
      i += 2;
      while (i < n && depth > 0) {
        if (sql[i] === "/" && sql[i + 1] === "*") {
          depth++;
          i += 2;
        } else if (sql[i] === "*" && sql[i + 1] === "/") {
          depth--;
          i += 2;
        } else i++;
      }
      if (depth > 0) throw new SyntaxError("unterminated block comment");
      continue;
    }
    if (ch === "'" || ch === '"') {
      meaningful = true;
      i++;
      for (;;) {
        if (i >= n) throw new SyntaxError(`unterminated ${ch === "'" ? "string" : "identifier"}`);
        if (sql[i] === ch) {
          if (sql[i + 1] === ch)
            i += 2; // doubled quote
          else {
            i++;
            break;
          }
        } else i++;
      }
      continue;
    }
    if (ch === "$") {
      const m = /^\$([A-Za-z_][A-Za-z0-9_]*)?\$/.exec(sql.slice(i));
      const prev = i > 0 ? (sql[i - 1] as string) : "";
      if (m && !/[A-Za-z0-9_]/.test(prev)) {
        meaningful = true;
        const tag = m[0];
        const end = sql.indexOf(tag, i + tag.length);
        if (end === -1) throw new SyntaxError(`unterminated dollar-quoted body ${tag}`);
        i = end + tag.length;
        continue;
      }
    }
    if (ch === ";") {
      push(i);
      i++;
      start = i;
      continue;
    }
    if (!/\s/.test(ch)) meaningful = true;
    i++;
  }
  push(n);
  return out;
}
