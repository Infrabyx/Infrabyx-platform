// The register row store (regulatory templates item (a), part 2; ADR-0016, R1-D-323). Rows are
// versioned: `create` writes version 1, `correct` a new version, and the database never lets a
// version's content change or a row be deleted before its retention date. Every value is checked
// against the register's `RegisterDefinition` before it is written. With `approval`, a change waits
// as a `pending` version until a checker other than the maker approves it (the engine's rule);
// the approval's executor makes it `current` in the same transaction. `history` reads the row's
// versions and its ledger entries. Lists filter on column values with a keyset cursor (IPB-10).
//
// REGULATED columns (R1-D-330, plan §6c): with `fieldCrypto`, a REGULATED value never reaches
// `data`. It is sealed with the tenant's field envelope (PL1-C-04; C-14, C-15) into
// `registers.row_sealed`, bound by its AAD to tenant, table, column and `<row id>/<version>`, and
// opened only by `reveal`, which a product rule allows and the ledger records (columns and purpose,
// never a value). A `lookup` column also keeps a blind index (PL1-C-05) of `<code>.<key>:<value>`,
// so a list can match it exactly. A version's digest then binds the ciphertexts, never the value.
//
// Source-fed sheets (PR-FBX-66, R1-D-445): a `RegisterSource` reads a product's own records for a
// sheet, in the caller's transaction (so under the caller's RLS); the store keeps none of them. A
// manual row of such a sheet holds only the manual columns and the record's id (`source_id`, one
// current row per record), and `listAsOf` and `exportRows` merge the two, an orphaned manual row
// listed apart, never dropped.
import { IpbError } from "@infrabyx/contracts/errors";
import type {
  ApprovalLevelInput,
  AuditSink,
  KernelContext,
  MutationKernel,
  Tx,
} from "@infrabyx/contracts/kernel";
import {
  RegisterDefinition,
  RegisterError,
  assertRow,
  registerSheet,
  rowProblems,
  type RegisterColumn,
  type RegisterRowProblem,
  type RegisterSheet,
} from "@infrabyx/contracts/registers";
import { canonicalDigest, newId, sha256Hex, type BlindIndexer } from "@infrabyx/crypto";
import {
  assertNoDerivedGiven,
  checkDerived,
  constantsOf,
  dateIn,
  deriveRow,
  hasDerived,
  type DeriveOptions,
  type RegisterConstant,
} from "./derive.js";
import type { BusinessCalendar } from "@infrabyx/regcalc";
import {
  ConflictError,
  NotFoundError,
  type ActionPolicy,
  type ApprovalsEngine,
  type FieldCrypto,
} from "@infrabyx/tenancy";

/** The approval action a register change is checked under; register its checkers on the engine. */
export const REGISTER_ROW_ACTION = "registers.row.change";
/** The ledger action of a reveal of sealed REGULATED values (R1-D-330). */
export const REGISTER_REVEAL_ACTION = "registers.row.reveal";
/** The table sealed values live in; part of each value's AAD (PL1-C-04). */
export const REGISTER_SEALED_TABLE = "registers.row_sealed";
/** The `BlindIndexer` scope the store's `lookup` columns are indexed under (PL1-C-05). */
export const REGISTER_LOOKUP_SCOPE = "registers";
/** The approval (and ledger) action of a period close (PR-FBX-67); register its checkers too. */
export const REGISTER_PERIOD_ACTION = "registers.period.close";

type RiskClass = "R2" | "R3" | "R4" | "R5";
const RISK_RANK: Record<RiskClass, number> = { R2: 2, R3: 3, R4: 4, R5: 5 };
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

/**
 * A write into a closed period without an approval of at least the store's post-close class, or a
 * close that does not move the period later (409). Nothing is written.
 */
export class RegisterPeriodClosed extends Error {
  readonly status = 409;
  constructor(
    readonly reason: "approval_needed" | "not_later" | "no_period_column",
    readonly closedUntil: string | null,
  ) {
    super(
      reason === "approval_needed"
        ? `the period is closed until ${closedUntil}: a change needs a post-close approval`
        : reason === "not_later"
          ? `the period is already closed until ${closedUntil}`
          : "the sheet names no periodColumn",
    );
    this.name = "RegisterPeriodClosed";
  }
}

/** A sheet's period lock, or a close awaiting its approval. */
export interface RegisterPeriodClose {
  registerCode: string;
  sheet: string;
  closedUntil: string;
  state: "closed" | "pending";
  approvalId: string | null;
}

/** What a reveal asks to open, as the product's rule sees it. */
export interface RegisterRevealRequest {
  code: string;
  sheet: string;
  rowId: string;
  version: number;
  columns: readonly string[];
  purpose: string;
}

/** The product's rule for who may open which sealed columns, for what purpose. */
export type RegisterRevealRule = (
  ctx: KernelContext,
  request: RegisterRevealRequest,
) => boolean | Promise<boolean>;

/** A reveal the product's rule (or the store) refuses (403). Nothing is opened or recorded. */
export class RegisterRevealRefused extends Error {
  readonly status = 403;
  constructor(readonly reason: "no_rule" | "rule" | "platform_role") {
    super(`reveal refused: ${reason}`);
    this.name = "RegisterRevealRefused";
  }
}

export type RegisterRowState = "pending" | "current" | "superseded" | "rejected";

export interface RegisterRowVersion {
  rowId: string;
  version: number;
  registerCode: string;
  definitionVersion: string;
  sheet: string;
  data: Record<string, unknown>;
  dataSha256: string;
  /** The REGULATED keys this version holds sealed (their values are not in `data`; see `reveal`). */
  sealed: string[];
  state: RegisterRowState;
  approvalId: string | null;
  /** Written into a closed period (PR-FBX-67), under a post-close approval. */
  postClose: boolean;
  /**
   * The constants (`@name`) its derived columns read, as they were then; only in a store with
   * `tenantConstants`, and absent when they read none (PR-LDC-75). Kept in clear: never a secret.
   * `deriveRow` with these, and the date it was written on as `today`, gives the row again.
   */
  constants?: Readonly<Record<string, RegisterConstant>>;
  retainUntil: Date;
  createdBy: string;
  createdAt: Date;
}

/** One ledger entry about a row, as `AuditService.history` returns it (only what this needs). */
export interface RegisterLedgerEntry {
  action: string;
  actorId: string;
  occurredAt: Date | string;
  [k: string]: unknown;
}

export interface RegisterStoreOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** For maker-checker changes; a store without it refuses `approval`. */
  approvals?: ApprovalsEngine;
  /** The ledger's business-id history (`@infrabyx/audit` `AuditService`), for `history`. */
  ledger?: { history(ctx: KernelContext, businessId: string): Promise<readonly unknown[]> };
  /**
   * Field encryption for REGULATED columns (PL1-C-04): a `FieldCrypto` whose `keyIdFor` gives the
   * tenant's key (`tenantFieldKeyId(kms, tenantId)`). Without it a REGULATED column is refused.
   */
  fieldCrypto?: Pick<FieldCrypto, "encryptField" | "decryptFieldText">;
  /** Blind indexes for `lookup` columns (PL1-C-05), scope `REGISTER_LOOKUP_SCOPE`. */
  blindIndex?: Pick<BlindIndexer, "index" | "candidates">;
  /** Who may open sealed values; without it every reveal is refused. */
  revealRule?: RegisterRevealRule;
  /**
   * Derived columns (PR-FBX-65): the working-day calendar and the constants (`@name`) of each
   * register, and the time zone `TODAY()` is read in (default Asia/Kolkata).
   */
  derive?: {
    calendar?: BusinessCalendar;
    constants?: (code: string) => Readonly<Record<string, RegisterConstant>> | undefined;
    /**
     * Constants that differ from tenant to tenant, such as a limit the tenant set for itself
     * (LawDocsComply PR-LDC-75): the values that hold for `tx.ctx.tenantId` at `at`, each before
     * the one of the same name in `constants`. Read with `tx`, the row's own transaction, so under
     * the tenant's own row-level security; what it throws refuses the row.
     */
    tenantConstants?: (
      tx: Tx,
      code: string,
      at: Date,
    ) => Promise<Readonly<Record<string, RegisterConstant>> | undefined>;
    timeZone?: string;
  };
  /**
   * The period lock (PR-FBX-67): the class a close's approval is requested at (default R2), and
   * the least class a write into a closed period needs (default R3).
   */
  periodLock?: { closeRiskClass?: RiskClass; postCloseRiskClass?: RiskClass };
  now?: () => Date;
}

export interface RevealInput {
  /** The sealed column keys to open (1 to 64). */
  columns: readonly string[];
  /** Why, recorded in the ledger (1 to 200 characters). */
  purpose: string;
  /** A version other than the current one. */
  version?: number;
}

export interface RowChangeInput {
  data: Record<string, unknown>;
  /**
   * Maker-checker, where the product's rules ask: a request on `REGISTER_ROW_ACTION`. `levels`
   * (PR-UDF-097) names the checkers of this change, level by level, and goes to the engine
   * unchanged: level 1's roles must be among the action's checker roles, so a level only tightens.
   */
  approval?: {
    riskClass: RiskClass;
    summary?: string;
    levels?: readonly ApprovalLevelInput[];
  };
}

/**
 * A sheet fed from a product's own records (PR-FBX-66). Register it with `store.source(src)` after
 * `define`. The sheet's columns marked `source` (other than `idColumn`) come from `rows`, and a
 * write that gives one is refused (`row_invalid`, `source_column`); every other column is entered
 * on a manual row, which names its record in `idColumn`.
 */
export interface RegisterSource {
  code: string;
  sheet: string;
  /** The column naming the record: a `text` or `integer` column, not REGULATED, not derived. */
  idColumn: string;
  /**
   * The records as of `asOf`, read in the caller's transaction, so under the caller's RLS. Each
   * gives `idColumn` (unique) and only the sheet's `source` columns.
   */
  rows(
    tx: Tx,
    asOf: Date,
  ): AsyncIterable<Record<string, unknown>> | Iterable<Record<string, unknown>>;
}

/** One row of a source-fed sheet: the record and its manual columns, merged. */
export interface RegisterSourcedRow {
  /** The record's id; null for a manual row that names none (written before the source). */
  sourceId: string | null;
  /**
   * The record's `source` columns over the current manual version's columns, with every derived
   * column computed as of `asOf` (an orphan: its manual columns alone). A sealed (REGULATED)
   * manual value is not here; see `reveal`.
   */
  data: Record<string, unknown>;
  /** The current manual version, or null when the record has none yet. */
  manual: RegisterRowVersion | null;
  /** A manual row whose record is no longer in the source (or that names none): kept, flagged. */
  orphan: boolean;
}

/** The most rows `listAsOf` and `exportRows` read from a source or a sheet (default). */
export const REGISTER_SOURCE_MAX_ROWS = 100_000;

export interface RegisterListQuery {
  code: string;
  sheet: string;
  /** Exact matches on column values (by key); at most 8. */
  where?: Readonly<Record<string, string | number | boolean>>;
  /** 1 to 200 (default 50). */
  limit?: number;
  cursor?: string;
}

export interface RegisterPage {
  items: RegisterRowVersion[];
  /** Opaque; pass it back as `cursor`. Null when there is none. */
  nextCursor: string | null;
}

type Used = Readonly<Record<string, RegisterConstant>>;
/** `registers/0006` holds four times as much, in the database's own form. */
const MAX_CONSTANTS_CHARS = 4096;

interface Row {
  row_id: string;
  version: number;
  register_code: string;
  definition_version: string;
  sheet: string;
  data: Record<string, unknown>;
  data_sha256: string;
  state: RegisterRowState;
  approval_id: string | null;
  /** Absent before migration 0003; the column is named only when true, so a rolling deploy works. */
  post_close?: boolean;
  /** Absent before migration 0004; named only when set (a source-fed sheet). */
  source_id?: string | null;
  /** Absent before migration 0006; named only when set. */
  constants?: Used | null;
  retain_until: Date;
  created_by: string;
  created_at: Date;
  sealed_keys?: string[] | null;
}

interface SealedRow {
  column_key: string;
  value_enc: Buffer;
  value_key_id: string;
  value_alg: string;
}

const toVersion = (r: Row): RegisterRowVersion => ({
  rowId: r.row_id,
  version: r.version,
  registerCode: r.register_code,
  definitionVersion: r.definition_version,
  sheet: r.sheet,
  data: r.data,
  dataSha256: r.data_sha256,
  sealed: r.sealed_keys ?? [],
  state: r.state,
  approvalId: r.approval_id,
  postClose: r.post_close ?? false,
  ...(r.constants ? { constants: r.constants } : {}),
  retainUntil: r.retain_until,
  createdBy: r.created_by,
  createdAt: r.created_at,
});

/** Only the classes the store keeps in its CONFIDENTIAL `data` column (R1-D-323 (3)). */
const STORABLE = new Set<RegisterColumn["dataClass"]>(["PUBLIC", "INTERNAL", "CONFIDENTIAL"]);
/** A version's row with the keys it holds sealed. */
const SELECT_VERSION = `select v.*, coalesce((select array_agg(s.column_key order by s.column_key)
    from registers.row_sealed s
   where s.tenant_id = v.tenant_id and s.row_id = v.row_id and s.version = v.version), '{}') as sealed_keys
  from registers.row_version v`;
const sealedAt = (rowId: string, version: number, key: string) => ({
  table: REGISTER_SEALED_TABLE,
  column: key,
  rowId: `${rowId}/${version}`,
});
const lookupValue = (code: string, key: string, v: string | number) =>
  `${code}.${key}:${String(v)}`;
const YEAR_MS = 365.25 * 24 * 3_600_000;
const ROW_ID = /^rrw_[0-7][0-9A-HJKMNP-TV-Z]{25}$/;
const enc = (v: unknown) => Buffer.from(JSON.stringify(v), "utf8").toString("base64url");
const dec = (s: string): unknown => {
  try {
    return JSON.parse(Buffer.from(s, "base64url").toString("utf8"));
  } catch {
    return null;
  }
};

/**
 * Only the keys the sheet defines, empty values dropped, so the digest is of the row as stored;
 * REGULATED values apart, to be sealed.
 */
function stored(
  cols: readonly RegisterColumn[],
  data: Record<string, unknown>,
): { plain: Record<string, unknown>; regulated: Map<RegisterColumn, unknown> } {
  const plain: Record<string, unknown> = {};
  const regulated = new Map<RegisterColumn, unknown>();
  for (const c of cols) {
    const v = data[c.key];
    if (v === undefined || v === null || v === "") continue;
    if (c.dataClass === "REGULATED") regulated.set(c, v);
    else plain[c.key] = v;
  }
  return { plain, regulated };
}

interface Fed {
  src: RegisterSource;
  id: RegisterColumn;
  /** The keys of the sheet's source columns (not the id). */
  cols: Set<string>;
}

const empty = (v: unknown) => v === undefined || v === null || v === "";
const maxRowsOf = (n: number | undefined) => {
  const max = n ?? REGISTER_SOURCE_MAX_ROWS;
  if (!Number.isInteger(max) || max < 1 || max > 1_000_000)
    throw new RangeError("maxRows is 1 to 1,000,000");
  return max;
};
const assertAsOf = (at: Date) => {
  if (!(at instanceof Date) || Number.isNaN(at.getTime())) throw new RangeError("asOf is a date");
};
const sourceKey = (code: string, sheet: string) => `${code}\u0000${sheet}`;
const SOURCE_UNIQUE = "row_version_source_current_idx";
/** A second current row for one record (registers/0005) is a conflict, not a database error. */
const uniqueSource = (e: unknown): never => {
  const err = e as { code?: string; constraint?: string };
  if (err?.code === "23505" && err.constraint === SOURCE_UNIQUE)
    throw new ConflictError("a register row for this source record exists: correct it");
  throw e;
};

export class RegisterStore {
  private readonly defs = new Map<string, RegisterDefinition>();
  private readonly sources = new Map<string, RegisterSource>();
  private readonly now: () => Date;

  constructor(private readonly o: RegisterStoreOptions) {
    this.now = o.now ?? (() => new Date());
  }

  /**
   * Register a definition (the latest version per code is the one written with). A REGULATED
   * column needs `fieldCrypto` (its values are sealed), and a `lookup` column `blindIndex` too;
   * otherwise the definition is refused, as the store's `data` column is CONFIDENTIAL.
   */
  define(definition: RegisterDefinition): this {
    const d = RegisterDefinition.parse(definition);
    const sealable = (c: RegisterColumn) =>
      c.dataClass === "REGULATED" && !!this.o.fieldCrypto && (!c.lookup || !!this.o.blindIndex);
    const too = d.sheets.flatMap((s) =>
      s.columns
        .filter((c) => !STORABLE.has(c.dataClass) && !sealable(c))
        .map((c) => `${s.name}.${c.key}`),
    );
    if (too.length)
      throw new RegisterError(
        "definition_invalid",
        too.map((column) => ({ reason: "type", column })),
      );
    checkDerived(d);
    this.defs.set(d.code, d);
    return this;
  }

  /**
   * Feed a sheet from a product's own records (PR-FBX-66). The definition must be registered
   * first; the id column must be an entered `text` or `integer` column that is not REGULATED.
   */
  source(src: RegisterSource): this {
    if (typeof src?.rows !== "function") throw new TypeError("a register source reads rows");
    const d = this.def(src.code);
    this.fed(d, registerSheet(d, src.sheet), src);
    this.sources.set(sourceKey(d.code, src.sheet), src);
    return this;
  }

  /** The sheet's source with its id and source columns, read against the latest definition. */
  private fed(d: RegisterDefinition, s: RegisterSheet, given?: RegisterSource): Fed | null {
    const src = given ?? this.sources.get(sourceKey(d.code, s.name));
    if (!src) return null;
    const id = s.columns.find((c) => c.key === src.idColumn);
    if (!id || !["text", "integer"].includes(id.type) || id.dataClass === "REGULATED" || id.derived)
      throw new RegisterError("definition_invalid", [
        { reason: "type", column: `${s.name}.${src.idColumn}` },
      ]);
    const cols = new Set(
      s.columns.filter((c) => c.source && !c.derived && c.key !== id.key).map((c) => c.key),
    );
    // The period lock reads a manual row's own period (PR-FBX-67), so it is not a source column.
    if (s.periodColumn && cols.has(s.periodColumn))
      throw new RegisterError("definition_invalid", [
        { reason: "source_column", column: `${s.name}.${s.periodColumn}` },
      ]);
    return { src, id, cols };
  }

  /**
   * A manual row of a source-fed sheet: no source column, the record's id given; checked as the
   * sheet with its source columns optional. Returns the record's id.
   */
  private manualRow(s: RegisterSheet, fed: Fed, data: Readonly<Record<string, unknown>>): string {
    const problems: RegisterRowProblem[] = [...fed.cols]
      .filter((k) => !empty(data[k]))
      .map((column) => ({ reason: "source_column", column }));
    if (problems.length) throw new RegisterError("row_invalid", problems);
    assertRow(
      {
        ...s,
        columns: s.columns.map((c) =>
          fed.cols.has(c.key)
            ? { ...c, required: false }
            : c.key === fed.id.key
              ? { ...c, required: true }
              : c,
        ),
      },
      data,
    );
    return String(data[fed.id.key]);
  }

  /** Refuse a second row for one record among current and pending rows (other than `rowId`). */
  private async assertOneRow(
    tx: Tx,
    code: string,
    sheet: string,
    sourceId: string,
    rowId: string,
  ): Promise<void> {
    const r = await tx.query(
      `select 1 from registers.row_version
        where register_code = $1 and sheet = $2 and source_id = $3 and row_id <> $4
          and state in ('current', 'pending') limit 1`,
      [code, sheet, sourceId, rowId],
    );
    if (r.rows.length)
      throw new ConflictError("a register row for this source record exists: correct it");
  }

  private def(code: string): RegisterDefinition {
    const d = this.defs.get(code);
    if (!d)
      throw new RegisterError("definition_invalid", [
        { reason: "sheet_unknown", sheet: code, columns: [] },
      ]);
    return d;
  }

  /**
   * The row with its derived columns computed as of now, and the constants they read; a value given
   * for a derived column is refused.
   */
  private async derived(
    tx: Tx,
    d: RegisterDefinition,
    s: RegisterSheet,
    sheet: string,
    data: Record<string, unknown>,
  ): Promise<{ full: Record<string, unknown>; constants: Used | null }> {
    assertNoDerivedGiven(s, data);
    // A source-fed sheet's derived columns read the record too: computed when merged, not stored.
    if (!hasDerived(s) || this.sources.has(sourceKey(d.code, sheet)))
      return { full: data, constants: null };
    const o = await this.deriveOptionsIn(tx, d.code, this.now());
    const full = deriveRow(d, sheet, data, o);
    // Kept only where they differ from tenant to tenant. A store without `tenantConstants` writes and
    // asks for approval exactly as before, so it needs no migration and mixes with older processes.
    if (!this.o.derive?.tenantConstants) return { full, constants: null };
    const read = constantsOf(s).flatMap((k) => {
      const v = o.constants?.[k];
      return v === undefined ? [] : [[k, v] as const];
    });
    const constants = read.length ? Object.fromEntries(read) : null;
    if (constants && JSON.stringify(constants).length > MAX_CONSTANTS_CHARS)
      throw new RangeError("the constants of a row are values, not lists of text");
    return { full, constants };
  }

  /**
   * What `deriveRow` and `registerExport`'s `derive` need for `code` as of `at`: `TODAY()` is
   * `at`'s date in the store's time zone. An export passes its as-of instant, so every derived
   * figure is recomputed, never read back from a stored version. Refused in a store with
   * `tenantConstants`, whose values need a tenant: use `deriveOptionsFor`.
   */
  deriveOptions(code: string, at: Date): DeriveOptions {
    if (this.o.derive?.tenantConstants)
      throw new ConflictError("this store has constants for each tenant: use deriveOptionsFor");
    return this.optionsOf(this.o.derive?.constants?.(code), at);
  }

  /** The same with the constants of the context's own tenant (`tenantConstants`). */
  deriveOptionsFor(ctx: KernelContext, code: string, at: Date): Promise<DeriveOptions> {
    return this.o.kernel.read(ctx, (tx) => this.deriveOptionsIn(tx, code, at));
  }

  private async deriveOptionsIn(tx: Tx, code: string, at: Date): Promise<DeriveOptions> {
    const shared = this.o.derive?.constants?.(code);
    const own = await this.o.derive?.tenantConstants?.(tx, code, at);
    return this.optionsOf(shared || own ? { ...shared, ...own } : undefined, at);
  }

  private optionsOf(constants: Used | undefined, at: Date): DeriveOptions {
    return {
      today: dateIn(at, this.o.derive?.timeZone),
      ...(this.o.derive?.calendar ? { calendar: this.o.derive.calendar } : {}),
      ...(constants ? { constants } : {}),
    };
  }

  /** The policy to register for `REGISTER_ROW_ACTION`: its executor makes the pending version current. */
  approvalPolicy(base: Omit<ActionPolicy, "execute" | "autoExecute"> = {}): ActionPolicy {
    return {
      ...base,
      autoExecute: true,
      execute: async (tx, payload, request) => {
        const rowId = payload["row_id"];
        const version = payload["version"];
        if (typeof rowId !== "string" || typeof version !== "number")
          throw new ConflictError("not a register row approval");
        const r = await tx.query<Row>(
          "select * from registers.row_version where row_id = $1 and version = $2 for update",
          [rowId, version],
        );
        const row = r.rows[0];
        if (
          !row ||
          row.approval_id !== request.id ||
          request.payloadDigest !== canonicalDigest(approvalPayload(row))
        )
          throw new ConflictError("the approval request does not cover this row version");
        if (row.state !== "pending") return;
        await this.promote(tx, row);
      },
    };
  }

  /** Write a new row (version 1), current at once or pending its approval. */
  async create(
    ctx: KernelContext,
    code: string,
    sheet: string,
    input: RowChangeInput,
  ): Promise<RegisterRowVersion> {
    const d = this.def(code);
    const s = registerSheet(d, sheet);
    const fed = this.fed(d, s);
    if (input.approval && !this.o.approvals)
      throw new ConflictError("this store has no approvals engine");
    const rowId = newId("rrw");
    const retainUntil = new Date(this.now().getTime() + d.retention.years * YEAR_MS);
    return this.o.kernel
      .mutate(
        ctx,
        async (tx) => {
          const { full, constants } = await this.derived(tx, d, s, sheet, input.data);
          const sourceId = fed ? this.manualRow(s, fed, full) : null;
          if (!fed) assertRow(s, full);
          const data = stored(s.columns, full);
          if (sourceId !== null) await this.assertOneRow(tx, d.code, sheet, sourceId, rowId);
          return this.write(tx, {
            rowId,
            version: 1,
            def: d,
            sheet,
            data,
            retainUntil,
            approval: input.approval,
            postClose: await this.postClose(tx, d.code, s, [full], input.approval),
            sourceId,
            constants,
          });
        },
        { action: "registers.row.create" },
      )
      .catch(uniqueSource);
  }

  /** A correction: a new version of the row, its retention kept from version 1. */
  async correct(
    ctx: KernelContext,
    rowId: string,
    input: RowChangeInput,
  ): Promise<RegisterRowVersion> {
    if (!ROW_ID.test(rowId)) throw new NotFoundError("register row");
    if (input.approval && !this.o.approvals)
      throw new ConflictError("this store has no approvals engine");
    return this.o.kernel
      .mutate(
        ctx,
        async (tx) => {
          const r = await tx.query<Row>(
            "select * from registers.row_version where row_id = $1 order by version desc for update",
            [rowId],
          );
          const latest = r.rows[0];
          if (!latest) throw new NotFoundError("register row");
          if (r.rows.some((x) => x.state === "pending"))
            throw new ConflictError("a change to this row is awaiting approval");
          const d = this.def(latest.register_code);
          const s = registerSheet(d, latest.sheet);
          const fed = this.fed(d, s);
          const { full, constants } = await this.derived(tx, d, s, latest.sheet, input.data);
          const sourceId = fed ? this.manualRow(s, fed, full) : null;
          if (!fed) assertRow(s, full);
          if (sourceId !== null) await this.assertOneRow(tx, d.code, latest.sheet, sourceId, rowId);
          // A correction is post-close when either the row's period or its new one is closed.
          const current = r.rows.find((x) => x.state === "current");
          return this.write(tx, {
            rowId,
            version: latest.version + 1,
            def: d,
            sheet: latest.sheet,
            data: stored(s.columns, full),
            retainUntil: r.rows[r.rows.length - 1]!.retain_until,
            approval: input.approval,
            postClose: await this.postClose(
              tx,
              d.code,
              s,
              current ? [full, current.data] : [full],
              input.approval,
            ),
            sourceId,
            constants,
          });
        },
        { action: "registers.row.correct" },
      )
      .catch(uniqueSource);
  }

  /**
   * Bring a pending version in line with its approval: `rejected` when the request was rejected,
   * cancelled or expired. Approval itself arrives through `approvalPolicy`'s executor.
   */
  async refreshApproval(ctx: KernelContext, rowId: string): Promise<RegisterRowVersion | null> {
    if (!this.o.approvals) throw new ConflictError("this store has no approvals engine");
    const pending = (await this.versions(ctx, rowId)).find((v) => v.state === "pending");
    if (!pending?.approvalId) return null;
    const apr = await this.o.approvals.get(ctx, pending.approvalId);
    if (!["rejected", "cancelled", "expired"].includes(apr.state)) return pending;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<Row>(
          `update registers.row_version set state = 'rejected', updated_at = now()
            where row_id = $1 and version = $2 and state = 'pending' returning *`,
          [rowId, pending.version],
        );
        const row = r.rows[0] ?? (await this.lockVersion(tx, rowId, pending.version));
        await this.ledger(tx, "registers.row.reject", row, { approval_state: apr.state });
        return toVersion({ ...row, sealed_keys: pending.sealed });
      },
      { action: "registers.row.reject" },
    );
  }

  /** The row's current version. */
  async get(ctx: KernelContext, rowId: string): Promise<RegisterRowVersion> {
    const v = (await this.versions(ctx, rowId)).find((x) => x.state === "current");
    if (!v) throw new NotFoundError("register row");
    return v;
  }

  /** Every version of the row, newest first. */
  async versions(ctx: KernelContext, rowId: string): Promise<RegisterRowVersion[]> {
    if (!ROW_ID.test(rowId)) throw new NotFoundError("register row");
    const rows = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<Row>(`${SELECT_VERSION} where v.row_id = $1 order by v.version desc`, [
            rowId,
          ])
        ).rows,
    );
    if (!rows.length) throw new NotFoundError("register row");
    return rows.map(toVersion);
  }

  /** The row's history: its versions (newest first) and its ledger entries (oldest first). */
  async history(
    ctx: KernelContext,
    rowId: string,
  ): Promise<{ versions: RegisterRowVersion[]; ledger: readonly unknown[] }> {
    const versions = await this.versions(ctx, rowId);
    const ledger = this.o.ledger ? await this.o.ledger.history(ctx, rowId) : [];
    return { versions, ledger };
  }

  /** Current rows of one sheet, filtered on column values, by row id, with a keyset cursor. */
  async list(ctx: KernelContext, q: RegisterListQuery): Promise<RegisterPage> {
    const d = this.def(q.code);
    const s = registerSheet(d, q.sheet);
    const limit = q.limit ?? 50;
    if (!Number.isInteger(limit) || limit < 1 || limit > 200)
      throw new RangeError("limit is 1 to 200");
    const where = Object.entries(q.where ?? {});
    if (where.length > 8) throw new RangeError("at most 8 filters");
    for (const [k, v] of where) {
      const c = s.columns.find((x) => x.key === k);
      if (!c) throw new RegisterError("row_invalid", [{ reason: "unknown_key", column: k }]);
      if (!["string", "number", "boolean"].includes(typeof v))
        throw new RegisterError("row_invalid", [{ reason: "type", column: k }]);
      if (c.dataClass === "REGULATED" && (!c.lookup || typeof v === "boolean"))
        throw new RangeError(`${k} is sealed and has no lookup`);
    }
    let after: string | null = null;
    if (q.cursor) {
      const c = dec(q.cursor) as { a?: unknown; c?: unknown; s?: unknown } | null;
      if (!c || typeof c.a !== "string" || c.c !== q.code || c.s !== q.sheet || !ROW_ID.test(c.a))
        throw new RangeError("invalid cursor");
      after = c.a;
    }
    const rows = await this.o.kernel.read(ctx, async (tx) => {
      const params: unknown[] = [q.code, q.sheet, after, limit + 1];
      const filters = where.map(([k, v]) => {
        const c = s.columns.find((x) => x.key === k)!;
        if (c.dataClass === "REGULATED") {
          const cands = this.o.blindIndex!.candidates(
            ctx.tenantId,
            lookupValue(d.code, k, v as string | number),
          );
          params.push(
            k,
            cands.map((x) => x.value),
            cands.map((x) => x.version),
          );
          const n = params.length;
          return `and exists (select 1 from registers.row_sealed s
                   where s.tenant_id = v.tenant_id and s.row_id = v.row_id and s.version = v.version
                     and s.column_key = $${n - 2}
                     and (s.lookup_index, s.lookup_version) in
                         (select * from unnest($${n - 1}::text[], $${n}::text[])))`;
        }
        params.push(JSON.stringify({ [k]: v }));
        return `and v.data @> $${params.length}::jsonb`;
      });
      return (
        await tx.query<Row>(
          `${SELECT_VERSION}
            where v.register_code = $1 and v.sheet = $2 and v.state = 'current'
              and ($3::text is null or v.row_id > $3)
              ${filters.join(" ")}
            order by v.row_id limit $4`,
          params,
        )
      ).rows;
    });
    const page = rows.slice(0, limit);
    return {
      items: page.map(toVersion),
      nextCursor:
        rows.length > limit
          ? enc({ a: page[page.length - 1]!.row_id, c: q.code, s: q.sheet })
          : null,
    };
  }

  /**
   * A source-fed sheet as of `asOf` (PR-FBX-66): every record the source gives, in its order, with
   * the current manual version of the same id merged over it, then the orphans (manual rows whose
   * record the source no longer gives, by row id). Read in one transaction, the source under the
   * caller's RLS. Refused: a source row without its id, with an id given twice, with a column that
   * is not its own (`source_column`) or a value its column cannot hold; more than `maxRows` rows
   * (default `REGISTER_SOURCE_MAX_ROWS`).
   */
  async listAsOf(
    ctx: KernelContext,
    q: { code: string; sheet: string; asOf: Date; maxRows?: number },
  ): Promise<RegisterSourcedRow[]> {
    const d = this.def(q.code);
    const s = registerSheet(d, q.sheet);
    const fed = this.fed(d, s);
    if (!fed) throw new ConflictError(`${d.code} ${s.name} has no source`);
    const max = maxRowsOf(q.maxRows);
    assertAsOf(q.asOf);
    return this.o.kernel.read(ctx, (tx) => this.merged(tx, d, s, fed, q.asOf, max));
  }

  /**
   * Every sheet of a register as `registerExport` takes it (`RegisterRows`), as of `asOf`, in one
   * transaction: a source-fed sheet merged as `listAsOf` gives it, any other sheet's current rows.
   * Orphaned manual rows are not in `rows` but named in `orphans` (row ids by sheet), for the
   * product to settle. Sealed (REGULATED) values are not opened; pass `derive` to `registerExport`
   * for the derived columns of sheets without a source.
   */
  async exportRows(
    ctx: KernelContext,
    q: { code: string; asOf: Date; maxRows?: number },
  ): Promise<{
    rows: Record<string, Array<Record<string, unknown>>>;
    orphans: Record<string, string[]>;
  }> {
    const d = this.def(q.code);
    const max = maxRowsOf(q.maxRows);
    assertAsOf(q.asOf);
    return this.o.kernel.read(ctx, async (tx) => {
      const rows: Record<string, Array<Record<string, unknown>>> = {};
      const orphans: Record<string, string[]> = {};
      for (const s of d.sheets) {
        const fed = this.fed(d, s);
        if (fed) {
          const merged = await this.merged(tx, d, s, fed, q.asOf, max);
          rows[s.name] = merged.filter((x) => !x.orphan).map((x) => x.data);
          const o = merged.filter((x) => x.orphan).map((x) => x.manual!.rowId);
          if (o.length) orphans[s.name] = o;
        } else {
          rows[s.name] = (await this.currentRows(tx, d.code, s.name, max)).map((r) => r.data);
        }
      }
      return { rows, orphans };
    });
  }

  private async currentRows(tx: Tx, code: string, sheet: string, max: number): Promise<Row[]> {
    const r = await tx.query<Row>(
      `${SELECT_VERSION} where v.register_code = $1 and v.sheet = $2 and v.state = 'current'
        order by v.row_id limit $3`,
      [code, sheet, max + 1],
    );
    if (r.rows.length > max) throw new RangeError(`more than ${max} rows in ${code} ${sheet}`);
    return r.rows;
  }

  private async merged(
    tx: Tx,
    d: RegisterDefinition,
    s: RegisterSheet,
    fed: Fed,
    asOf: Date,
    max: number,
  ): Promise<RegisterSourcedRow[]> {
    const own: RegisterSheet = {
      ...s,
      columns: s.columns
        .filter((c) => fed.cols.has(c.key) || c.key === fed.id.key)
        .map((c) => ({ ...c, required: c.key === fed.id.key })),
    };
    const records = new Map<string, Record<string, unknown>>();
    for await (const rec of fed.src.rows(tx, asOf)) {
      if (records.size >= max) throw new RangeError(`more than ${max} rows in ${d.code} ${s.name}`);
      const problems = rowProblems(own, rec).map((p) =>
        p.reason === "unknown_key" && s.columns.some((c) => c.key === p.column)
          ? { ...p, reason: "source_column" as const }
          : p,
      );
      if (problems.length) throw new RegisterError("row_invalid", problems);
      const id = String(rec[fed.id.key]);
      if (records.has(id))
        throw new RegisterError("row_invalid", [
          { reason: "source_column", column: fed.id.key, detail: "the source gave one id twice" },
        ]);
      records.set(id, rec);
    }
    const manual = new Map<string, Row>();
    const orphans: Row[] = [];
    for (const m of await this.currentRows(tx, d.code, s.name, max)) {
      const v = m.data[fed.id.key];
      const id = m.source_id ?? (empty(v) ? null : String(v));
      if (id === null || !records.has(id) || manual.has(id)) orphans.push(m);
      else manual.set(id, m);
    }
    const derive = hasDerived(s) ? await this.deriveOptionsIn(tx, d.code, asOf) : null;
    const full = (data: Record<string, unknown>) =>
      derive ? deriveRow(d, s.name, data, derive) : data;
    const manualOf = (m: Row) => {
      const out: Record<string, unknown> = {};
      for (const c of s.columns)
        if (!fed.cols.has(c.key) && !c.derived && m.data[c.key] !== undefined)
          out[c.key] = m.data[c.key];
      return out;
    };
    const out: RegisterSourcedRow[] = [];
    for (const [id, rec] of records) {
      const m = manual.get(id);
      out.push({
        sourceId: id,
        data: full({ ...(m ? manualOf(m) : {}), ...rec }),
        manual: m ? toVersion(m) : null,
        orphan: false,
      });
    }
    for (const m of orphans) {
      const v = m.data[fed.id.key];
      out.push({
        sourceId: m.source_id ?? (empty(v) ? null : String(v)),
        // No record to read: its manual columns alone, nothing derived.
        data: manualOf(m),
        manual: toVersion(m),
        orphan: true,
      });
    }
    return out;
  }

  /**
   * Open sealed REGULATED values of one version (the current one unless `version` is given).
   * Refused (`RegisterRevealRefused`) without a `revealRule`, when it says no, and for platform
   * roles; an agent gets `IPB-SEC-004`. Each reveal writes `REGISTER_REVEAL_ACTION` to the ledger
   * in the same transaction, naming the columns and the purpose, never a value. A requested
   * column that this version holds no value for is absent from the result.
   */
  async reveal(
    ctx: KernelContext,
    rowId: string,
    input: RevealInput,
  ): Promise<Record<string, unknown>> {
    const crypto = this.o.fieldCrypto;
    if (!crypto) throw new ConflictError("this store has no field encryption");
    const purpose = typeof input.purpose === "string" ? input.purpose.trim() : "";
    if (purpose.length < 1 || purpose.length > 200)
      throw new RangeError("purpose is 1 to 200 characters");
    const columns = [...new Set(input.columns)];
    if (columns.length < 1 || columns.length > 64) throw new RangeError("1 to 64 columns");
    if (ctx.principal.type === "agent")
      throw new IpbError("IPB-SEC-004", { detail: "an agent never opens sealed register values" });
    if (ctx.principal.roles.some((r) => r.startsWith("PLT_")))
      throw new RegisterRevealRefused("platform_role");
    const all = await this.versions(ctx, rowId);
    const v =
      input.version === undefined
        ? all.find((x) => x.state === "current")
        : all.find((x) => x.version === input.version);
    if (!v) throw new NotFoundError("register row");
    const s = registerSheet(this.def(v.registerCode), v.sheet);
    for (const k of columns) {
      const c = s.columns.find((x) => x.key === k);
      if (!c || c.dataClass !== "REGULATED") throw new RangeError(`${k} is not a sealed column`);
    }
    if (!this.o.revealRule) throw new RegisterRevealRefused("no_rule");
    const request: RegisterRevealRequest = {
      code: v.registerCode,
      sheet: v.sheet,
      rowId,
      version: v.version,
      columns,
      purpose,
    };
    if ((await this.o.revealRule(ctx, request)) !== true) throw new RegisterRevealRefused("rule");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query<SealedRow>(
          `select column_key, value_enc, value_key_id, value_alg from registers.row_sealed
            where row_id = $1 and version = $2 and column_key = any($3::text[])`,
          [rowId, v.version, columns],
        );
        const out: Record<string, unknown> = {};
        for (const x of r.rows) {
          const text = await crypto.decryptFieldText(
            tx.ctx.tenantId,
            {
              enc: new Uint8Array(x.value_enc),
              keyId: x.value_key_id,
              alg: x.value_alg as "aes-256-gcm",
            },
            sealedAt(rowId, v.version, x.column_key),
          );
          out[x.column_key] = JSON.parse(text) as unknown;
        }
        await this.o.audit.record(tx, {
          action: REGISTER_REVEAL_ACTION,
          resourceType: "register_row",
          resourceId: rowId,
          after: {
            register_code: v.registerCode,
            sheet: v.sheet,
            version: v.version,
            columns: [...columns].sort(),
            purpose,
          },
          businessIds: [rowId],
        });
        return out;
      },
      { action: REGISTER_REVEAL_ACTION },
    );
  }

  // ------------------------------------------------------------- period lock

  /**
   * Close `sheet`'s periods up to and including `until` (an ISO day; PR-FBX-67). The close only
   * ever moves later, and the database refuses anything else. With an approvals engine it is a
   * request on `REGISTER_PERIOD_ACTION` at the store's close class (default R2), and
   * `periodApprovalPolicy`'s executor closes it; without one it closes at once. Ledgered either way.
   */
  async closePeriod(
    ctx: KernelContext,
    code: string,
    sheet: string,
    until: string,
    opts: { summary?: string } = {},
  ): Promise<RegisterPeriodClose> {
    const d = this.def(code);
    const s = registerSheet(d, sheet);
    if (!s.periodColumn) throw new RegisterPeriodClosed("no_period_column", null);
    if (!ISO_DAY.test(until) || new Date(`${until}T00:00:00Z`).toISOString().slice(0, 10) !== until)
      throw new RegisterError("row_invalid", [{ reason: "type", column: "until" }]);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const was = await this.lockedUntil(tx, code, sheet, "exclusive");
        if (was !== null && until <= was) throw new RegisterPeriodClosed("not_later", was);
        if (!this.o.approvals) return this.close(tx, code, sheet, until);
        const payload = { register_code: code, sheet, closed_until: until };
        const { id } = await this.o.approvals.request(tx, {
          action: REGISTER_PERIOD_ACTION,
          riskClass: this.o.periodLock?.closeRiskClass ?? "R2",
          payload,
          payloadDataClass: "INTERNAL",
          summary: opts.summary ?? `${code} ${sheet}: close up to ${until}`,
        });
        await this.o.audit.record(tx, {
          action: "registers.period.request",
          resourceType: "register_period",
          resourceId: `${code}/${sheet}`,
          after: { ...payload, approval_id: id },
          businessIds: [`${code}/${sheet}`],
        });
        // An auto-executed request has closed it already; read the lock back.
        const now = await this.lockedUntil(tx, code, sheet, "none");
        return {
          registerCode: code,
          sheet,
          closedUntil: until,
          state: now !== null && now >= until ? "closed" : "pending",
          approvalId: id,
        };
      },
      { action: REGISTER_PERIOD_ACTION },
    );
  }

  /** The policy to register for `REGISTER_PERIOD_ACTION`: its executor closes the period. */
  periodApprovalPolicy(base: Omit<ActionPolicy, "execute" | "autoExecute"> = {}): ActionPolicy {
    return {
      ...base,
      autoExecute: true,
      execute: async (tx, payload, request) => {
        const code = payload["register_code"];
        const sheet = payload["sheet"];
        const until = payload["closed_until"];
        if (
          typeof code !== "string" ||
          typeof sheet !== "string" ||
          typeof until !== "string" ||
          request.payloadDigest !==
            canonicalDigest({ register_code: code, sheet, closed_until: until })
        )
          throw new ConflictError("not a register period close");
        const was = await this.lockedUntil(tx, code, sheet, "exclusive");
        if (was !== null && until <= was) return; // a later close got there first
        await this.close(tx, code, sheet, until);
      },
    };
  }

  /** The last closed day of `sheet`, or null while none is closed. */
  async closedUntil(ctx: KernelContext, code: string, sheet: string): Promise<string | null> {
    return this.o.kernel.read(ctx, (tx) => this.lockedUntil(tx, code, sheet, "none"));
  }

  /**
   * The sheet's last closed day. `lock` takes the sheet's transaction lock first: `exclusive` for
   * a close, `shared` for a write, so a close (even the sheet's first, with no row yet to lock)
   * never slips in under a write in flight, while writes do not wait on each other.
   */
  private async lockedUntil(
    tx: Tx,
    code: string,
    sheet: string,
    lock: "exclusive" | "shared" | "none",
  ): Promise<string | null> {
    if (lock !== "none")
      await tx.query(
        `select pg_advisory_xact_lock${lock === "shared" ? "_shared" : ""}(
           hashtextextended('registers.period_lock/' || $1 || '/' || $2 || '/' || $3, 0))`,
        [tx.ctx.tenantId, code, sheet],
      );
    const r = await tx.query<{ closed_until: string }>(
      `select closed_until::text as closed_until from registers.period_lock
        where register_code = $1 and sheet = $2`,
      [code, sheet],
    );
    return r.rows[0]?.closed_until ?? null;
  }

  private async close(
    tx: Tx,
    code: string,
    sheet: string,
    until: string,
  ): Promise<RegisterPeriodClose> {
    await tx.query(
      `insert into registers.period_lock (tenant_id, register_code, sheet, closed_until, closed_by)
       values ($1, $2, $3, $4::date, $5)
       on conflict (tenant_id, register_code, sheet)
       do update set closed_until = excluded.closed_until, closed_by = excluded.closed_by,
                     closed_at = now()`,
      [tx.ctx.tenantId, code, sheet, until, tx.ctx.principal.id],
    );
    await this.o.audit.record(tx, {
      action: REGISTER_PERIOD_ACTION,
      resourceType: "register_period",
      resourceId: `${code}/${sheet}`,
      after: { register_code: code, sheet, closed_until: until },
      businessIds: [`${code}/${sheet}`],
    });
    return { registerCode: code, sheet, closedUntil: until, state: "closed", approvalId: null };
  }

  /**
   * Whether a write of `rows` (the new row, and for a correction the current one) touches a closed
   * period; if it does, the change must carry an approval of at least the post-close class. It
   * holds the sheet's shared lock, so a close waits for the write (see `lockedUntil`).
   */
  private async postClose(
    tx: Tx,
    code: string,
    s: RegisterSheet,
    rows: readonly Record<string, unknown>[],
    approval: RowChangeInput["approval"],
  ): Promise<boolean> {
    if (!s.periodColumn) return false;
    const until = await this.lockedUntil(tx, code, s.name, "shared");
    if (until === null) return false;
    const key = s.periodColumn;
    const closed = rows.some((r) => typeof r[key] === "string" && (r[key] as string) <= until);
    if (!closed) return false;
    const least = this.o.periodLock?.postCloseRiskClass ?? "R3";
    if (!approval || RISK_RANK[approval.riskClass] < RISK_RANK[least])
      throw new RegisterPeriodClosed("approval_needed", until);
    return true;
  }

  // ------------------------------------------------------------------ helpers

  private async write(
    tx: Tx,
    w: {
      rowId: string;
      version: number;
      def: RegisterDefinition;
      sheet: string;
      data: ReturnType<typeof stored>;
      retainUntil: Date;
      approval: RowChangeInput["approval"];
      postClose: boolean;
      sourceId?: string | null;
      constants?: Used | null;
    },
  ): Promise<RegisterRowVersion> {
    const sealed: Array<{ col: RegisterColumn; enc: Uint8Array; keyId: string; alg: string }> = [];
    for (const [col, value] of w.data.regulated) {
      const f = await this.o.fieldCrypto!.encryptField(
        tx.ctx.tenantId,
        "REGULATED",
        JSON.stringify(value),
        sealedAt(w.rowId, w.version, col.key),
      );
      sealed.push({ col, enc: f.enc, keyId: f.keyId, alg: f.alg });
    }
    const digest = sealed.length
      ? canonicalDigest({
          data: w.data.plain,
          sealed: Object.fromEntries(sealed.map((x) => [x.col.key, sha256Hex(x.enc)])),
        })
      : canonicalDigest(w.data.plain);
    // Named only when set, so that a deploy may come before 0003 and 0004. 0006 comes before
    // the first store with `tenantConstants`.
    const extra: Array<[string, unknown]> = [
      ...(w.postClose ? [["post_close", true] as [string, unknown]] : []),
      ...(w.sourceId ? [["source_id", w.sourceId] as [string, unknown]] : []),
      ...(w.constants ? [["constants", JSON.stringify(w.constants)] as [string, unknown]] : []),
    ];
    const ins = await tx.query<Row>(
      `insert into registers.row_version
         (tenant_id, row_id, version, register_code, definition_version, sheet, data, data_sha256,
          state, retain_until, created_by${extra.map(([c]) => `, ${c}`).join("")})
       values ($1, $2, $3, $4, $5, $6, $7::jsonb, $8, 'pending', $9, $10${extra.map((_, i) => `, $${11 + i}`).join("")})
       returning *`,
      [
        tx.ctx.tenantId,
        w.rowId,
        w.version,
        w.def.code,
        w.def.version,
        w.sheet,
        JSON.stringify(w.data.plain),
        digest,
        w.retainUntil,
        tx.ctx.principal.id,
        ...extra.map(([, v]) => v),
      ],
    );
    let row = ins.rows[0]!;
    for (const x of sealed) {
      const idx = x.col.lookup
        ? this.o.blindIndex!.index(
            tx.ctx.tenantId,
            lookupValue(w.def.code, x.col.key, w.data.regulated.get(x.col) as string | number),
          )
        : null;
      await tx.query(
        `insert into registers.row_sealed
           (tenant_id, row_id, version, column_key, value_enc, value_key_id, value_alg,
            lookup_index, lookup_version, retain_until)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
        [
          tx.ctx.tenantId,
          w.rowId,
          w.version,
          x.col.key,
          Buffer.from(x.enc),
          x.keyId,
          x.alg,
          idx?.value ?? null,
          idx?.version ?? null,
          w.retainUntil,
        ],
      );
    }
    const keys = sealed.map((x) => x.col.key).sort();
    if (w.approval) {
      const { id } = await this.o.approvals!.request(tx, {
        action: REGISTER_ROW_ACTION,
        riskClass: w.approval.riskClass,
        payload: approvalPayload(row),
        payloadDataClass: "CONFIDENTIAL",
        summary:
          w.approval.summary ??
          `${w.def.code} ${w.sheet}: version ${w.version}${w.postClose ? " (post-close)" : ""}`,
        ...(w.approval.levels ? { levels: w.approval.levels } : {}),
      });
      const u = await tx.query<Row>(
        "update registers.row_version set approval_id = $3, updated_at = now() where row_id = $1 and version = $2 returning *",
        [w.rowId, w.version, id],
      );
      row = u.rows[0]!;
      await this.ledger(tx, "registers.row.request", row);
      // The engine may have executed it already (an auto-executed request); read the state back.
      return toVersion({ ...(await this.lockVersion(tx, w.rowId, w.version)), sealed_keys: keys });
    }
    return toVersion({ ...(await this.promote(tx, row)), sealed_keys: keys });
  }

  /** Make a version current: the previous current one becomes superseded. */
  private async promote(tx: Tx, row: Row): Promise<Row> {
    await tx.query(
      `update registers.row_version set state = 'superseded', updated_at = now()
        where row_id = $1 and state = 'current'`,
      [row.row_id],
    );
    const r = await tx.query<Row>(
      `update registers.row_version set state = 'current', updated_at = now()
        where row_id = $1 and version = $2 and state = 'pending' returning *`,
      [row.row_id, row.version],
    );
    const next = r.rows[0]!;
    await this.ledger(
      tx,
      row.version === 1 ? "registers.row.create" : "registers.row.correct",
      next,
    );
    return next;
  }

  private async lockVersion(tx: Tx, rowId: string, version: number): Promise<Row> {
    const r = await tx.query<Row>(
      "select * from registers.row_version where row_id = $1 and version = $2 for update",
      [rowId, version],
    );
    if (!r.rows[0]) throw new NotFoundError("register row");
    return r.rows[0];
  }

  private async ledger(
    tx: Tx,
    action: string,
    row: Row,
    extra: Record<string, unknown> = {},
  ): Promise<void> {
    await this.o.audit.record(tx, {
      action,
      resourceType: "register_row",
      resourceId: row.row_id,
      after: {
        register_code: row.register_code,
        sheet: row.sheet,
        version: row.version,
        state: row.state,
        data_sha256: row.data_sha256,
        ...(row.post_close ? { post_close: true } : {}),
        ...(row.constants ? { constants_sha256: canonicalDigest(row.constants) } : {}),
        ...extra,
      },
      businessIds: [row.row_id],
    });
  }
}

/** What a row-change approval binds: the row, its version and the exact data. */
function approvalPayload(
  r: Pick<
    Row,
    "row_id" | "version" | "register_code" | "sheet" | "data_sha256" | "post_close" | "constants"
  >,
) {
  return {
    row_id: r.row_id,
    version: r.version,
    register_code: r.register_code,
    sheet: r.sheet,
    data_sha256: r.data_sha256,
    // Only when set, so a request made before 0003 or 0006 still matches its version.
    ...(r.post_close ? { post_close: true } : {}),
    ...(r.constants ? { constants_sha256: canonicalDigest(r.constants) } : {}),
  };
}
