// The staged import of a tenant's own files (PR-FBX-104, steps 2 to 4; R1-D-675; threat model §3.374).
//   add      the file is read and checked in memory, waits in quarantine for the virus scan only, is
//            sealed row by row, read back, and then the clear copy goes for good.
//   check    the dry run: it opens the sealed rows in parts and changes nothing but its findings.
//   read     opens rows for a purpose in words. The log is written and committed first.
//   close    nothing comes in any more. After the days, one person asks, a second approves, and the rows go.
// Nothing here writes a value of a file into a message, a finding, a log or the ledger.
import type { SettingsService } from "@infrabyx/config/settings";
import type { AppEnv } from "@infrabyx/contracts/env";
import { holdsAadhaarLike } from "@infrabyx/contracts/aadhaar";
import {
  INTAKE_MAX_BYTES,
  INTAKE_MAX_LISTED,
  INTAKE_MAX_ROWS,
  IntakeCheck,
  intakeTemplates,
  readIntakeFile,
  type IntakeFileRow,
  type IntakeRow,
  type IntakeTemplate,
} from "@infrabyx/contracts/intake";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { askLegalHolds, type LegalHoldCheck } from "@infrabyx/contracts/legal-hold";
import { scanDecision, type FileScanPort, type StoragePort } from "@infrabyx/contracts/ports";
import {
  blindIndex,
  deriveSubKey,
  FIELD_ALG,
  newId,
  sha256Hex,
  tenantBlindIndexKey,
  ulid,
  type BlindIndexRoot,
  type SecretKey,
} from "@infrabyx/crypto";
import {
  ConflictError,
  isAgentPrincipal,
  joinsAmbient,
  NotFoundError,
  PLATFORM_TENANT_ID,
  type ApprovalsEngine,
  type FieldCrypto,
} from "@infrabyx/tenancy";

export const INTAKE_SETTING = "connectors.intake.decisions";
/** Register its checkers with `ApprovalsEngine.register`; without that the tenant's own roles decide. */
export const INTAKE_DELETE_ACTION = "connectors.intake.delete";
export const INTAKE_MIN_RETAIN_DAYS = 30;
/** The most rows that one `read` opens. */
export const INTAKE_READ_ROWS = 1_000;

const ROWS_PER_WRITE = 2_000;
const ROWS_PER_DELETE = 10_000;
const PART_BYTES = 1024 * 1024;
/** After this a file that was never finished is taken as given up. */
const GIVEN_UP_MINUTES = 60;
/** The clear copy of a file that was given up is looked for again for so long: a write can come late. */
const LOOKED_FOR_HOURS = 24;
const NAME = /^[a-z][a-z0-9_]{0,59}$/;

export type IntakeBatchState = "draft" | "staged" | "checked" | "closed";
export type IntakeFileState = "taking" | "sealed" | "ready" | "refused";

export interface IntakeStoreOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** e.g. `finbyx`, as the platform's setting names it. */
  product: string;
  /** The owner's decision for this product, such as `R1-D-700`. Without it nothing is taken in. */
  enabled?: string;
  /** Reads the platform's own switch, `connectors.intake.decisions`. */
  settings: Pick<SettingsService, "get">;
  appEnv: AppEnv;
  templates: readonly IntakeTemplate[];
  /** Must be able to erase for good: a deleted file stays as a version in S3. */
  storage: StoragePort;
  scan: FileScanPort;
  fieldCrypto: Pick<FieldCrypto, "encryptField" | "decryptField">;
  /** The root of the blind indexes, and the one before it while old batches are left. */
  index: { current: BlindIndexRoot; previous?: BlindIndexRoot };
  approvals: Pick<ApprovalsEngine, "request" | "consumeIn">;
  /** Whether a batch is under a legal hold. A product without any answers with an empty list. */
  legalHolds: LegalHoldCheck;
  /** From the closing on; 30 or more. */
  retainDays?: number;
  /** The product's own rules, for each part of a dry run. */
  rules?: IntakeRules;
  /** The longest dry run, in minutes; 30 without it. */
  maxCheckMinutes?: number;
}

/** A finding of the product's own rules: a code and a place, never a value. */
export interface IntakeOwnFinding {
  rowNo: number;
  column?: string;
  code: string;
}

export type IntakeRules = (
  ctx: KernelContext,
  part: { batchId: string; template: string; rows: readonly IntakeFileRow[] },
) => Promise<readonly IntakeOwnFinding[]> | readonly IntakeOwnFinding[];

export interface IntakeBatch {
  id: string;
  state: IntakeBatchState;
  rehearsal: boolean;
  createdBy: string;
  createdAt: string;
  checkedAt: string | null;
  /** By template and code; the product's own codes begin with `own.`. Empty: nothing was found. */
  counts: Record<string, Record<string, number>> | null;
  closedAt: string | null;
  /** From then on its rows may be deleted. */
  deletableFrom: string | null;
  deleted: "no" | "running" | "done";
  files: IntakeStoredFile[];
}

export interface IntakeStoredFile {
  id: string;
  template: string;
  version: string;
  state: IntakeFileState;
  refusedFor: string | null;
  bytes: number;
  rows: number;
  addedBy: string;
  addedAt: string;
}

export interface IntakeStoredFinding {
  fileId: string;
  template: string;
  rowNo: number;
  column: string | null;
  code: string;
  /** Found by the product's own rules. */
  own: boolean;
}

/** The file is not taken in, and nothing of it is kept. */
export class IntakeRefusedError extends Error {
  override readonly name = "IntakeRefusedError";
  readonly status = 422;
  constructor(
    readonly reason: "infected" | "not_scanned" | "not_verified",
    readonly fileId: string,
  ) {
    super(`the file is refused: ${reason}`);
  }
}

interface FileRow {
  id: string;
  batch_id: string;
  template: string;
  version: string;
  state: IntakeFileState;
  clear_key: string | null;
  refused_for: string | null;
  file_hash: string;
  index_version: string;
  size_bytes: number;
  row_count: number;
  columns: string[];
  part_count: number | null;
  added_by: string;
  added_at: Date;
}
interface Sealed {
  row_no: number;
  sealed: Buffer;
  key_id: string;
}

class HeldError extends ConflictError {}

const iso = (d: Date | null) => (d ? new Date(d).toISOString() : null);
const text = (v: Uint8Array) => new TextDecoder().decode(v);

export class IntakeStore {
  private readonly templates: ReadonlyMap<string, IntakeTemplate>;
  private readonly retainDays: number;
  private readonly erase: NonNullable<StoragePort["eraseObject"]>;
  private readonly assertErasable: NonNullable<StoragePort["erasableKeys"]>;

  constructor(private readonly o: IntakeStoreOptions) {
    this.templates = new Map(intakeTemplates(o.templates).map((t) => [t.key, t]));
    if (!o.storage.eraseObject || !o.storage.erasableKeys)
      throw new TypeError("this storage adapter cannot erase a clear copy for good");
    this.erase = o.storage.eraseObject.bind(o.storage);
    this.assertErasable = o.storage.erasableKeys.bind(o.storage);
    if (typeof o.legalHolds !== "function") throw new TypeError("`legalHolds` is needed");
    this.retainDays = o.retainDays ?? INTAKE_MIN_RETAIN_DAYS;
    if (
      !Number.isInteger(this.retainDays) ||
      this.retainDays < INTAKE_MIN_RETAIN_DAYS ||
      this.retainDays > 3650
    )
      throw new RangeError("retainDays is a whole number from 30 to 3650");
  }

  /**
   * A new batch: the files that one import brings together. Outside production it must be a rehearsal,
   * with invented data.
   */
  async open(ctx: KernelContext, req: { rehearsal: boolean }): Promise<{ id: string }> {
    this.person(ctx);
    const decision = await this.decision();
    if (req.rehearsal !== true) this.assertProduction();
    const id = newId("itb");
    await this.mutate(ctx, "connectors.intake.open", id, async (tx) => {
      await tx.query(
        `insert into connectors.intake_batch (id, tenant_id, product, rehearsal, retain_days, decision, created_by)
         values ($1, $2, $3, $4, $5, $6, $7)`,
        [
          id,
          ctx.tenantId,
          this.o.product,
          req.rehearsal === true,
          this.retainDays,
          decision,
          ctx.principal.id,
        ],
      );
      return { rehearsal: req.rehearsal === true, retain_days: this.retainDays, decision };
    });
    return { id };
  }

  /**
   * Takes one file in, for one template of the batch. Not inside a transaction of yours
   * (`kernel.ambient`): what it notes on the way must stay when the rest fails. `IntakeFileError` and
   * `IntakeRefusedError` refuse the whole file, and nothing of it is kept. After any other failure the
   * clear copy may still be in quarantine: `tidy` settles that.
   */
  async add(
    ctx: KernelContext,
    req: { batchId: string; template: string; bytes: Uint8Array },
  ): Promise<IntakeStoredFile> {
    this.person(ctx);
    this.alone(ctx);
    await this.decision();
    const t = this.template(req.template);
    // Read first, in memory: a file with an Aadhaar number never reaches a disk.
    const rows = readIntakeFile(t, req.bytes, {
      maxBytes: INTAKE_MAX_BYTES,
      maxRows: INTAKE_MAX_ROWS,
    });
    const id = newId("itf");
    const key = `tenant/${ctx.tenantId}/intake/${ulid()}`;
    const sha256 = sha256Hex(req.bytes);
    const index = this.batchKey(ctx.tenantId, req.batchId);
    // A store that cannot erase for good says so here, before a clear copy exists: its option is off, or
    // a bucket has no versioning.
    await this.assertErasable(ctx.tenantId, { limit: 1 });
    // Noted before it is written, so that no clear copy can be forgotten.
    await this.mutate(ctx, "connectors.intake.take", req.batchId, async (tx) => {
      const b = await tx.query<{
        state: IntakeBatchState;
        rehearsal: boolean;
        product: string;
        there: boolean;
      }>(
        `select b.state, b.rehearsal, b.product, exists (select 1 from connectors.intake_file f
                                  where f.batch_id = b.id and f.template = $3 and f.state <> 'refused') as there
           from connectors.intake_batch b where b.id = $1 and b.tenant_id = $2 for no key update of b`,
        [req.batchId, ctx.tenantId, t.key],
      );
      const batch = b.rows[0];
      if (!batch) throw new NotFoundError("intake batch");
      if (batch.state === "closed") throw new ConflictError("this batch is closed");
      this.assertMine(batch.product);
      if (!batch.rehearsal) this.assertProduction();
      if (batch.there) throw new ConflictError(`the batch has a file for ${t.key} already`);
      await tx.query(
        `insert into connectors.intake_file
           (id, tenant_id, batch_id, template, version, clear_key, file_hash, index_version, size_bytes,
            row_count, columns, added_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)`,
        [
          id,
          ctx.tenantId,
          req.batchId,
          t.key,
          t.version,
          key,
          blindIndex(index.key, `file:${sha256}`, (v) => v),
          index.version,
          req.bytes.byteLength,
          rows.length,
          t.columns.map((c) => c.name),
          ctx.principal.id,
        ],
      );
      // The last dry run was of other files.
      await tx.query(
        `delete from connectors.intake_finding
          where file_id in (select id from connectors.intake_file where batch_id = $1)`,
        [req.batchId],
      );
      await tx.query(
        "update connectors.intake_batch set state = 'staged', revision = revision + 1 where id = $1",
        [req.batchId],
      );
      return { file: id, template: t.key, version: t.version, rows: rows.length };
    });

    await this.o.storage.put(key, req.bytes, {
      bucketClass: "QUARANTINE",
      contentType: "text/csv",
      sha256,
    });
    const scan = await this.o.scan.scan({ storageKey: key, sha256 });
    const clean = scanDecision(scan).action === "release" && scan.file.sha256 === sha256;
    if (!clean) {
      const reason = scan.verdict === "INFECTED" ? "infected" : "not_scanned";
      await this.refuse(ctx, req.batchId, id, key, reason);
      throw new IntakeRefusedError(reason, id);
    }

    await this.seal(ctx, req.batchId, id, t, rows, req.bytes, index.key, {
      by: (scan.engine ?? scan.adapter).slice(0, 200),
      at: scan.scannedAt,
    });
    if (!(await this.sealedIsWhole(ctx, id, sha256, rows.length))) {
      await this.refuse(ctx, req.batchId, id, key, "not_verified");
      throw new IntakeRefusedError("not_verified", id);
    }
    await this.settle(ctx, req.batchId, id, key);
    return (await this.batch(ctx, req.batchId)).files.find((f) => f.id === id)!;
  }

  /**
   * The dry run over all files: the columns' own checks, doubles, links, then the product's rules. It
   * changes nothing outside the batch. Every opening is in the log.
   */
  async check(ctx: KernelContext, batchId: string): Promise<IntakeBatch> {
    this.person(ctx);
    this.alone(ctx);
    await this.decision();
    const before = await this.batchRow(ctx, batchId);
    if (before.state === "closed") throw new ConflictError("this batch is closed");
    const files = before.files.filter((f) => f.state !== "refused");
    if (!files.length) throw new ConflictError("this batch has no files");
    if (files.some((f) => f.state !== "ready"))
      throw new ConflictError("a file of this batch is not finished");
    const until = Date.now() + (this.o.maxCheckMinutes ?? 30) * 60_000;
    const check = new IntakeCheck();
    const own: (IntakeOwnFinding & { fileId: string; template: string })[] = [];
    const ownCounts: Record<string, Record<string, number>> = {};
    for (const f of files) {
      const t = this.template(f.template, f.version);
      await this.log(ctx, f, "check", 1, f.row_count, "The dry run of the batch");
      const row = check.file(t);
      for (let from = 1; from <= f.row_count; from += INTAKE_READ_ROWS) {
        if (Date.now() > until) throw new ConflictError("the dry run took too long");
        const rows = await this.opened(ctx, f, from, INTAKE_READ_ROWS);
        for (const r of rows) row(r);
        if (!this.o.rules) continue;
        for (const x of await this.o.rules(ctx, { batchId, template: t.key, rows })) {
          this.assertOwn(t, x, rows);
          const of = (ownCounts[t.key] ??= {});
          of[`own.${x.code}`] = (of[`own.${x.code}`] ?? 0) + 1;
          if (own.length < INTAKE_MAX_LISTED) own.push({ ...x, fileId: f.id, template: t.key });
        }
      }
    }
    const report = check.report();
    const counts: Record<string, Record<string, number>> = {};
    for (const from of [report.counts, ownCounts])
      for (const [k, v] of Object.entries(from)) counts[k] = { ...counts[k], ...v };
    const fileOf = new Map(files.map((f) => [f.template, f.id]));
    const listed = [
      ...report.findings.map((x) => ({ ...x, fileId: fileOf.get(x.template)!, own: false })),
      ...own.map((x) => ({ ...x, own: true })),
    ];
    await this.mutate(ctx, "connectors.intake.check", batchId, async (tx) => {
      const r = await tx.query(
        `update connectors.intake_batch set state = 'checked', counts = $3::jsonb
          where id = $1 and revision = $2 and state <> 'closed'`,
        [batchId, before.revision, JSON.stringify(counts)],
      );
      if (r.rowCount !== 1) throw new ConflictError("the batch has changed during its dry run");
      await tx.query("delete from connectors.intake_finding where file_id = any($1::text[])", [
        files.map((f) => f.id),
      ]);
      const seen = new Map<string, number>();
      const no = (f: string) => {
        seen.set(f, (seen.get(f) ?? 0) + 1);
        return seen.get(f)!;
      };
      await tx.query(
        `insert into connectors.intake_finding (tenant_id, file_id, no, row_no, column_name, code, own)
         select $1, * from unnest($2::text[], $3::int[], $4::int[], $5::text[], $6::text[], $7::bool[])`,
        [
          ctx.tenantId,
          listed.map((x) => x.fileId),
          listed.map((x) => no(x.fileId)),
          listed.map((x) => x.rowNo),
          listed.map((x) => x.column ?? null),
          listed.map((x) => x.code),
          listed.map((x) => x.own),
        ],
      );
      return { counts };
    });
    return this.batch(ctx, batchId);
  }

  /** The findings of the last dry run, in order: at most 5,000 of the platform and 5,000 of the product. */
  async findings(ctx: KernelContext, batchId: string): Promise<IntakeStoredFinding[]> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<{
        file_id: string;
        template: string;
        row_no: number;
        column_name: string | null;
        code: string;
        own: boolean;
      }>(
        `select f.id as file_id, f.template, x.row_no, x.column_name, x.code, x.own
           from connectors.intake_finding x join connectors.intake_file f on f.id = x.file_id
          where f.batch_id = $1 and f.tenant_id = $2 order by f.added_at, f.id, x.no`,
        [batchId, ctx.tenantId],
      ),
    );
    return r.rows.map((x) => ({
      fileId: x.file_id,
      template: x.template,
      rowNo: x.row_no,
      column: x.column_name,
      code: x.code,
      own: x.own,
    }));
  }

  /**
   * Opens rows of one file, for a purpose in words. The log is written and committed first: without it
   * nothing is opened, and inside a transaction of yours it refuses. Your product decides who may call
   * this; an agent never may.
   */
  async read(
    ctx: KernelContext,
    req: { batchId: string; template: string; purpose: string; from: number; count?: number },
  ): Promise<IntakeFileRow[]> {
    const purpose = this.purpose(ctx, req.purpose);
    const count = req.count ?? 1;
    if (!Number.isInteger(req.from) || req.from < 1)
      throw new RangeError("`from` is a row's number, from 1");
    if (!Number.isInteger(count) || count < 1 || count > INTAKE_READ_ROWS)
      throw new RangeError(`\`count\` is a whole number from 1 to ${INTAKE_READ_ROWS}`);
    const f = await this.readyFile(ctx, req.batchId, req.template);
    if (req.from > f.row_count) return [];
    await this.log(ctx, f, "read", req.from, Math.min(f.row_count, req.from + count - 1), purpose);
    return this.opened(ctx, f, req.from, count);
  }

  /** Opens the rows whose own id in the old system is this one, exactly; at most ten. */
  async find(
    ctx: KernelContext,
    req: { batchId: string; template: string; id: string; purpose: string },
  ): Promise<IntakeFileRow[]> {
    const purpose = this.purpose(ctx, req.purpose);
    if (typeof req.id !== "string" || !req.id) throw new RangeError("`id` is needed");
    const f = await this.readyFile(ctx, req.batchId, req.template);
    const { key } = this.batchKey(ctx.tenantId, req.batchId, f.index_version);
    const found = await this.o.kernel.read(ctx, (tx) =>
      tx.query<{ row_no: number }>(
        `select row_no from connectors.intake_row
          where file_id = $1 and tenant_id = $2 and id_index = $3 order by row_no limit 10`,
        [f.id, ctx.tenantId, this.idIndex(key, f.template, req.id)],
      ),
    );
    if (!found.rows.length) await this.log(ctx, f, "find", null, null, purpose);
    const out: IntakeFileRow[] = [];
    for (const { row_no } of found.rows) {
      await this.log(ctx, f, "find", row_no, row_no, purpose);
      out.push(...(await this.opened(ctx, f, row_no, 1)));
    }
    return out;
  }

  /** Is this the very file that was taken in? Works after its rows were deleted too. A person asks. */
  async isFile(
    ctx: KernelContext,
    req: { batchId: string; template: string; bytes: Uint8Array },
  ): Promise<boolean> {
    this.person(ctx);
    const b = await this.batchRow(ctx, req.batchId);
    const f = b.files.find((x) => x.template === req.template && x.state === "ready");
    if (!f) throw new NotFoundError("intake file");
    const { key } = this.batchKey(ctx.tenantId, req.batchId, f.index_version);
    const same = blindIndex(key, `file:${sha256Hex(req.bytes)}`, (v) => v) === f.file_hash;
    await this.mutate(ctx, "connectors.intake.file_compared", req.batchId, async () => ({
      file: f.id,
      same,
    }));
    return same;
  }

  async batch(ctx: KernelContext, batchId: string): Promise<IntakeBatch> {
    const b = await this.batchRow(ctx, batchId);
    return {
      id: b.id,
      state: b.state,
      rehearsal: b.rehearsal,
      createdBy: b.created_by,
      createdAt: iso(b.created_at)!,
      checkedAt: iso(b.checked_at),
      counts: b.counts,
      closedAt: iso(b.closed_at),
      deletableFrom: iso(b.deletable_from),
      deleted: b.deleting === null ? "no" : b.deleting ? "running" : "done",
      files: b.files.map((f) => ({
        id: f.id,
        template: f.template,
        version: f.version,
        state: f.state,
        refusedFor: f.refused_for,
        bytes: f.size_bytes,
        rows: f.row_count,
        addedBy: f.added_by,
        addedAt: iso(f.added_at)!,
      })),
    };
  }

  /** The import is over, or given up: nothing comes in any more, and the days begin to count. */
  async close(ctx: KernelContext, batchId: string): Promise<IntakeBatch> {
    this.person(ctx);
    const b = await this.batchRow(ctx, batchId);
    if (b.state === "closed") throw new ConflictError("this batch is closed");
    if (b.files.some((f) => f.state === "taking" || f.state === "sealed"))
      throw new ConflictError("a file of this batch is not finished");
    await this.mutate(ctx, "connectors.intake.close", batchId, async (tx) => {
      const r = await tx.query(
        `update connectors.intake_batch set state = 'closed', closed_by = $2
          where id = $1 and state <> 'closed'`,
        [batchId, ctx.principal.id],
      );
      if (r.rowCount !== 1) throw new ConflictError("this batch is closed");
      return { state: "closed" };
    });
    return this.batch(ctx, batchId);
  }

  /**
   * Asks for the deletion of a closed batch's rows and files, once its days are over. A second person
   * decides it in the approvals, and `runDeletion` then uses it.
   */
  async askDeletion(ctx: KernelContext, batchId: string): Promise<{ approvalId: string }> {
    this.person(ctx);
    const b = await this.deletable(ctx, batchId);
    let approvalId = "";
    await this.mutate(ctx, "connectors.intake.ask_deletion", batchId, async (tx) => {
      await this.assertNoHold(tx, batchId);
      const rows = b.files.reduce((n, f) => n + (f.state === "ready" ? f.row_count : 0), 0);
      ({ id: approvalId } = await this.o.approvals.request(tx, {
        action: INTAKE_DELETE_ACTION,
        riskClass: "R4",
        payload: { batchId, rows, files: b.files.length },
        summary: `Delete the ${rows} sealed rows of import batch ${batchId} for good`,
      }));
      return { approval_id: approvalId, rows };
    });
    return { approvalId };
  }

  /**
   * Deletes the rows for good, once a second person has approved it. A person calls it. The rows go in
   * parts; if it stops in the middle, `tidy` goes on.
   */
  async runDeletion(
    ctx: KernelContext,
    req: { batchId: string; approvalId: string },
  ): Promise<void> {
    this.person(ctx);
    this.alone(ctx);
    await this.deletable(ctx, req.batchId);
    await this.mutate(ctx, "connectors.intake.delete", req.batchId, async (tx) => {
      await this.assertNoHold(tx, req.batchId);
      const { record, payload } = await this.o.approvals.consumeIn(
        tx,
        req.approvalId,
        INTAKE_DELETE_ACTION,
      );
      if (payload.batchId !== req.batchId)
        throw new ConflictError("this approval is for another batch");
      await tx.query(
        `insert into connectors.intake_deletion (batch_id, tenant_id, approval_id, asked_by, started_by)
         values ($1, $2, $3, $4, $5)`,
        [req.batchId, ctx.tenantId, req.approvalId, record.makerId, ctx.principal.id],
      );
      return { approval_id: req.approvalId };
    });
    await this.goOn(ctx, req.batchId);
  }

  /**
   * For a job, every few minutes for each tenant: settles files that were never finished, so that no
   * clear copy stays, and goes on with a deletion that stopped. It works while the switches are off too.
   * One that cannot be settled does not stop the others: it throws at the end. `held` are the batches
   * whose deletion a legal hold has stopped.
   */
  async tidy(ctx: KernelContext): Promise<{ files: number; deletions: number; held: string[] }> {
    if (isAgentPrincipal(ctx)) throw new ConflictError("an agent cannot do this");
    this.alone(ctx);
    const left = await this.o.kernel.read(ctx, async (tx) => ({
      files: (
        await tx.query<{
          id: string;
          batch_id: string;
          clear_key: string;
          state: IntakeFileState;
          late: boolean;
        }>(
          `select id, batch_id, clear_key, state,
                  coalesce(refused_for, 'not_finished') = 'not_finished'
                    and added_at > now() - make_interval(hours => $3) as late
             from connectors.intake_file
            where tenant_id = $1 and clear_key is not null
              and (state = 'refused' or added_at < now() - make_interval(mins => $2))
            -- In no order: some that never go must not keep the others waiting.
            order by random() limit 100`,
          [ctx.tenantId, GIVEN_UP_MINUTES, LOOKED_FOR_HOURS],
        )
      ).rows,
      deletions: (
        await tx.query<{ batch_id: string }>(
          `select batch_id from connectors.intake_deletion
            where tenant_id = $1 and finished_at is null order by random() limit 10`,
          [ctx.tenantId],
        )
      ).rows,
    }));
    const done = { files: 0, deletions: 0, held: [] as string[] };
    const failed: unknown[] = [];
    for (const f of left.files)
      try {
        // Not finished within the hour: given up. The person uploads it again. A process that was only
        // asleep may still write the clear copy, so its place is kept for a day.
        if (f.state !== "refused") await this.drop(ctx, f.batch_id, f.id, "not_finished");
        await this.erase(f.clear_key);
        if (f.late) continue;
        await this.forget(ctx, f.batch_id, f.id);
        done.files++;
      } catch (e) {
        failed.push(e);
      }
    for (const d of left.deletions)
      try {
        await this.goOn(ctx, d.batch_id);
        done.deletions++;
      } catch (e) {
        if (e instanceof HeldError) done.held.push(d.batch_id);
        else failed.push(e);
      }
    if (failed.length)
      throw new AggregateError(
        failed,
        `${failed.length} files or deletions of the import could not be settled: ${(failed[0] as Error).message}`,
      );
    return done;
  }

  // ---------------------------------------------------------------------------------------------------

  /** What is noted must be there when the next step fails: a transaction around it would take it back. */
  private alone(ctx: KernelContext): void {
    if (joinsAmbient(this.o.kernel, ctx))
      throw new ConflictError("this runs outside of any other mutation (`kernel.ambient`)");
  }

  private assertProduction(): void {
    if (this.o.appEnv !== "prod" && this.o.appEnv !== "dr")
      throw new ConflictError("outside production a batch is a rehearsal, with invented data");
  }

  /** Its keys are made with the product's name. */
  private assertMine(product: string): void {
    if (product !== this.o.product)
      throw new ConflictError("this batch belongs to another product, or the product was renamed");
  }

  private person(ctx: KernelContext): void {
    if (isAgentPrincipal(ctx) || ctx.principal.type !== "user")
      throw new ConflictError("a person does this");
  }

  private purpose(ctx: KernelContext, purpose: string): string {
    this.alone(ctx);
    if (isAgentPrincipal(ctx)) throw new ConflictError("an agent never opens a tenant's rows");
    const p = typeof purpose === "string" ? purpose.trim() : "";
    if (p.length < 10 || p.length > 500) throw new RangeError("`purpose` has 10 to 500 characters");
    if (holdsAadhaarLike(p)) throw new RangeError("`purpose` may not hold an Aadhaar number");
    return p;
  }

  /** The decision that both switches name, read each time. */
  private async decision(): Promise<string> {
    const { product, enabled } = this.o;
    const named = enabled?.trim()
      ? await this.o.settings.get(
          {
            tenantId: PLATFORM_TENANT_ID,
            scope: "platform",
            principal: { id: "svc_intake", type: "service", roles: ["PLT_SECURITY_OFFICER"] },
          },
          INTAKE_SETTING,
        )
      : [];
    if (!enabled || !Array.isArray(named) || !named.includes(`${product}:${enabled}`))
      throw new ConflictError("the staged import is switched off");
    return enabled;
  }

  private template(key: string, version?: string): IntakeTemplate {
    const t = this.templates.get(key);
    if (!t) throw new NotFoundError("intake template");
    if (version !== undefined && t.version !== version)
      throw new ConflictError(`the template ${key} has changed since the file came in`);
    return t;
  }

  /** A key of its own for each batch: equal ids in two batches do not match. */
  private batchKey(
    tenantId: string,
    batchId: string,
    version?: string,
  ): { key: SecretKey; version: string } {
    const { current, previous } = this.o.index;
    const root =
      version === undefined ? current : [current, previous].find((r) => r?.version === version);
    if (!root) throw new ConflictError("the key of this batch's index is not there any more");
    const key = tenantBlindIndexKey(root, { product: this.o.product, scope: "intake", tenantId });
    return { key: deriveSubKey(key, `intake-batch/${batchId}`), version: root.version };
  }

  private idIndex(key: SecretKey, template: string, id: string): string {
    return blindIndex(key, `id:${template}:${id}`, (v) => v);
  }

  private async mutate(
    ctx: KernelContext,
    action: string,
    batchId: string,
    f: (tx: Tx) => Promise<Record<string, unknown>>,
  ): Promise<void> {
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const after = await f(tx);
        await this.o.audit.record(tx, {
          action,
          resourceType: "connectors.intake_batch",
          resourceId: batchId,
          after,
        });
      },
      { action },
    );
  }

  private rowAt = (fileId: string, no: number) => ({
    table: "connectors.intake_row",
    column: "sealed",
    rowId: `${fileId}:${no}`,
  });
  private partAt = (fileId: string, no: number, of: number) => ({
    table: "connectors.intake_part",
    column: "sealed",
    rowId: `${fileId}:${no}:${of}`,
  });

  private async seal(
    ctx: KernelContext,
    batchId: string,
    fileId: string,
    t: IntakeTemplate,
    rows: readonly IntakeFileRow[],
    bytes: Uint8Array,
    key: SecretKey,
    scan: { by: string; at: string },
  ): Promise<void> {
    const crypto = this.o.fieldCrypto;
    const parts = Math.ceil(bytes.byteLength / PART_BYTES);
    const sealedParts: { enc: Buffer; keyId: string }[] = [];
    for (let i = 0; i < parts; i++) {
      const s = await crypto.encryptField(
        ctx.tenantId,
        "REGULATED",
        bytes.subarray(i * PART_BYTES, (i + 1) * PART_BYTES),
        this.partAt(fileId, i + 1, parts),
      );
      sealedParts.push({ enc: Buffer.from(s.enc), keyId: s.keyId });
    }
    const sealedRows: { no: number; enc: Buffer; keyId: string; index: string | null }[] = [];
    for (const r of rows) {
      const s = await crypto.encryptField(
        ctx.tenantId,
        "REGULATED",
        // The names of the columns stand with the file, once.
        JSON.stringify(r.values && t.columns.map((c) => r.values![c.name] ?? "")),
        this.rowAt(fileId, r.rowNo),
      );
      const id = t.id === undefined ? "" : (r.values?.[t.id] ?? "");
      sealedRows.push({
        no: r.rowNo,
        enc: Buffer.from(s.enc),
        keyId: s.keyId,
        index: id ? this.idIndex(key, t.key, id) : null,
      });
    }
    await this.mutate(ctx, "connectors.intake.seal", batchId, async (tx) => {
      await tx.query(
        `insert into connectors.intake_part (tenant_id, file_id, part_no, sealed, key_id)
         select $1, $2, * from unnest($3::int[], $4::bytea[], $5::text[])`,
        [
          ctx.tenantId,
          fileId,
          sealedParts.map((_, i) => i + 1),
          sealedParts.map((p) => p.enc),
          sealedParts.map((p) => p.keyId),
        ],
      );
      for (let i = 0; i < sealedRows.length; i += ROWS_PER_WRITE) {
        const some = sealedRows.slice(i, i + ROWS_PER_WRITE);
        await tx.query(
          `insert into connectors.intake_row (tenant_id, file_id, row_no, sealed, key_id, id_index)
           select $1, $2, * from unnest($3::int[], $4::bytea[], $5::text[], $6::text[])`,
          [
            ctx.tenantId,
            fileId,
            some.map((r) => r.no),
            some.map((r) => r.enc),
            some.map((r) => r.keyId),
            some.map((r) => r.index),
          ],
        );
      }
      const r = await tx.query(
        `update connectors.intake_file set state = 'sealed', part_count = $2, scanned_by = $3, scanned_at = $4
          where id = $1 and state = 'taking'`,
        [fileId, parts, scan.by, scan.at],
      );
      if (r.rowCount !== 1) throw new ConflictError("this file was given up in the meantime");
      return { file: fileId, rows: rows.length, parts };
    });
  }

  /** The sealed file read back from the database, opened, and compared with what came in. */
  private async sealedIsWhole(
    ctx: KernelContext,
    fileId: string,
    sha256: string,
    rows: number,
  ): Promise<boolean> {
    const back = await this.o.kernel.read(ctx, async (tx) => ({
      parts: (
        await tx.query<{ part_no: number; sealed: Buffer; key_id: string }>(
          `select part_no, sealed, key_id from connectors.intake_part
            where file_id = $1 and tenant_id = $2 order by part_no`,
          [fileId, ctx.tenantId],
        )
      ).rows,
      rows: Number(
        (
          await tx.query<{ n: string }>(
            "select count(*) as n from connectors.intake_row where file_id = $1 and tenant_id = $2",
            [fileId, ctx.tenantId],
          )
        ).rows[0]!.n,
      ),
    }));
    if (back.rows !== rows) return false;
    const clear: Uint8Array[] = [];
    try {
      for (const p of back.parts)
        clear.push(
          await this.o.fieldCrypto.decryptField(
            ctx.tenantId,
            { enc: new Uint8Array(p.sealed), keyId: p.key_id, alg: FIELD_ALG },
            this.partAt(fileId, p.part_no, back.parts.length),
          ),
        );
    } catch {
      return false;
    }
    return sha256Hex(Buffer.concat(clear)) === sha256;
  }

  private async settle(ctx: KernelContext, batchId: string, fileId: string, key: string) {
    await this.erase(key);
    await this.mutate(ctx, "connectors.intake.ready", batchId, async (tx) => {
      const r = await tx.query(
        `update connectors.intake_file set state = 'ready', clear_key = null
          where id = $1 and state = 'sealed'`,
        [fileId],
      );
      if (r.rowCount !== 1) throw new ConflictError("this file was given up in the meantime");
      return { file: fileId, state: "ready" };
    });
  }

  /** Refused first, so that nobody uses it; then the sealed rows go, and the clear copy for good. */
  private async refuse(
    ctx: KernelContext,
    batchId: string,
    fileId: string,
    key: string,
    reason: string,
  ): Promise<void> {
    await this.drop(ctx, batchId, fileId, reason);
    await this.erase(key);
    await this.forget(ctx, batchId, fileId);
  }

  private async drop(
    ctx: KernelContext,
    batchId: string,
    fileId: string,
    reason: string,
  ): Promise<void> {
    await this.mutate(ctx, "connectors.intake.refuse", batchId, async (tx) => {
      await tx.query(
        `update connectors.intake_file set state = 'refused', refused_for = $2
          where id = $1 and state in ('taking', 'sealed')`,
        [fileId, reason],
      );
      for (const table of ["intake_row", "intake_part"])
        await tx.query(
          `delete from connectors.${table} x using connectors.intake_file f
            where x.file_id = $1 and f.id = x.file_id and f.state = 'refused'`,
          [fileId],
        );
      return { file: fileId, reason };
    });
  }

  /** Its clear copy is gone: nobody has to look for it again. */
  private async forget(ctx: KernelContext, batchId: string, fileId: string): Promise<void> {
    await this.mutate(ctx, "connectors.intake.clear_copy_gone", batchId, async (tx) => {
      await tx.query(
        "update connectors.intake_file set clear_key = null where id = $1 and state = 'refused'",
        [fileId],
      );
      return { file: fileId };
    });
  }

  private async log(
    ctx: KernelContext,
    f: FileRow,
    act: "check" | "read" | "find",
    from: number | null,
    to: number | null,
    purpose: string,
  ): Promise<void> {
    const id = newId("ita");
    await this.mutate(ctx, "connectors.intake.rows_opened", f.batch_id, async (tx) => {
      await tx.query(
        `insert into connectors.intake_access (id, tenant_id, file_id, act, from_row, to_row, purpose, opened_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [id, ctx.tenantId, f.id, act, from, to, purpose, ctx.principal.id],
      );
      return { access: id, file: f.id, act, from, to };
    });
  }

  private async opened(
    ctx: KernelContext,
    f: FileRow,
    from: number,
    count: number,
  ): Promise<IntakeFileRow[]> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<Sealed>(
        `select row_no, sealed, key_id from connectors.intake_row
          where file_id = $1 and tenant_id = $2 and row_no between $3 and $4 order by row_no`,
        [f.id, ctx.tenantId, from, from + count - 1],
      ),
    );
    if (r.rows.length !== Math.min(count, f.row_count - from + 1))
      throw new ConflictError("rows of this file are missing");
    const out: IntakeFileRow[] = [];
    for (const x of r.rows) {
      const cells = JSON.parse(
        text(
          await this.o.fieldCrypto.decryptField(
            ctx.tenantId,
            { enc: new Uint8Array(x.sealed), keyId: x.key_id, alg: FIELD_ALG },
            this.rowAt(f.id, x.row_no),
          ),
        ),
      ) as string[] | null;
      const values: IntakeRow | null =
        cells && Object.fromEntries(f.columns.map((name, i) => [name, cells[i]!]));
      out.push({ rowNo: x.row_no, values });
    }
    return out;
  }

  private assertOwn(t: IntakeTemplate, x: IntakeOwnFinding, rows: readonly IntakeFileRow[]): void {
    const first = rows[0]?.rowNo ?? 0;
    if (
      !Number.isInteger(x.rowNo) ||
      x.rowNo < first ||
      x.rowNo >= first + rows.length ||
      !NAME.test(x.code) ||
      (x.column !== undefined && !t.columns.some((c) => c.name === x.column))
    )
      throw new TypeError(
        "a finding of `rules` names a row of the part, a column of the template and a code",
      );
  }

  private async batchRow(ctx: KernelContext, batchId: string) {
    return this.o.kernel.read(ctx, async (tx) => {
      const b = await tx.query<{
        id: string;
        state: IntakeBatchState;
        product: string;
        rehearsal: boolean;
        created_by: string;
        created_at: Date;
        revision: number;
        checked_at: Date | null;
        counts: Record<string, Record<string, number>> | null;
        closed_at: Date | null;
        deletable_from: Date | null;
        due: boolean;
        deleting: boolean | null;
      }>(
        `select b.id, b.state, b.product, b.rehearsal, b.created_by, b.created_at, b.revision, b.checked_at, b.counts,
                b.closed_at, b.closed_at + make_interval(days => b.retain_days) as deletable_from,
                coalesce(b.closed_at + make_interval(days => b.retain_days) <= now(), false) as due,
                (select d.finished_at is null from connectors.intake_deletion d where d.batch_id = b.id) as deleting
           from connectors.intake_batch b where b.id = $1 and b.tenant_id = $2`,
        [batchId, ctx.tenantId],
      );
      const row = b.rows[0];
      if (!row) throw new NotFoundError("intake batch");
      this.assertMine(row.product);
      const f = await tx.query<FileRow>(
        `select id, batch_id, template, version, state, clear_key, refused_for, file_hash, index_version,
                size_bytes, row_count, columns, part_count, added_by, added_at
           from connectors.intake_file where batch_id = $1 and tenant_id = $2 order by added_at, id`,
        [batchId, ctx.tenantId],
      );
      return { ...row, files: f.rows };
    });
  }

  private async readyFile(ctx: KernelContext, batchId: string, template: string): Promise<FileRow> {
    const b = await this.batchRow(ctx, batchId);
    // One that a legal hold has stopped can still be read, as far as its rows are there.
    if (b.deleting === false) throw new ConflictError("the rows of this batch are deleted");
    const f = b.files.find((x) => x.template === template && x.state === "ready");
    if (!f) throw new NotFoundError("intake file");
    return f;
  }

  private async deletable(ctx: KernelContext, batchId: string) {
    const b = await this.batchRow(ctx, batchId);
    if (b.state !== "closed") throw new ConflictError("this batch is not closed");
    if (b.deleting !== null) throw new ConflictError("this deletion was started already");
    if (!b.due) throw new ConflictError("the rows of this batch must stay for now");
    if (b.files.some((f) => f.clear_key !== null))
      throw new ConflictError("a clear copy of this batch is not removed yet: `tidy` does that");
    return b;
  }

  private async assertNoHold(tx: Tx, batchId: string): Promise<void> {
    const held = await askLegalHolds(
      this.o.legalHolds,
      {
        tenantId: tx.ctx.tenantId,
        resourceType: "connectors.intake_batch",
        records: [{ id: batchId }],
      },
      tx,
    );
    if (held.size) throw new HeldError("this batch is under a legal hold");
  }

  /** The rows of a started deletion, in parts; a hold that came in the meantime stops it. */
  private async goOn(ctx: KernelContext, batchId: string): Promise<void> {
    for (let more = true; more;) {
      await this.mutate(ctx, "connectors.intake.delete_rows", batchId, async (tx) => {
        const d = await tx.query<{ rows_gone: string }>(
          `select rows_gone from connectors.intake_deletion
            where batch_id = $1 and tenant_id = $2 and finished_at is null for update`,
          [batchId, ctx.tenantId],
        );
        if (!d.rows[0]) {
          more = false;
          return { finished: true };
        }
        await this.assertNoHold(tx, batchId);
        const gone = await tx.query(
          `delete from connectors.intake_row where ctid = any(array(
             select r.ctid from connectors.intake_row r join connectors.intake_file f on f.id = r.file_id
              where f.batch_id = $1 limit $2))`,
          [batchId, ROWS_PER_DELETE],
        );
        more = gone.rowCount === ROWS_PER_DELETE;
        if (!more)
          await tx.query(
            `delete from connectors.intake_part p using connectors.intake_file f
              where f.id = p.file_id and f.batch_id = $1`,
            [batchId],
          );
        await tx.query(
          `update connectors.intake_deletion
              set rows_gone = rows_gone + $2, finished_at = case when $3 then now() end
            where batch_id = $1`,
          [batchId, gone.rowCount ?? 0, !more],
        );
        return { rows: gone.rowCount ?? 0, finished: !more };
      });
    }
  }
}
