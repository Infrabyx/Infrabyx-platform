// Regulated files that are needed for days only, in the bucket class `TRANSIENT` (PR-UDF-169; R1-D-717;
// threat model §3.395). Never the only copy of anything that has to be kept: from 13 May 2027 rule 8(3) of
// the DPDP Rules, 2025 asks for personal data and its logs for at least one year from the processing.
//   put     the reason and the last day are noted first, then the file is written.
//   read    until its last day.
//   erase   before that day, when its work is done.
//   tidy    the job, every day or more often. It looks at every file that is there: one under a legal hold
//           is copied to REGULATED at once, and one whose last day is over goes for good.
// Every removal asks for a legal hold first; the store asks once more (`transientHeld`). The ledger gets a
// file's hash, its purpose and its dates, and nothing of its content.
import type { SettingsService } from "@infrabyx/config/settings";
import {
  inClosedWorkspaces,
  type AuditSink,
  type KernelContext,
  type MutationKernel,
  type Tx,
} from "@infrabyx/contracts/kernel";
import {
  askLegalHolds,
  LEGAL_HOLD_BATCH,
  type LegalHoldCheck,
} from "@infrabyx/contracts/legal-hold";
import {
  TRANSIENT_DEFAULT_DAYS,
  TRANSIENT_MAX_DAYS,
  type StoragePort,
} from "@infrabyx/contracts/ports";
import { newId, sha256Hex, ulid } from "@infrabyx/crypto";
import {
  ConflictError,
  isAgentPrincipal,
  joinsAmbient,
  NotFoundError,
  PLATFORM_TENANT_ID,
} from "@infrabyx/tenancy";

export const TRANSIENT_SETTING = "connectors.transient.decisions";
const RESOURCE = "connectors.transient_file" as const;
/** After this a file that was never written is taken as given up: a write can come late. */
const GIVEN_UP_HOURS = 24;
const PURPOSE = /^[a-z][a-z0-9_]{0,59}$/;

class GivenUp extends ConflictError {}

/** What a file is there for, how long, and why it may go. */
export interface TransientPurpose {
  /** 1 to 30; 7 without it. */
  days?: number;
  /**
   * `kept_elsewhere`: the content is also kept elsewhere for as long as the law asks. `no_duty`: no law
   * asks for it.
   */
  basis: "kept_elsewhere" | "no_duty";
  /** In words, 10 to 500 characters: where it is kept, or why nothing asks. It is noted with each file. */
  reason: string;
}

export interface TransientFilesOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** e.g. `udofin`, as the platform's setting names it. */
  product: string;
  /** The owner's decision for this product, such as `R1-D-900`. Without it nothing is taken in. */
  enabled?: string;
  /** Reads the platform's own switch, `connectors.transient.decisions`. */
  settings: Pick<SettingsService, "get">;
  /** With its options `erasure` and `transient`. */
  storage: StoragePort;
  purposes: Readonly<Record<string, TransientPurpose>>;
  /** Whether a file is under a legal hold. A product without any answers with an empty list. */
  legalHolds: LegalHoldCheck;
  /** For how many years REGULATED locks the copy of a held file: 1 to 30. Nobody can shorten it. */
  keepYears: number;
}

export interface TransientFileInfo {
  id: string;
  purpose: string;
  sha256: string;
  bytes: number;
  lastDay: string;
  state: "taking" | "there" | "gone";
  addedAt: string;
  goneAt: string | null;
  /** Where its copy in REGULATED lies, for a file that came under a legal hold. */
  keptKey: string | null;
}

export interface TransientTidied {
  erased: number;
  /** Copied to REGULATED because of a legal hold. */
  kept: number;
  /**
   * What could not be done, by the file's id: a code of the store, never a value. Try again soon, and tell
   * somebody: the bucket deletes by itself 31 days after a file was written, and does not ask.
   */
  failed: { id: string; lastDay: string; code: string }[];
}

interface Row {
  id: string;
  storage_key: string;
  sha256: string;
  size_bytes: string;
  purpose: string;
  last_day: string;
  subject_refs: string[];
  state: "taking" | "there" | "gone";
  added_at: Date;
  kept_key: string | null;
  kept_until: Date | null;
  kept_at: Date | null;
  gone_at: Date | null;
  over: boolean;
}
const COLUMNS = `id, storage_key, sha256, size_bytes, purpose, to_char(last_day, 'YYYY-MM-DD') as last_day,
  subject_refs, state, added_at, kept_key, kept_until, kept_at, gone_at,
  (last_day < (now() at time zone 'UTC')::date and state = 'there'
    or state = 'taking' and added_at < now() - make_interval(hours => ${GIVEN_UP_HOURS})) as over`;

const job = (tenantId: string): KernelContext => ({
  tenantId,
  principal: { id: "svc_transient", type: "service", roles: [] },
});

/** The files among `rows` that are under a legal hold now. */
const holdsOf = (check: LegalHoldCheck, tx: Tx, rows: readonly Row[]): Promise<Set<string>> =>
  askLegalHolds(
    check,
    {
      tenantId: tx.ctx.tenantId,
      resourceType: RESOURCE,
      records: rows.map((r) => ({ id: r.id, subjectRefs: r.subject_refs })),
    },
    tx,
  );

/**
 * `transient.held` for the storage adapter: true while a file must stay, so for one under a legal hold that
 * has no proved copy yet, and for one that this table does not know.
 */
export function transientHeld(o: {
  kernel: MutationKernel;
  legalHolds: LegalHoldCheck;
}): (key: string) => Promise<boolean> {
  if (typeof o.legalHolds !== "function") throw new TypeError("`legalHolds` is needed");
  // A workspace that is closed for its erasure still has files, and a hold may come late.
  const kernel = inClosedWorkspaces(o.kernel);
  return async (key) => {
    const tenantId = /^tenant\/([^/]+)\//.exec(key)?.[1];
    if (!tenantId) return true;
    return kernel.read(job(tenantId), async (tx) => {
      const r = await tx.query<Row>(
        `select ${COLUMNS} from connectors.transient_file where tenant_id = $1 and storage_key = $2`,
        [tenantId, key],
      );
      const row = r.rows[0];
      if (!row) return true;
      return row.kept_at === null && (await holdsOf(o.legalHolds, tx, [row])).size > 0;
    });
  };
}

export class TransientFiles {
  private readonly erasing: Required<
    Pick<StoragePort, "eraseObject" | "erasableKeys" | "keepTransient">
  >;

  constructor(private readonly o: TransientFilesOptions) {
    const { storage } = o;
    // Off in the store as well: it would not find the file, and the row would call it gone.
    if (
      !storage.eraseObject ||
      !storage.erasableKeys ||
      !storage.keepTransient ||
      storage.descriptor.capabilities?.["keepTransient"] === "unsupported"
    )
      throw new TypeError("this storage has no files that live for days (its option `transient`)");
    this.erasing = {
      eraseObject: storage.eraseObject.bind(storage),
      erasableKeys: storage.erasableKeys.bind(storage),
      keepTransient: storage.keepTransient.bind(storage),
    };
    if (typeof o.legalHolds !== "function") throw new TypeError("`legalHolds` is needed");
    if (!Number.isInteger(o.keepYears) || o.keepYears < 1 || o.keepYears > 30)
      throw new RangeError("keepYears is a whole number from 1 to 30");
    for (const [name, p] of Object.entries(o.purposes)) {
      const days = p.days ?? TRANSIENT_DEFAULT_DAYS;
      if (!PURPOSE.test(name)) throw new RangeError(`not the name of a purpose: ${name}`);
      if (!Number.isInteger(days) || days < 1 || days > TRANSIENT_MAX_DAYS)
        throw new RangeError(`${name}: days is a whole number from 1 to ${TRANSIENT_MAX_DAYS}`);
      if (p.basis !== "kept_elsewhere" && p.basis !== "no_duty")
        throw new RangeError(`${name}: basis is kept_elsewhere or no_duty`);
      const reason = p.reason?.trim() ?? "";
      if (reason.length < 10 || reason.length > 500)
        throw new RangeError(`${name}: reason has 10 to 500 characters`);
    }
  }

  /**
   * Takes a file in. Not inside a transaction of yours (`kernel.ambient`): what is noted must stay when the
   * rest fails. After a failure the file may still be there; `tidy` removes it, and you put it again.
   */
  async put(
    ctx: KernelContext,
    req: {
      purpose: string;
      body: Uint8Array;
      contentType?: string;
      /** The tenant's named key, as in REGULATED. Not needed where the tenant has a key of its own. */
      keyRef?: string;
      /** By which a legal hold can name the file: ids of people or cases, never a name or a number. */
      subjectRefs?: readonly string[];
    },
  ): Promise<TransientFileInfo> {
    this.alone(ctx);
    const decision = await this.decision();
    const purpose = Object.hasOwn(this.o.purposes, req.purpose)
      ? this.o.purposes[req.purpose]
      : undefined;
    if (!purpose) throw new NotFoundError("purpose of a file that lives for days");
    if (!req.body.byteLength) throw new RangeError("the file is empty");
    // A store that cannot erase for good says so here, before the file exists.
    await this.erasing.erasableKeys(ctx.tenantId, { limit: 1 });
    const id = newId("slf");
    const key = `tenant/${ctx.tenantId}/transient/${ulid()}`;
    const sha256 = sha256Hex(req.body);
    const days = purpose.days ?? TRANSIENT_DEFAULT_DAYS;
    const row = await this.mutate(ctx, "connectors.transient.take", id, async (tx) => {
      const r = await tx.query<Row>(
        `insert into connectors.transient_file
           (id, tenant_id, storage_key, sha256, size_bytes, purpose, basis, reason, life_days, last_day,
            subject_refs, decision, added_by)
         values ($1, $2, $3, $4, $5, $6, $7, $8, $9, (clock_timestamp() at time zone 'UTC')::date + $9::int,
                 $10::text[], $11, $12)
         returning ${COLUMNS}`,
        [
          id,
          ctx.tenantId,
          key,
          sha256,
          req.body.byteLength,
          req.purpose,
          purpose.basis,
          purpose.reason.trim(),
          days,
          [...new Set(req.subjectRefs ?? [])],
          decision,
          ctx.principal.id,
        ],
      );
      return r.rows[0]!;
    });
    await this.o.storage.put(key, req.body, {
      bucketClass: "TRANSIENT",
      sha256,
      transient: { purpose: req.purpose, lastDay: row.last_day },
      ...(req.contentType ? { contentType: req.contentType } : {}),
      ...(req.keyRef ? { keyRef: req.keyRef } : {}),
    });
    try {
      return info(
        await this.mutate(ctx, "connectors.transient.put", id, async (tx) => {
          const r = await tx.query<Row>(
            `update connectors.transient_file set state = 'there'
              where id = $1 and tenant_id = $2 and state = 'taking' returning ${COLUMNS}`,
            [id, ctx.tenantId],
          );
          if (!r.rows[0]) throw new GivenUp("this file was given up");
          return r.rows[0];
        }),
      );
    } catch (e) {
      // The write came after `tidy` had noted that nothing is there: no later run would look for it.
      if (e instanceof GivenUp) await this.erasing.eraseObject(key);
      throw e;
    }
  }

  /** The content, until the last day. */
  async read(
    ctx: KernelContext,
    id: string,
  ): Promise<TransientFileInfo & { body: Uint8Array; contentType?: string }> {
    const row = await this.row(ctx, id);
    if (row.state !== "there" || row.over) throw new NotFoundError("file");
    const o = await this.o.storage.get(row.storage_key);
    return {
      ...info(row),
      body: o.body,
      ...(o.meta.contentType ? { contentType: o.meta.contentType } : {}),
    };
  }

  /** What is noted about it, also when it is gone. */
  async info(ctx: KernelContext, id: string): Promise<TransientFileInfo> {
    return info(await this.row(ctx, id));
  }

  /**
   * Its work is done: it goes now, with every version. One under a legal hold is copied to REGULATED first,
   * and the answer names the copy.
   */
  async erase(ctx: KernelContext, id: string): Promise<TransientFileInfo> {
    this.settles(ctx);
    const row = await this.row(ctx, id);
    if (row.state === "gone") return info(row);
    if (row.state === "taking" && !row.over)
      throw new ConflictError("this file is not written yet");
    const held = await this.o.kernel.read(ctx, (tx) => holdsOf(this.o.legalHolds, tx, [row]));
    if (held.size && !row.kept_at) await this.keep(ctx, row);
    return info(await this.remove(ctx, row));
  }

  /** The job, for one tenant: every day or more often. It goes on when the class is switched off. */
  async tidy(ctx: KernelContext): Promise<TransientTidied> {
    this.settles(ctx);
    // Also in a workspace that an erasure closed: there the bucket's own rule goes on as well.
    const kernel = inClosedWorkspaces(this.o.kernel);
    const done: TransientTidied = { erased: 0, kept: 0, failed: [] };
    let after = "";
    for (;;) {
      const { rows, held } = await kernel.read(ctx, async (tx) => {
        const r = await tx.query<Row>(
          `select ${COLUMNS} from connectors.transient_file
            where tenant_id = $1 and state <> 'gone' and id > $2 order by id limit $3`,
          [ctx.tenantId, after, LEGAL_HOLD_BATCH],
        );
        return { rows: r.rows, held: await holdsOf(this.o.legalHolds, tx, r.rows) };
      });
      for (const row of rows)
        try {
          // Not only on its last day: a copy is made as soon as a hold is there.
          if (held.has(row.id) && !row.kept_at && (row.state === "there" || row.over))
            if (await this.keep(ctx, row, kernel)) done.kept++;
          if (row.over) {
            await this.remove(ctx, row, kernel);
            done.erased++;
          }
        } catch (e) {
          // One that cannot go does not keep the others waiting.
          const code = (e as { code?: unknown }).code;
          done.failed.push({
            id: row.id,
            lastDay: row.last_day,
            code: typeof code === "string" ? code : "unknown",
          });
        }
      if (rows.length < LEGAL_HOLD_BATCH) return done;
      after = rows.at(-1)!.id;
    }
  }

  // ---------------------------------------------------------------------------------------------------

  /**
   * The copy in REGULATED: noted where, then written and proved, then noted that it is there. False when
   * the file was given up before anything of it was written.
   */
  private async keep(ctx: KernelContext, row: Row, kernel = this.o.kernel): Promise<boolean> {
    const plan = row.kept_key
      ? { key: row.kept_key, until: row.kept_until! }
      : { key: `tenant/${ctx.tenantId}/transient_held/${ulid()}`, until: this.keepUntil() };
    if (!row.kept_key)
      await this.mutate(
        ctx,
        "connectors.transient.keep_begin",
        row.id,
        async (tx) =>
          this.changed(
            await tx.query<Row>(
              `update connectors.transient_file set kept_key = $3, kept_until = $4
              where id = $1 and tenant_id = $2 and kept_key is null and state <> 'gone' returning ${COLUMNS}`,
              [row.id, ctx.tenantId, plan.key, plan.until],
            ),
          ),
        kernel,
      );
    let copy: { sha256: string };
    try {
      copy = await this.erasing.keepTransient(row.storage_key, plan.key, plan.until);
    } catch (e) {
      if (row.state === "taking" && (e as { code?: unknown }).code === "IPB-STOR-001") return false;
      throw e;
    }
    if (copy.sha256 !== row.sha256)
      throw new ConflictError("the copy is not the file that was noted");
    await this.mutate(
      ctx,
      "connectors.transient.keep",
      row.id,
      async (tx) =>
        this.changed(
          await tx.query<Row>(
            `update connectors.transient_file set kept_at = now()
            where id = $1 and tenant_id = $2 and kept_at is null and state <> 'gone' returning ${COLUMNS}`,
            [row.id, ctx.tenantId],
          ),
        ),
      kernel,
    );
    return true;
  }

  private keepUntil(): Date {
    const d = new Date();
    d.setUTCFullYear(d.getUTCFullYear() + this.o.keepYears);
    return d;
  }

  private async remove(ctx: KernelContext, row: Row, kernel = this.o.kernel): Promise<Row> {
    await this.erasing.eraseObject(row.storage_key);
    return this.mutate(
      ctx,
      "connectors.transient.erase",
      row.id,
      async (tx) =>
        this.changed(
          await tx.query<Row>(
            `update connectors.transient_file set state = 'gone', gone_at = now(), subject_refs = '{}'
            where id = $1 and tenant_id = $2 and state <> 'gone' returning ${COLUMNS}`,
            [row.id, ctx.tenantId],
          ),
        ),
      kernel,
    );
  }

  private changed(r: { rows: Row[] }): Row {
    if (!r.rows[0]) throw new ConflictError("another run has settled this file");
    return r.rows[0];
  }

  private async row(ctx: KernelContext, id: string): Promise<Row> {
    const r = await this.o.kernel.read(ctx, (tx) =>
      tx.query<Row>(
        `select ${COLUMNS} from connectors.transient_file where id = $1 and tenant_id = $2`,
        [id, ctx.tenantId],
      ),
    );
    if (!r.rows[0]) throw new NotFoundError("file");
    return r.rows[0];
  }

  /**
   * Hash, purpose and dates: that is all the ledger gets. They stand in the entry itself, among its
   * business ids, because of `after` a ledger keeps a digest only; when it happened is the entry's time.
   */
  private mutate(
    ctx: KernelContext,
    action: string,
    id: string,
    f: (tx: Tx) => Promise<Row>,
    kernel = this.o.kernel,
  ): Promise<Row> {
    return kernel.mutate(
      ctx,
      async (tx) => {
        const row = await f(tx);
        const kept = row.kept_until?.toISOString().slice(0, 10);
        await this.o.audit.record(tx, {
          action,
          resourceType: RESOURCE,
          resourceId: id,
          after: { state: row.state, kept: row.kept_at !== null },
          businessIds: [
            `sha256:${row.sha256}`,
            `purpose:${row.purpose}`,
            `last_day:${row.last_day}`,
            ...(kept ? [`kept_until:${kept}`] : []),
          ],
        });
        return row;
      },
      { action },
    );
  }

  /** What is noted must be there when the next step fails: a transaction around it would take it back. */
  private alone(ctx: KernelContext): void {
    if (joinsAmbient(this.o.kernel, ctx))
      throw new ConflictError("this runs outside of any other mutation (`kernel.ambient`)");
  }

  private settles(ctx: KernelContext): void {
    if (isAgentPrincipal(ctx)) throw new ConflictError("an agent never removes a file");
    this.alone(ctx);
  }

  /** The decision that both switches name, read each time. */
  private async decision(): Promise<string> {
    const { product, enabled } = this.o;
    const named = enabled?.trim()
      ? await this.o.settings.get(
          {
            tenantId: PLATFORM_TENANT_ID,
            scope: "platform",
            principal: { id: "svc_transient", type: "service", roles: ["PLT_SECURITY_OFFICER"] },
          },
          TRANSIENT_SETTING,
        )
      : [];
    if (!enabled || !Array.isArray(named) || !named.includes(`${product}:${enabled}`))
      throw new ConflictError("files that live for days are switched off");
    return enabled;
  }
}

const info = (r: Row): TransientFileInfo => ({
  id: r.id,
  purpose: r.purpose,
  sha256: r.sha256,
  bytes: Number(r.size_bytes),
  lastDay: r.last_day,
  state: r.state,
  addedAt: r.added_at.toISOString(),
  goneAt: r.gone_at?.toISOString() ?? null,
  keptKey: r.kept_at ? r.kept_key : null,
});
