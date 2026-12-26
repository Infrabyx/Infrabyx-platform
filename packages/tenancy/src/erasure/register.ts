// The erasure register (docs/phases/R1-deletion-plan.md, "Backups and restores"; R1-D-667): write-once
// files in STORAGE, signed and chained, outside the database, because a restored database forgets what
// was erased. `tenancy.erasure_register` is the database's own copy. The number of a file is its place,
// so the next one is found without a list:
//   in_step    the last entry of the database is there and as written, and no later file exists.
//   ahead      a later file exists: the database was restored to an earlier day.
//   not_known  the register is empty, or a file is missing, changed or unreadable. Never "nothing to do".
// An entry `open` is written after a person started the purge and before the first deletion, so what
// has one is always to be repeated after a restore. Files are never expired: one that is gone makes
// the register unknown.
import type { ErasureEndState, ErasureRegisterEntry, ErasureSignature } from "@infrabyx/contracts";
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { storageKey, type KmsPort, type StoragePort } from "@infrabyx/contracts/ports";
import { canonicalDigest, canonicalize, fromBase64Url, signRecord } from "@infrabyx/crypto";
import { joinsAmbient } from "../ambient.js";
import { PLATFORM_TENANT_ID } from "../context.js";
import { assertPlatformPerson } from "../platform-people.js";

export type ErasureRegisterState = "in_step" | "ahead" | "not_known";

export interface ErasureRegisterOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** Its AUDIT class must be a bucket with a compliance lock, outside what a database restore brings back. */
  storage: Pick<StoragePort, "putWithRetention" | "get">;
  kms: KmsPort;
  /** The signing key (ECDSA P-256), such as the one of the audit anchors. */
  signingKeyId: string;
  /** Keys that signed earlier files. Name the old key here when `signingKeyId` changes, and keep it. */
  earlierKeyIds?: readonly string[];
  /** How long the files are locked: longer than any backup of the database is kept. */
  retainDays: number;
  now?: () => number;
}

interface File {
  entry: ErasureRegisterEntry;
  signature: ErasureSignature;
}
interface Row {
  no: string;
  erasure_id: string | null;
  phase: ErasureRegisterEntry["phase"];
  entry: ErasureRegisterEntry;
  digest: string;
  storage_key: string;
  retain_until: Date;
  written_at: Date | null;
}
const DAY = 86_400_000;
const MODULE = "erasure_register";
/** A register of this many entries is far beyond any use; the search for the next file ends there. */
const MAX_NO = 9_999_999_999;
/** How far beyond the last entry a file is looked for, so that one that is missing hides no later one. */
const LOOK_AHEAD = 5;

/** The job's own context: it can read and write the register, and take no part in an erasure. */
export const erasureRegisterContext = (principalId = "svc_erasure_register"): KernelContext => ({
  tenantId: PLATFORM_TENANT_ID,
  scope: "platform",
  principal: { id: principalId, type: "service", roles: ["PLT_SECURITY_OFFICER"] },
});

const keyOf = (no: number) =>
  storageKey(PLATFORM_TENANT_ID, MODULE, String(no).padStart(26, "0"), "json");
const codeOf = (e: unknown) => (e as { code?: unknown } | null)?.code;
const unknown = (detail: string) =>
  new IpbError("IPB-PORT-002", {
    detail: `the erasure register: ${detail}`,
    meta: { refusal: "register_not_known" },
  });

export class ErasureRegister {
  private readonly ctx = erasureRegisterContext();

  constructor(private readonly o: ErasureRegisterOptions) {
    if (!(Number.isInteger(o.retainDays) && o.retainDays >= 90 && o.retainDays <= 3650))
      throw new RangeError("the files of the register are kept for 90 to 3,650 days");
  }

  /** For how many days a file is locked. */
  get retainDays(): number {
    return this.o.retainDays;
  }

  private now(): Date {
    return new Date(this.o.now?.() ?? Date.now());
  }

  /** The file of one number: null when there is none. It throws when it cannot be read or was changed. */
  async read(no: number): Promise<ErasureRegisterEntry | null> {
    let body: Uint8Array;
    try {
      body = (await this.o.storage.get(keyOf(no))).body;
    } catch (e) {
      if (codeOf(e) === "IPB-STOR-001") return null;
      throw e;
    }
    let f: File;
    try {
      f = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(body)) as File;
    } catch {
      throw unknown(`entry ${no} is not readable`);
    }
    const e = f?.entry;
    if (
      e?.format !== "infrabyx-erasure-register/1" ||
      e.no !== no ||
      (no === 0) !== (e.phase === "first")
    )
      throw unknown(`entry ${no} is not an entry of this register`);
    // Only by the keys that were given: another key that the file names itself proves nothing.
    const { alg, value, key_id } = f.signature ?? {};
    if (
      alg !== "ecdsa-p256-sha256" ||
      typeof value !== "string" ||
      ![this.o.signingKeyId, ...(this.o.earlierKeyIds ?? [])].includes(key_id) ||
      !(await this.o.kms.verify(
        key_id,
        new TextEncoder().encode(canonicalize(e)),
        fromBase64Url(value),
        alg,
      ))
    )
      throw unknown(`entry ${no} has no valid signature`);
    return e;
  }

  private last(tx: Tx): Promise<Row | undefined> {
    return tx
      .query<Row>("select * from tenancy.erasure_register order by no desc limit 1")
      .then((r) => r.rows[0]);
  }

  /** The next file after `no`, or null. A later file without the next one: something is missing. */
  async next(no: number): Promise<ErasureRegisterEntry | null> {
    const found = await Promise.all(
      Array.from({ length: LOOK_AHEAD }, (_, i) => this.read(no + 1 + i)),
    );
    if (found[0] === null && found.some((f) => f !== null))
      throw unknown(`entry ${no + 1} is missing`);
    return found[0] ?? null;
  }

  /** Whether a restore is marked and not settled. */
  async restoring(): Promise<boolean> {
    const r = await this.o.kernel.read(this.ctx, (tx) =>
      tx.query("select 1 from tenancy.erasure_restore where ended_at is null limit 1"),
    );
    return r.rows.length > 0;
  }

  /** Every entry of the database is compared with its file, and each file with the one before it. */
  async verify(): Promise<void> {
    const { rows } = await this.o.kernel.read(this.ctx, (tx) =>
      tx.query<Row>("select * from tenancy.erasure_register order by no"),
    );
    if (!rows.length) throw unknown("it was never opened");
    let previous: string | null = null;
    for (const [i, r] of rows.entries()) {
      const no = Number(r.no);
      const file = await this.read(no);
      // Only the last one may be waiting for its file.
      if (!file && r.written_at === null && i === rows.length - 1) break;
      if (!file || no !== i || canonicalDigest(file) !== r.digest || file.previous !== previous)
        throw unknown(`entry ${no} is missing, or is not the one the database knows`);
      if (canonicalDigest(r.entry) !== r.digest) throw unknown(`entry ${no} was changed`);
      previous = r.digest;
    }
  }

  /** Never throws for what it finds: whatever cannot be read is `not_known`. */
  async state(): Promise<ErasureRegisterState> {
    try {
      const last = await this.o.kernel.read(this.ctx, (tx) => this.last(tx));
      const no = last ? Number(last.no) : -1;
      if ((await this.next(no)) !== null) return "ahead";
      if (!last) return "not_known";
      const file = await this.read(no);
      // Reserved, and the process stopped before the file was written: the next entry finishes it.
      if (!file) return last.written_at === null ? "in_step" : "not_known";
      if (canonicalDigest(file) !== last.digest)
        return last.written_at === null ? "ahead" : "not_known";
      return (no === 0 ? file : await this.read(0)) ? "in_step" : "not_known";
    } catch {
      return "not_known";
    }
  }

  async assertInStep(): Promise<void> {
    const s = await this.state();
    if (s === "in_step") return;
    throw new IpbError("IPB-PORT-002", {
      detail:
        s === "ahead"
          ? "the database was restored: repeat the erasures of the register first"
          : "the erasure register cannot be read, or was never opened",
      meta: { refusal: s === "ahead" ? "register_ahead" : "register_not_known" },
    });
  }

  /** In step, and no restore under way: what every step of a person needs. */
  async assertQuiet(): Promise<void> {
    if (await this.restoring())
      throw new IpbError("IPB-PORT-002", {
        detail: "the database was restored: nothing goes on until the erasures have been repeated",
        meta: { refusal: "restored" },
      });
    await this.assertInStep();
  }

  /** What is written here stays written when the caller's own transaction does not. */
  private alone(): void {
    if (joinsAmbient(this.o.kernel, this.ctx))
      throw new Error("the erasure register is written outside of any other mutation");
  }

  /**
   * Open the register once, before the first erasure. A person does it, because an empty register can
   * also mean that the files are gone. It refuses when any entry is known. After a marked restore it
   * refuses too, unless the officer states that there never was one: `neverOpened`.
   */
  async open(caller: KernelContext, o: { neverOpened?: true } = {}): Promise<void> {
    assertPlatformPerson(caller, "PLT_SECURITY_OFFICER");
    this.alone();
    if (o.neverOpened !== true && (await this.restoring()))
      throw unknown("the database was restored; look for the files first");
    if (await this.o.kernel.read(this.ctx, (tx) => this.last(tx)))
      throw unknown("it was opened before");
    if (await this.next(-1))
      throw unknown("its files are there, and the database does not know them");
    await this.write(caller, { phase: "first" });
  }

  /** Written once for each erasure and phase; a second call returns the first one's number. */
  async append(
    e: Omit<ErasureRegisterEntry, "format" | "no" | "previous" | "at"> & { erasure_id: string },
  ): Promise<{ no: number; entry: ErasureRegisterEntry }> {
    this.alone();
    await this.assertInStep();
    return this.write(this.ctx, e);
  }

  private async write(
    ctx: KernelContext,
    e: Omit<ErasureRegisterEntry, "format" | "no" | "previous" | "at">,
  ): Promise<{ no: number; entry: ErasureRegisterEntry }> {
    for (;;) {
      const { row, mine } = await this.reserve(ctx, e);
      if (row.written_at === null) await this.store(ctx, row);
      if (mine) return { no: Number(row.no), entry: row.entry };
    }
  }

  /** The entry itself, or an earlier one whose file is still missing and goes first. */
  private reserve(
    ctx: KernelContext,
    e: Omit<ErasureRegisterEntry, "format" | "no" | "previous" | "at">,
  ): Promise<{ row: Row; mine: boolean }> {
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          "select pg_advisory_xact_lock(hashtextextended('tenancy.erasure_register', 0))",
        );
        const last = await this.last(tx);
        const had = await tx.query<Row>(
          "select * from tenancy.erasure_register where phase = $1 and erasure_id is not distinct from $2",
          [e.phase, e.erasure_id ?? null],
        );
        const is = (r: Row) => r.phase === e.phase && r.erasure_id === (e.erasure_id ?? null);
        const row =
          last?.written_at === null ? last : (had.rows[0] ?? (await this.insert(tx, last, e)));
        await this.o.audit.record(tx, {
          action: "tenancy.erasure.register.reserve",
          resourceType: "tenancy.erasure_register",
          resourceId: row.no,
          after: { erasure_id: row.erasure_id, phase: row.phase, digest: row.digest },
        });
        return { row, mine: is(row) };
      },
      { action: "tenancy.erasure.register.reserve" },
    );
  }

  private async insert(
    tx: Tx,
    last: Row | undefined,
    e: Omit<ErasureRegisterEntry, "format" | "no" | "previous" | "at">,
  ): Promise<Row> {
    const no = last ? Number(last.no) + 1 : 0;
    if (no > MAX_NO) throw unknown("it is full");
    const entry: ErasureRegisterEntry = {
      ...e,
      format: "infrabyx-erasure-register/1",
      no,
      previous: last?.digest ?? null,
      at: this.now().toISOString(),
    };
    const { rows } = await tx.query<Row>(
      `insert into tenancy.erasure_register
         (tenant_id, no, erasure_id, phase, entry, digest, previous, storage_key, retain_until)
       values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9) returning *`,
      [
        PLATFORM_TENANT_ID,
        no,
        e.erasure_id ?? null,
        e.phase,
        JSON.stringify(entry),
        canonicalDigest(entry),
        entry.previous,
        keyOf(no),
        new Date(this.now().getTime() + this.o.retainDays * DAY),
      ],
    );
    return rows[0]!;
  }

  private async store(ctx: KernelContext, row: Row): Promise<void> {
    const no = Number(row.no);
    if (canonicalDigest(row.entry) !== row.digest) throw unknown(`entry ${no} was changed`);
    const there = await this.read(no);
    if (there === null) {
      const signature = await signRecord(this.o.kms, this.o.signingKeyId, canonicalize(row.entry), {
        now: this.now(),
      });
      const file: File = { entry: row.entry, signature };
      try {
        await this.o.storage.putWithRetention(
          row.storage_key,
          new TextEncoder().encode(`${JSON.stringify(file, null, 2)}\n`),
          new Date(row.retain_until),
          { bucketClass: "AUDIT", contentType: "application/json" },
        );
      } catch (e) {
        // Somebody else wrote it in the same moment; read below which one it is.
        if (codeOf(e) !== "IPB-STOR-003") throw e;
      }
    }
    // What the storage gives back counts, not that it took the write.
    const now = await this.read(no);
    if (!now) throw unknown(`entry ${no} was written and is not there`);
    if (canonicalDigest(now) !== row.digest)
      throw new IpbError("IPB-PORT-002", {
        detail: "the database was restored: repeat the erasures of the register first",
        meta: { refusal: "register_ahead" },
      });
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          "update tenancy.erasure_register set written_at = clock_timestamp() where no = $1 and written_at is null",
          [no],
        );
        await this.o.audit.record(tx, {
          action: "tenancy.erasure.register.write",
          resourceType: "tenancy.erasure_register",
          resourceId: row.no,
          after: { erasure_id: row.erasure_id, phase: row.phase, digest: row.digest },
        });
      },
      { action: "tenancy.erasure.register.write" },
    );
  }

  /** The erasures that were entered as opened and never closed, oldest first. */
  async unclosed(): Promise<Array<{ erasureId: string; tenantId: string }>> {
    return this.o.kernel.read(this.ctx, async (tx) => {
      const r = await tx.query<{ erasure_id: string; tenant_id: string }>(
        `select o.erasure_id, o.entry ->> 'tenant_id' as tenant_id from tenancy.erasure_register o
          where o.phase = 'open' and o.written_at is not null and not exists
                (select 1 from tenancy.erasure_register c where c.erasure_id = o.erasure_id and c.phase = 'close')
          order by o.no`,
      );
      return r.rows.map((x) => ({ erasureId: x.erasure_id, tenantId: x.tenant_id }));
    });
  }

  /** The end of an erasure that has an entry as opened; does nothing for one that has none. */
  async close(erasureId: string, state: ErasureEndState): Promise<void> {
    const open = await this.o.kernel.read(this.ctx, (tx) =>
      tx.query("select 1 from tenancy.erasure_register where erasure_id = $1 and phase = 'open'", [
        erasureId,
      ]),
    );
    if (open.rows.length) await this.append({ phase: "close", erasure_id: erasureId, state });
  }

  /** The files that the database does not know, after a restore: each checked and in the chain. */
  async ahead(): Promise<ErasureRegisterEntry[]> {
    const last = await this.o.kernel.read(this.ctx, (tx) => this.last(tx));
    // An entry that was only reserved may be another one than the file.
    let no = last ? Number(last.no) + (last.written_at === null ? 0 : 1) : 0;
    let previous: string | null = null;
    if (no > 0) {
      const before = await this.read(no - 1);
      if (!before) throw unknown(`entry ${no - 1} is missing`);
      previous = canonicalDigest(before);
    }
    const out: ErasureRegisterEntry[] = [];
    for (; no <= MAX_NO; no++) {
      const e = await this.read(no);
      if (!e) break;
      if (e.previous !== previous) throw unknown(`entry ${no} does not follow the one before it`);
      out.push(e);
      previous = canonicalDigest(e);
    }
    if (await this.next(no - 1)) throw unknown(`entry ${no} appeared in the meantime`);
    return out;
  }

  /** Take over what `ahead` found, in the transaction of `tx` (platform scope). */
  async takeOver(tx: Tx, entries: readonly ErasureRegisterEntry[]): Promise<void> {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('tenancy.erasure_register', 0))");
    const last = await this.last(tx);
    for (const e of entries)
      await tx.query(
        // An entry that was only reserved gives its place to the file that exists.
        last?.written_at === null && Number(last.no) === e.no
          ? `update tenancy.erasure_register set erasure_id = $3, phase = $4, entry = $5::jsonb, digest = $6,
                    previous = $7, storage_key = $8, retain_until = $9, written_at = clock_timestamp()
              where tenant_id = $1 and no = $2`
          : `insert into tenancy.erasure_register
               (tenant_id, no, erasure_id, phase, entry, digest, previous, storage_key, retain_until, written_at)
             values ($1, $2, $3, $4, $5::jsonb, $6, $7, $8, $9, clock_timestamp())`,
        [
          PLATFORM_TENANT_ID,
          e.no,
          e.erasure_id ?? null,
          e.phase,
          JSON.stringify(e),
          canonicalDigest(e),
          e.previous,
          keyOf(e.no),
          new Date(Date.parse(e.at) + this.o.retainDays * DAY),
        ],
      );
  }
}
