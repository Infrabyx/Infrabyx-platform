// A file that the software builds and a person uploads to somebody else's portal (Finbyx PR-FBX-929;
// R1-D-750), such as a return to an exchange. This keeps the SHA-256 of each version and who uploaded
// which one, never the bytes: your own records make the file again. `render` is asked each time, inside
// the transaction, and must give the same bytes for the same records: no time of day, no random id.
//   build    a new version, or the newest one again when nothing has changed
//   again    the bytes of a version, or a refusal when the records have changed since (`stale`)
//   filed    a person's record of the upload: only of the newest version, only while it is not stale
//   list     the versions with their uploads
// Nothing here uploads. Check yourself who may do it before you call: the ledger names the person.
import { localDay } from "@infrabyx/contracts/calendar";
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { newId, sha256Hex } from "@infrabyx/crypto";
import { ConflictError, NotFoundError } from "@infrabyx/tenancy";

const SERIES = /^[a-z][a-z0-9_]{0,31}(\.[a-z][a-z0-9_]{0,31}){1,2}$/;
const REF = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,127}$/;
const FILE_NAME = /^[^/\\\p{Cc}]{1,200}$/u;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

/** `stale`: the records give another file now. `superseded`: there is a newer version. */
export type PreparedFileRefusal = "stale" | "superseded" | "filed_already";
export class PreparedFileError extends ConflictError {
  constructor(readonly reason: PreparedFileRefusal) {
    super(
      {
        stale: "the records have changed since this file was built: build it again",
        superseded: "there is a newer version of this file",
        filed_already: "this upload is recorded already",
      }[reason],
    );
    this.name = "PreparedFileError";
  }
}

export type PreparedFileRender = (tx: Tx) => Promise<Uint8Array>;
export interface PreparedFileOf {
  /** What it is: `las.annex3`. */
  series: string;
  /** What it is for: `2027-Q1`. */
  ref: string;
}
export interface PreparedFile extends PreparedFileOf {
  id: string;
  version: number;
  fileName: string;
  sha256: string;
  bytes: number;
  builtBy: string;
  builtAt: string;
}
export interface PreparedFileFiling {
  id: string;
  portal: string;
  reference: string;
  filedOn: string;
  recordedBy: string;
  recordedAt: string;
}

interface Row {
  id: string;
  series: string;
  ref: string;
  version: number;
  file_name: string;
  sha256: string;
  bytes: string | number;
  built_by: string;
  built_at: Date | string;
}
const COLUMNS = "id, series, ref, version, file_name, sha256, bytes, built_by, built_at";
const view = (r: Row): PreparedFile => ({
  id: r.id,
  series: r.series,
  ref: r.ref,
  version: r.version,
  fileName: r.file_name,
  sha256: r.sha256,
  bytes: Number(r.bytes),
  builtBy: r.built_by,
  builtAt: new Date(r.built_at).toISOString(),
});
const words = (v: string, max: number, what: string): string => {
  const s = v.trim();
  if (!s.length || s.length > max || /\p{Cc}/u.test(s))
    throw new RangeError(`${what}: 1 to ${max} characters`);
  return s;
};

export class PreparedFiles {
  constructor(private readonly o: { kernel: MutationKernel; audit: AuditSink; now?: () => Date }) {}

  /** The file as the records stand now. It belongs to the context's legal entity, if it has one. */
  build(
    ctx: KernelContext,
    of: PreparedFileOf & { fileName: string },
    render: PreparedFileRender,
  ): Promise<{ file: PreparedFile; body: Uint8Array; isNew: boolean }> {
    if (!SERIES.test(of.series)) throw new RangeError("series: such as las.annex3");
    if (!REF.test(of.ref)) throw new RangeError("ref: such as 2027-Q1");
    if (!FILE_NAME.test(of.fileName)) throw new RangeError("fileName: a name without a path");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.lock(tx, of);
        const body = await this.render(tx, render);
        const sha256 = sha256Hex(body);
        const last = await this.newest(tx, of);
        const isNew = last?.sha256 !== sha256;
        const row = isNew
          ? (
              await tx.query<Row>(
                `insert into export.prepared_file
                   (id, tenant_id, legal_entity_id, series, ref, version, file_name, sha256, bytes, built_by)
                 values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning ${COLUMNS}`,
                [
                  newId("prf"),
                  ctx.tenantId,
                  ctx.entityId ?? null,
                  of.series,
                  of.ref,
                  (last?.version ?? 0) + 1,
                  of.fileName,
                  sha256,
                  body.byteLength,
                  ctx.principal.id,
                ],
              )
            ).rows[0]!
          : last!;
        await this.ledger(tx, isNew ? "build" : "open", row);
        return { file: view(row), body, isNew };
      },
      { action: "export.prepared_file.build" },
    );
  }

  /** The bytes of a version again. Refused as `stale` when the records give another file now. */
  again(
    ctx: KernelContext,
    id: string,
    render: PreparedFileRender,
  ): Promise<{ file: PreparedFile; body: Uint8Array }> {
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.one(tx, id);
        const body = await this.same(tx, row, render);
        await this.ledger(tx, "open", row);
        return { file: view(row), body };
      },
      { action: "export.prepared_file.open" },
    );
  }

  /** After the upload, by the person who did it: the portal, its number and the day in India. */
  filed(
    ctx: KernelContext,
    id: string,
    by: { portal: string; reference: string; filedOn: string },
    render: PreparedFileRender,
  ): Promise<{ id: string }> {
    const { principal } = ctx;
    if (principal.type !== "user" || ctx.act || ctx.breakGlassGrantId || ctx.elevationGrantId)
      throw new IpbError("IPB-SEC-005", { detail: "a person records their own upload" });
    const portal = words(by.portal, 100, "portal");
    const reference = words(by.reference, 200, "reference");
    if (!DAY.test(by.filedOn) || Number.isNaN(Date.parse(by.filedOn)))
      throw new RangeError("filedOn: a day");
    if (by.filedOn > localDay(this.o.now?.() ?? new Date()))
      throw new RangeError("filedOn: not in the future");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const row = await this.one(tx, id);
        await this.lock(tx, row);
        if ((await this.newest(tx, row))?.id !== row.id) throw new PreparedFileError("superseded");
        await this.same(tx, row, render);
        const filing = newId("prg");
        const r = await tx.query(
          `insert into export.prepared_file_filing
             (id, tenant_id, legal_entity_id, file_id, portal, reference, filed_on, recorded_by)
           values ($1, $2, $3, $4, $5, $6, $7::date, $8) on conflict do nothing returning id`,
          [
            filing,
            ctx.tenantId,
            ctx.entityId ?? null,
            row.id,
            portal,
            reference,
            by.filedOn,
            principal.id,
          ],
        );
        if (!r.rows.length) throw new PreparedFileError("filed_already");
        await this.ledger(tx, "filed", row, { filing, portal, filed_on: by.filedOn });
        return { id: filing };
      },
      { action: "export.prepared_file.filed" },
    );
  }

  /** The versions, the newest first (at most 200), each with its uploads. */
  list(
    ctx: KernelContext,
    of: { series: string; ref?: string },
  ): Promise<Array<PreparedFile & { filings: PreparedFileFiling[] }>> {
    return this.o.kernel.read(ctx, async (tx) => {
      const files = await tx.query<Row>(
        `select ${COLUMNS} from export.prepared_file
          where series = $1 and ($2::text is null or ref = $2)
            and legal_entity_id is not distinct from $3
          order by built_at desc, version desc limit 200`,
        [of.series, of.ref ?? null, ctx.entityId ?? null],
      );
      const filings = await tx.query<{
        id: string;
        file_id: string;
        portal: string;
        reference: string;
        filed_on: string;
        recorded_by: string;
        recorded_at: Date | string;
      }>(
        `select id, file_id, portal, reference, filed_on::text as filed_on, recorded_by, recorded_at
           from export.prepared_file_filing where file_id = any($1::text[]) order by recorded_at, id`,
        [files.rows.map((f) => f.id)],
      );
      return files.rows.map((f) => ({
        ...view(f),
        filings: filings.rows
          .filter((x) => x.file_id === f.id)
          .map((x) => ({
            id: x.id,
            portal: x.portal,
            reference: x.reference,
            filedOn: x.filed_on,
            recordedBy: x.recorded_by,
            recordedAt: new Date(x.recorded_at).toISOString(),
          })),
      }));
    });
  }

  /** One at a time for a series and ref, so that no version is made while an upload is recorded. */
  private async lock(tx: Tx, of: PreparedFileOf): Promise<void> {
    await tx.query("select pg_advisory_xact_lock(hashtextextended($1, 0))", [
      ["export.prepared_file", tx.ctx.tenantId, tx.ctx.entityId ?? "", of.series, of.ref].join(" "),
    ]);
  }

  private async newest(tx: Tx, of: PreparedFileOf): Promise<Row | undefined> {
    const r = await tx.query<Row>(
      `select ${COLUMNS} from export.prepared_file
        where series = $1 and ref = $2 and legal_entity_id is not distinct from $3
        order by version desc limit 1`,
      [of.series, of.ref, tx.ctx.entityId ?? null],
    );
    return r.rows[0];
  }

  private async one(tx: Tx, id: string): Promise<Row> {
    const r = await tx.query<Row>(
      `select ${COLUMNS} from export.prepared_file
        where id = $1 and legal_entity_id is not distinct from $2`,
      [id, tx.ctx.entityId ?? null],
    );
    if (!r.rows[0]) throw new NotFoundError("no such file");
    return r.rows[0];
  }

  private async render(tx: Tx, render: PreparedFileRender): Promise<Uint8Array> {
    const body = await render(tx);
    if (!body.byteLength) throw new RangeError("render gave an empty file");
    return body;
  }

  private async same(tx: Tx, row: Row, render: PreparedFileRender): Promise<Uint8Array> {
    const body = await this.render(tx, render);
    if (sha256Hex(body) !== row.sha256) throw new PreparedFileError("stale");
    return body;
  }

  private async ledger(tx: Tx, step: string, row: Row, more: object = {}): Promise<void> {
    await this.o.audit.record(tx, {
      action: `export.prepared_file.${step}`,
      resourceType: "export.prepared_file",
      resourceId: row.id,
      after: {
        series: row.series,
        ref: row.ref,
        version: row.version,
        sha256: row.sha256,
        ...more,
      },
    });
  }
}
