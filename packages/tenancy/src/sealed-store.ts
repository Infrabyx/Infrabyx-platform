// A sealed store (Equator PR-EQ-027; owner, 23 Dec 2026; R1-D-559; tenancy/0042): a product schema
// that only its own database role reaches, through its own pool, with every read and write logged.
//
// The caller never holds the transaction: it names a declared purpose, a declared table and declared
// columns, and the store builds the statement. So the log says what was read. The log row and one
// ledger entry are written in the same transaction, and rows are answered only after its commit. The
// ledger, which a tenant's administrators read, says only that a sealed store was used: neither the
// store, the purpose, the table nor the record.
import type { AuditSink, KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { IpbError } from "@infrabyx/contracts/errors";
import { SEALED_STORE_NAME } from "@infrabyx/contracts/ports";
import { isPlatformRole } from "@infrabyx/contracts/roles";
import { newId } from "@infrabyx/crypto";
import { isAgentPrincipal, isSupportContext, serviceReaderRole } from "./context.js";
import { PgKernel, type PoolLike } from "./kernel.js";

export const SEALED_STORE_READ_ACTION = "security.sealed_store.read";
export const SEALED_STORE_WRITE_ACTION = "security.sealed_store.write";
/** The most rows one read answers, and one write changes. */
export const SEALED_STORE_MAX_ROWS = 500;

export type SealedStoreOp = "read" | "write" | "log";

export interface SealedTable {
  /** The column that names a row, for the log. */
  id: string;
  /** Every column a read or a write may name, besides `id` and `tenant_id`. */
  columns: readonly string[];
  /** Whether `update` is allowed; the product's migration then grants UPDATE too. */
  update?: boolean;
}

export interface SealedPurpose {
  ops: readonly SealedStoreOp[];
  /** The caller must hold one of these. A `PLT_*` role is refused. */
  roles: readonly string[];
}

export interface SealedStoreOptions {
  /** The store's name, as registered with `tenancy.register_sealed_store`. */
  store: string;
  schema: string;
  tables: Readonly<Record<string, SealedTable>>;
  /** Why the store is used: a code and who may give it. */
  purposes: Readonly<Record<string, SealedPurpose>>;
  /** The store's own pool: its login is a member of `sealed_<store>` and of nothing else. */
  pool: PoolLike;
  audit: AuditSink;
}

export type SealedRow = Record<string, unknown>;

export interface SealedRead {
  purpose: string;
  table: string;
  columns: readonly string[];
  /** Equality on declared columns or the id; an array matches any of its values. */
  where?: Readonly<Record<string, unknown>>;
  /** 1 to 500, 100 by default; ordered by id. */
  limit?: number;
}

export type SealedChange =
  | { op: "insert"; table: string; id: string; values: SealedRow }
  | { op: "update"; table: string; id: string; values: SealedRow };

export interface SealedWrite {
  purpose: string;
  /** 1 to 500, all in one transaction. An update of a row that is not there refuses them all. */
  changes: readonly SealedChange[];
}

export interface SealedLogQuery {
  purpose: string;
  /** Only accesses that touched this row. */
  rowId?: string;
  /** Entries before this one (newest first). */
  before?: string;
  /** 1 to 200, 50 by default. */
  limit?: number;
}

export interface SealedAccess {
  id: string;
  actorId: string;
  op: SealedStoreOp;
  purpose: string;
  table: string;
  rowIds: string[];
  at: Date;
}

const NAME = /^[a-z][a-z0-9_]{0,62}$/;
const PURPOSE = /^[a-z][a-z0-9_]{1,62}$/;
const ROW_ID = /^[A-Za-z0-9_.:-]{1,128}$/;
const ACCESS_ID = /^sac_[0-9A-HJKMNP-TV-Z]{26}$/;

const refuse = (detail: string, refusal: string) =>
  new IpbError("IPB-SEC-005", { detail: `sealed store: ${detail}`, meta: { refusal } });

export class SealedStore {
  private readonly kernel: PgKernel;
  private readonly tables: ReadonlyMap<string, SealedTable>;
  private readonly purposes: ReadonlyMap<string, SealedPurpose>;

  constructor(private readonly o: SealedStoreOptions) {
    if (!SEALED_STORE_NAME.test(o.store)) throw new RangeError("invalid sealed store name");
    if (!NAME.test(o.schema)) throw new RangeError("invalid schema name");
    this.tables = new Map(Object.entries(o.tables));
    this.purposes = new Map(Object.entries(o.purposes));
    for (const [t, d] of this.tables)
      for (const n of [t, d.id, ...d.columns])
        if (!NAME.test(n))
          throw new RangeError(`invalid table or column name ${JSON.stringify(n)}`);
    for (const [p, d] of this.purposes) {
      if (!PURPOSE.test(p) || !d.ops.length || !d.roles.length)
        throw new RangeError(`purpose ${JSON.stringify(p)} needs a code, an operation and a role`);
      if (d.roles.some(isPlatformRole))
        throw new RangeError(`purpose ${p}: platform staff have no access to a sealed store`);
    }
    const role = `sealed_${o.store}`;
    this.kernel = new PgKernel({ pool: o.pool, role, readRole: role });
  }

  /** Rows of one table, by id; the log names them. */
  async read(ctx: KernelContext, q: SealedRead): Promise<SealedRow[]> {
    this.authorise(ctx, "read", q.purpose);
    const t = this.table(q.table);
    if (!q.columns.length) throw new RangeError("a read names its columns");
    const cols = [...new Set([t.id, ...q.columns])];
    for (const c of cols) this.column(t, c);
    const limit = bounded(q.limit ?? 100, SEALED_STORE_MAX_ROWS);
    const params: unknown[] = [ctx.tenantId];
    const where = ["tenant_id = $1"];
    for (const [c, v] of Object.entries(q.where ?? {})) {
      this.column(t, c);
      if (v === undefined) throw new RangeError(`where.${c} has no value`);
      if (v === null) where.push(`${ident(c)} is null`);
      else {
        params.push(v);
        where.push(
          `${ident(c)} = ${Array.isArray(v) ? `any($${params.length})` : `$${params.length}`}`,
        );
      }
    }
    return this.run(ctx, SEALED_STORE_READ_ACTION, async (tx, accessId) => {
      const { rows } = await tx.query<SealedRow>(
        `select ${cols.map(ident).join(", ")} from ${this.name(q.table)}
          where ${where.join(" and ")} order by ${ident(t.id)} limit ${limit}`,
        params,
      );
      await this.append(
        tx,
        accessId,
        "read",
        q.purpose,
        q.table,
        rows.map((r) => String(r[t.id])),
      );
      return rows;
    });
  }

  /** Inserts, and updates by id where the table allows them, all or none. Answers no row. */
  async write(ctx: KernelContext, w: SealedWrite): Promise<void> {
    this.authorise(ctx, "write", w.purpose);
    bounded(w.changes.length, SEALED_STORE_MAX_ROWS);
    for (const c of w.changes) {
      const t = this.table(c.table);
      if (!ROW_ID.test(c.id)) throw new RangeError("a row id is 1 to 128 of A-Z a-z 0-9 _ . : -");
      for (const k of Object.keys(c.values)) {
        this.column(t, k);
        if (k === t.id) throw new RangeError("a row's id is the change's id");
      }
      if (c.op === "update" && (!t.update || !Object.keys(c.values).length))
        throw refuse(`${c.table} takes no such update`, "update");
    }
    await this.run(ctx, SEALED_STORE_WRITE_ACTION, async (tx, accessId) => {
      const touched = new Map<string, Set<string>>();
      for (const c of w.changes) {
        const t = this.tables.get(c.table) as SealedTable;
        const keys = Object.keys(c.values);
        const vals = keys.map((k) => c.values[k]);
        if (c.op === "insert")
          await tx.query(
            `insert into ${this.name(c.table)} (${["tenant_id", t.id, ...keys].map(ident).join(", ")})
             values (${["tenant_id", t.id, ...keys].map((_, i) => `$${i + 1}`).join(", ")})`,
            [ctx.tenantId, c.id, ...vals],
          );
        else {
          const r = await tx.query(
            `update ${this.name(c.table)} set ${keys.map((k, i) => `${ident(k)} = $${i + 3}`).join(", ")}
              where tenant_id = $1 and ${ident(t.id)} = $2`,
            [ctx.tenantId, c.id, ...vals],
          );
          if (r.rowCount !== 1) throw refuse("no such row to change", "row");
        }
        const ids = touched.get(c.table) ?? new Set<string>();
        touched.set(c.table, ids.add(c.id));
      }
      for (const [table, ids] of touched)
        await this.append(tx, accessId, "write", w.purpose, table, [...ids]);
    });
  }

  /** Who used the store, newest first, for a purpose declared with `log`; itself logged. */
  async log(ctx: KernelContext, q: SealedLogQuery): Promise<SealedAccess[]> {
    this.authorise(ctx, "log", q.purpose);
    const limit = bounded(q.limit ?? 50, 200);
    if (q.rowId !== undefined && !ROW_ID.test(q.rowId)) throw new RangeError("invalid row id");
    if (q.before !== undefined && !ACCESS_ID.test(q.before)) throw new RangeError("invalid cursor");
    return this.run(ctx, SEALED_STORE_READ_ACTION, async (tx, accessId) => {
      const { rows } = await tx.query<{
        id: string;
        actor_id: string;
        op: SealedStoreOp;
        purpose: string;
        table_name: string;
        row_ids: string[];
        occurred_at: Date;
      }>(
        `select id, actor_id, op, purpose, table_name, row_ids, occurred_at from tenancy.sealed_access
          where tenant_id = $1 and store = $2 and ($3::text is null or $3 = any (row_ids))
            and ($4::text is null or id < $4)
          order by id desc limit ${limit}`,
        [ctx.tenantId, this.o.store, q.rowId ?? null, q.before ?? null],
      );
      await this.append(tx, accessId, "log", q.purpose, "sealed_access", q.rowId ? [q.rowId] : []);
      return rows.map((r) => ({
        id: r.id,
        actorId: r.actor_id,
        op: r.op,
        purpose: r.purpose,
        table: r.table_name,
        rowIds: r.row_ids,
        at: r.occurred_at,
      }));
    });
  }

  private run<T>(
    ctx: KernelContext,
    action: string,
    fn: (tx: Tx, accessId: string) => Promise<T>,
  ): Promise<T> {
    const accessId = newId("sac");
    return this.kernel.mutate(
      ctx,
      async (tx) => {
        const out = await fn(tx, accessId);
        await this.o.audit.record(tx, {
          action,
          resourceType: "sealed_access",
          resourceId: accessId,
        });
        return out;
      },
      { action },
    );
  }

  private async append(
    tx: Tx,
    accessId: string,
    op: SealedStoreOp,
    purpose: string,
    table: string,
    ids: readonly string[],
  ): Promise<void> {
    await tx.query(
      `insert into tenancy.sealed_access
         (id, access_id, tenant_id, store, actor_id, op, purpose, table_name, row_ids)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        newId("sac"),
        accessId,
        tx.ctx.tenantId,
        this.o.store,
        tx.ctx.principal.id,
        op,
        purpose,
        table,
        ids,
      ],
    );
  }

  private authorise(ctx: KernelContext, op: SealedStoreOp, purpose: string): void {
    const kind = ctx.principal.type;
    if (
      (kind !== "user" && kind !== "service") ||
      isAgentPrincipal(ctx) ||
      isSupportContext(ctx) ||
      serviceReaderRole(ctx) ||
      ctx.principal.roles.some(isPlatformRole) ||
      ctx.scope === "platform" ||
      ctx.act ||
      ctx.breakGlassGrantId ||
      ctx.elevationGrantId ||
      ctx.externalGrantId
    )
      throw refuse(
        "only the tenant's own people and services; no agent, support, staff, impersonation or break-glass",
        "principal",
      );
    const p = this.purposes.get(purpose);
    if (!p?.ops.includes(op) || !p.roles.some((r) => (ctx.principal.roles as string[]).includes(r)))
      throw refuse(`this purpose does not allow the caller to ${op}`, "purpose");
  }

  private table(name: string): SealedTable {
    const t = this.tables.get(name);
    if (!t) throw refuse("no such table", "table");
    return t;
  }

  private column(t: SealedTable, name: string): void {
    if (name !== t.id && !t.columns.includes(name)) throw refuse("no such column", "column");
  }

  private name(table: string): string {
    return `${ident(this.o.schema)}.${ident(table)}`;
  }
}

const ident = (n: string) => `"${n}"`;

function bounded(n: number, max: number): number {
  if (!Number.isInteger(n) || n < 1 || n > max) throw new RangeError(`1 to ${max}, not ${n}`);
  return n;
}
