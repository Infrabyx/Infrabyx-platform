// The end of the ledger's oldest part (Udofin PR-UDF-178; docs/phases/R1-udofin-clean-up-plan.md;
// audit/0018; R1-D-812, R1-D-826). Off by itself.
//   The lines of whole days go, up to a day that has a signed anchor. The anchor stays, with one signed
//   row about the cut, and the chain begins there: `AuditService.verify` checks both signatures first.
//   Two people of the platform's staff decide, each with a hardware passkey: one asks, after a count, and
//   another one approves. 72 hours later the job begins, at most 30 days after the approval.
//   Never a line that is younger than the years of the product, and PostgreSQL holds eight as the least.
//   No legal hold of the platform's packages may be open (`LegalHolds`, and those of consent and trust);
//   PostgreSQL asks that too before each batch.
//   The product says before every step whether anybody in the workspace is under a legal hold, and from
//   which day on something must stay. If it cannot say, nothing goes. A day of which one line must stay
//   does not go, and no later day either.
import type { SettingsService } from "@infrabyx/config/settings";
import { IpbError } from "@infrabyx/contracts/errors";
import { inClosedWorkspaces } from "@infrabyx/contracts/kernel";
import type { KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import type { KmsPort, StoragePort, VerifiedClaims } from "@infrabyx/contracts/ports";
import { canonicalDigest, canonicalize, newId, signRecord } from "@infrabyx/crypto";
import {
  assertHardwarePasskey,
  assertPlatformPerson,
  CLEANUP_SETTING,
  ConflictError,
  isSamePlatformPerson,
  lockErasures,
  NotFoundError,
  PLATFORM_TENANT_ID,
  platformPersonIn,
} from "@infrabyx/tenancy";
import { laneHeadMismatch, lanePosition, verifyChain, type LaneHead } from "./chain.js";
import {
  anchorLanes,
  chainStart,
  CUT_COLUMNS,
  cutBody,
  cutCounts,
  cutHolds,
  cutMatchesAnchor,
  cutProgress,
  lastCut,
  signatureHolds,
  toCut,
  type AnchorKeys,
  type LedgerCutStart,
} from "./cut-start.js";
import { toEntry, type AnchorFile, type LedgerRow } from "./service.js";
import type { PgAuditSink } from "./sink.js";

export const LEDGER_CUT_PRINCIPAL_ID = "svc_ledger_cut";
/** Nothing in the ledger is kept for a shorter time (IPB-02-52; audit/0018). */
export const LEDGER_MIN_YEARS = 8;
/** How long after the approval a cut begins, and how long the approval is good. */
export const LEDGER_CUT_WAIT_HOURS = 72;
export const LEDGER_CUT_LAPSE_DAYS = 30;
/** The people who ask and who approve. */
export const LEDGER_CUT_ROLES = ["PLT_SUPER_ADMIN", "PLT_SECURITY_OFFICER"] as const;

/** What the product says before every step. */
export interface LedgerStay {
  /**
   * `none` only when nobody and nothing in the workspace is under a legal hold of your own. The holds of
   * `LegalHolds`, of `ConsentSubjects.legalHold` and of `TrustSweep.legalHold` are read here as well.
   */
  hold: "none" | "held";
  /**
   * The first day (`YYYY-MM-DD`, UTC) of which a line must stay: for a law, a running contract, open
   * proceedings or the product's own policy. No line of this day or a later one goes.
   */
  keepFrom: string;
}

export interface LedgerCutsOptions {
  kernel: MutationKernel;
  audit: PgAuditSink;
  settings: Pick<SettingsService, "get">;
  storage: Pick<StoragePort, "get">;
  kms: KmsPort;
  /** The key that signs the anchors; it signs the row of a cut too. */
  anchorKeyId: string;
  /** The keys that signed anchors before. An anchor of any other key is refused. */
  retiredAnchorKeyIds?: readonly string[];
  /** As in the setting `trust.cleanup.decisions`: `product:ledger:years:decision`. */
  product: string;
  /** For how many years a line is kept: 8 at least. */
  keepYears: number;
  /** The owner's recorded decision. */
  decision: string;
  /**
   * Asked in the transaction of the step, in the tenant's own context. Where your product places a hold,
   * take `lockErasures(tx)` of `@infrabyx/tenancy` first, or a batch can pass it.
   */
  stays: (tx: Tx, w: { tenantId: string; throughDay: string }) => Promise<LedgerStay>;
  /** How many lines go in one transaction (default 1,000, at most 10,000). */
  batch?: number;
  now?: () => number;
}

/** What would go, before anybody asks for it. */
export interface LedgerCutCount {
  throughDay: string;
  anchorId: string;
  entries: number;
  /** The time of the youngest of these lines, ISO 8601. */
  lastAt: string;
}

export interface LedgerCut {
  id: string;
  throughDay: string;
  entries: number;
  /** How many of them went. */
  gone: number;
  lastAt: string;
  keepYears: number;
  decision: string;
  requestedBy: string;
  requestedAt: string;
  approvedBy: string | null;
  approvedAt: string | null;
  cancelledBy: string | null;
  cancelledAt: string | null;
  begunAt: string | null;
  doneAt: string | null;
  /** Who stopped it after it had begun: the lines that were left stay. */
  stoppedBy: string | null;
}

interface CutRow extends LedgerCutStart {
  cancelled_by: string | null;
  cancelled_at: string | null;
  begun_at: string | null;
  done_at: string | null;
  stopped_by: string | null;
}

const WORD = /^[^\s:]{1,80}$/;
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const isDay = (d: unknown): d is string =>
  typeof d === "string" &&
  DAY.test(d) &&
  !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) &&
  new Date(`${d}T00:00:00Z`).toISOString().startsWith(d);
const PAGE = 5000;
/** Another run was first: nothing is written, and it is no error. */
const FIRST = new Error("another run has done this");
const unlessFirst = (e: unknown): null => {
  if (e !== FIRST) throw e;
  return null;
};

const refuse = (detail: string, refusal: string) =>
  new IpbError("IPB-SEC-005", { detail, meta: { refusal } });

/** The lines at or before an anchor: `$1` its lanes, `$2` its highest number. */
const GOING = `audit.ledger l join jsonb_to_recordset($1::jsonb) as h (lane integer, seq bigint)
    on h.lane = coalesce(l.lane, 0) and coalesce(l.lane_seq, l.seq) <= h.seq
  where l.tenant_id = current_setting('app.tenant_id', true) and l.seq <= $2`;

export class LedgerCuts {
  private readonly kernel: MutationKernel;
  private readonly entry: string;
  private readonly batch: number;
  private readonly now: () => number;
  private readonly keys: AnchorKeys;

  constructor(private readonly o: LedgerCutsOptions) {
    if (!Number.isInteger(o.keepYears) || o.keepYears < LEDGER_MIN_YEARS || o.keepYears > 100)
      throw new RangeError(`keepYears is a whole number from ${LEDGER_MIN_YEARS} to 100`);
    if (!WORD.test(o.product) || !WORD.test(o.decision))
      throw new TypeError("product and decision are words without a colon or a space");
    if (typeof o.stays !== "function")
      throw new TypeError("stays: the product says what has to stay");
    this.batch = o.batch ?? 1000;
    if (!Number.isInteger(this.batch) || this.batch < 1 || this.batch > 10_000)
      throw new RangeError("batch is a whole number from 1 to 10000");
    this.kernel = inClosedWorkspaces(o.kernel);
    this.entry = `${o.product}:ledger:${o.keepYears}:${o.decision}`;
    this.now = o.now ?? Date.now;
    this.keys = { kms: o.kms, keyIds: [o.anchorKeyId, ...(o.retiredAnchorKeyIds ?? [])] };
  }

  /** What a cut up to the end of `day` (UTC) would take. It changes nothing. */
  async count(caller: KernelContext, tenantId: string, day: string): Promise<LedgerCutCount> {
    assertPlatformPerson(caller, ...LEDGER_CUT_ROLES);
    await this.assertOn();
    const p = await this.plan(platformPersonIn(caller, tenantId), day);
    return { throughDay: day, anchorId: p.anchorId, entries: p.entries, lastAt: p.lastAt };
  }

  /**
   * One person asks. `entries` is the number that they saw in `count`: another number is refused. The
   * lines that would go are checked against the signed anchor first; a broken chain keeps them.
   */
  async request(
    caller: KernelContext,
    claims: VerifiedClaims,
    r: { tenantId: string; day: string; entries: number },
  ): Promise<LedgerCut> {
    assertPlatformPerson(caller, ...LEDGER_CUT_ROLES);
    assertHardwarePasskey(caller, claims, this.now());
    await this.assertOn();
    const ctx = platformPersonIn(caller, r.tenantId);
    const p = await this.plan(ctx, r.day);
    if (p.entries !== r.entries)
      throw new ConflictError(`${p.entries} lines would go, not ${r.entries}: count again`);
    await this.proveChain(ctx, p.lanes, p.file.seq, p.entries);
    const id = newId("lct");
    return this.kernel.mutate(
      ctx,
      async (tx) => {
        await this.assertMayGo(tx, r.day, p.lastAt);
        const open = await tx.query(
          "select 1 from audit.ledger_cut where done_at is null and cancelled_at is null",
        );
        if (open.rows.length) throw new ConflictError("another cut of this ledger is open");
        await tx.query(
          `insert into audit.ledger_cut (id, tenant_id, decision, keep_years, through_day, anchor_id, anchor_seq,
             anchor_hash, anchor_file, lanes, entries, last_at, requested_by, requested_subject)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)`,
          [
            id,
            r.tenantId,
            this.o.decision,
            this.o.keepYears,
            r.day,
            p.anchorId,
            p.file.seq,
            p.file.head_hash,
            JSON.stringify(p.file),
            JSON.stringify(p.lanes),
            p.entries,
            p.lastAt,
            caller.principal.id,
            caller.principal.subject ?? null,
          ],
        );
        const c = await this.find(tx, id);
        await this.note(tx, "request", id, said(c, "request"));
        return view(c);
      },
      { action: "audit.ledger_cut.request" },
    );
  }

  /** Another person approves what was counted. The 72 hours begin. */
  async approve(
    caller: KernelContext,
    claims: VerifiedClaims,
    r: { tenantId: string; id: string },
  ): Promise<LedgerCut> {
    assertPlatformPerson(caller, ...LEDGER_CUT_ROLES);
    assertHardwarePasskey(caller, claims, this.now());
    await this.assertOn();
    const ctx = platformPersonIn(caller, r.tenantId);
    const asked = await this.kernel.read(ctx, (tx) => this.find(tx, r.id));
    for (const id of [asked.requested_by, asked.requested_subject])
      if (id && (await isSamePlatformPerson(this.kernel, caller, id)))
        throw refuse("another person approves", "same_person");
    return this.kernel.mutate(
      ctx,
      async (tx) => {
        const c = await this.find(tx, r.id, true);
        this.assertOpen(c);
        if (c.approved_at) throw new ConflictError("this cut is approved");
        this.assertOurs(c);
        await this.assertMayGo(tx, c.through_day, c.last_at);
        await tx.query(
          "update audit.ledger_cut set approved_at = now(), approved_by = $2, approved_subject = $3 where id = $1",
          [c.id, caller.principal.id, caller.principal.subject ?? null],
        );
        await this.note(tx, "approve", c.id, said(c, "approve"));
        return view(await this.find(tx, c.id));
      },
      { action: "audit.ledger_cut.approve" },
    );
  }

  /** One person alone stops a cut that has not begun, also while the switch is off. */
  async cancel(caller: KernelContext, r: { tenantId: string; id: string }): Promise<LedgerCut> {
    assertPlatformPerson(caller, ...LEDGER_CUT_ROLES);
    return this.kernel.mutate(
      platformPersonIn(caller, r.tenantId),
      async (tx) => {
        const c = await this.find(tx, r.id, true);
        this.assertOpen(c);
        if (c.begun_at) throw new ConflictError("this cut has begun");
        await tx.query(
          "update audit.ledger_cut set cancelled_at = now(), cancelled_by = $2 where id = $1",
          [c.id, caller.principal.id],
        );
        await this.note(tx, "cancel", c.id, {});
        return view(await this.find(tx, c.id));
      },
      { action: "audit.ledger_cut.cancel" },
    );
  }

  /**
   * One person alone ends a cut that has begun, also while the switch is off: for good. The lines that are
   * left stay, `verify` checks them, and a cut up to a later day that has lines of its own can take them.
   * In a workspace that has left, such a day can be years away. For a hold that lasts, or when your
   * years or your decision have changed in between (`run` then answers `blocked`).
   */
  async stop(caller: KernelContext, r: { tenantId: string; id: string }): Promise<LedgerCut> {
    assertPlatformPerson(caller, ...LEDGER_CUT_ROLES);
    return this.kernel.mutate(
      platformPersonIn(caller, r.tenantId),
      async (tx) => {
        const c = await this.find(tx, r.id, true);
        this.assertOpen(c);
        if (!c.begun_at) throw new ConflictError("this cut has not begun: cancel it");
        await tx.query(
          "update audit.ledger_cut set done_at = now(), stopped_by = $2 where id = $1",
          [c.id, caller.principal.id],
        );
        await this.note(tx, "stop", c.id, cutProgress(c, c.gone));
        return view(await this.find(tx, c.id));
      },
      { action: "audit.ledger_cut.stop" },
    );
  }

  /** Every cut of the context's workspace, the newest first: for its own people and for the staff. */
  async list(ctx: KernelContext): Promise<LedgerCut[]> {
    return this.kernel.read(ctx, async (tx) => {
      const r = await tx.query<Record<string, unknown>>(
        `select ${CUT_COLUMNS} from audit.ledger_cut c order by c.requested_at desc, c.id desc`,
      );
      return r.rows.map((x) => view(toCut(x) as unknown as CutRow));
    });
  }

  /**
   * The daily job for one workspace: `TenantSweep.withClosed().run((ctx) => cuts.run(ctx))`. It begins the
   * cut whose 72 hours are over, or goes on with one that stopped. `gone`: how many lines went now.
   * A hold that came in between stops it; the lines that are left go when the hold has ended. `blocked`: a
   * cut has begun under other years or another decision; nothing goes until somebody stops it.
   */
  async run(
    tenant: KernelContext,
  ): Promise<{ gone: number; state: "none" | "waits" | "blocked" | "done" }> {
    if (!(await this.on())) return { gone: 0, state: "none" };
    const ctx: KernelContext = {
      tenantId: tenant.tenantId,
      principal: { id: LEDGER_CUT_PRINCIPAL_ID, type: "service", roles: ["SVC_LEDGER_CUT"] },
    };
    const open = await this.kernel.read(ctx, (tx) => this.open(tx));
    if (!open) return { gone: 0, state: "none" };
    if (open.decision !== this.o.decision || open.keep_years !== this.o.keepYears)
      return { gone: 0, state: open.begun_at ? "blocked" : "none" };
    if (!open.begun_at) {
      const at = open.approved_at ? Date.parse(open.approved_at) : NaN;
      const hours = (this.now() - at) / 3_600_000;
      // Not approved, too early, or an approval that has grown old: somebody cancels that one.
      if (!(hours >= LEDGER_CUT_WAIT_HOURS && hours <= LEDGER_CUT_LAPSE_DAYS * 24))
        return { gone: 0, state: "waits" };
      await this.begin(ctx, open);
    }
    // Another run has ended it in the meantime.
    if (!(await this.proveLeft(ctx, open.id))) return { gone: 0, state: "done" };
    let gone = 0;
    for (;;) {
      // Switched off in between: it stops here.
      if (!(await this.on())) return { gone, state: "waits" };
      const n = await this.step(ctx, open.id);
      if (n === null) return { gone, state: "done" };
      gone += n;
      if (n < this.batch) return { gone, state: "done" };
    }
  }

  // ---- the steps

  /** From here on the chain begins at the anchor: signed first, and only then the lines go. */
  private async begin(ctx: KernelContext, c: CutRow): Promise<void> {
    const anchor = await this.anchorOf(ctx, c.through_day);
    if (anchor.id !== c.anchor_id || !cutMatchesAnchor({ ...c, anchor: anchor.row }))
      throw new ConflictError("the anchor of this cut has changed");
    await this.assertSigned(c.anchor_file);
    await this.kernel.read(ctx, (tx) => this.assertWholeDay(tx, c.anchor_file, c.last_at));
    await this.proveChain(ctx, c.lanes, c.anchor_seq, c.entries);
    await this.kernel
      .mutate(
        ctx,
        async (tx) => {
          await lockErasures(tx);
          const now = await this.find(tx, c.id, true);
          this.assertOpen(now);
          // A second run at the same time: the first one has signed it.
          if (now.begun_at) throw FIRST;
          await this.assertMayGo(tx, now.through_day, now.last_at);
          await this.assertTwoPeople(tx, now);
          const body = cutBody(now);
          const signature = await signRecord(this.o.kms, this.o.anchorKeyId, canonicalize(body), {
            now: new Date(this.now()),
          });
          await tx.query(
            "update audit.ledger_cut set begun_at = now(), signature = $2 where id = $1",
            [c.id, JSON.stringify(signature)],
          );
          await this.note(tx, "begin", c.id, { ...body, signature: signature.value });
        },
        { action: "audit.ledger_cut.begin" },
      )
      .catch(unlessFirst);
  }

  /** How many lines went, or null when the cut has ended meanwhile: by another run, or stopped. */
  private async step(ctx: KernelContext, id: string): Promise<number | null> {
    // Nothing goes for a cut that is not signed as it stands. After the begin nobody can change the row.
    const begun = await this.kernel.read(ctx, (tx) => lastCut(tx));
    if (begun?.id !== id || !(await cutHolds(this.keys, begun)))
      throw refuse("the signature of this cut is not good", "cut_signature");
    const gone = await this.kernel
      .mutate(
        ctx,
        async (tx) => {
          await lockErasures(tx);
          const c = await this.find(tx, id, true);
          if (c.done_at) throw FIRST;
          await this.assertMayGo(tx, c.through_day, c.last_at);
          const r = await tx.query<{ n: string }>(
            "select audit.ledger_cut_rows($1, $2)::text as n",
            [id, this.batch],
          );
          const n = Number(r.rows[0]!.n);
          await this.note(tx, "batch", id, cutProgress(c, c.gone + n));
          return n;
        },
        { action: "audit.ledger_cut.batch" },
      )
      .catch(unlessFirst);
    if (gone !== null && gone < this.batch)
      await this.kernel
        .mutate(
          ctx,
          async (tx) => {
            const c = await this.find(tx, id, true);
            if (c.done_at) throw FIRST;
            await tx.query("update audit.ledger_cut set done_at = now() where id = $1", [id]);
            await this.note(tx, "end", id, { entries: c.entries, through_day: c.through_day });
          },
          { action: "audit.ledger_cut.end" },
        )
        .catch(unlessFirst);
    return gone;
  }

  // ---- the rules

  private async on(): Promise<boolean> {
    const ctx: KernelContext = {
      tenantId: PLATFORM_TENANT_ID,
      scope: "platform",
      principal: {
        id: LEDGER_CUT_PRINCIPAL_ID,
        type: "service",
        roles: ["PLT_SECURITY_OFFICER"],
      },
    };
    const list: unknown = await this.o.settings.get(ctx, CLEANUP_SETTING);
    if (!Array.isArray(list) || !list.includes(this.entry)) return false;
    // The platform's own years are a floor for every product.
    const years: unknown = await this.o.settings.get(ctx, "ipb.sec.ledger_retention_years");
    return typeof years === "number" && this.o.keepYears >= years;
  }
  private async assertOn(): Promise<void> {
    if (!(await this.on()))
      throw refuse("the end of the ledger's oldest part is switched off", "switched_off");
  }

  private assertOpen(c: CutRow): void {
    if (c.cancelled_at || c.done_at) throw new ConflictError("this cut has ended");
  }
  /** Asked for under other years or another decision: it is cancelled, and somebody asks anew. */
  private assertOurs(c: CutRow): void {
    if (c.decision !== this.o.decision || c.keep_years !== this.o.keepYears)
      throw new ConflictError("this cut was asked for under another decision");
  }

  private async assertMayGo(tx: Tx, throughDay: string, lastAt: string): Promise<void> {
    const old = await tx.query<{ ok: boolean }>(
      "select $1::timestamptz < now() - make_interval(years => $2) as ok",
      [lastAt, this.o.keepYears],
    );
    if (!old.rows[0]?.ok)
      throw refuse(`a line of the ledger is kept for ${this.o.keepYears} years`, "too_young");
    const held = await tx.query<{ held: boolean }>("select audit.ledger_held() as held");
    if (held.rows[0]?.held !== false)
      throw refuse("a legal hold in the workspace keeps the whole ledger", "legal_hold");
    const s: Partial<LedgerStay> | undefined = await this.o.stays(tx, {
      tenantId: tx.ctx.tenantId,
      throughDay,
    });
    if (s?.hold !== "none")
      throw refuse("a legal hold in the workspace keeps the whole ledger", "legal_hold");
    if (!isDay(s.keepFrom))
      throw refuse("the product cannot say from which day on something must stay", "stay_unknown");
    if (throughDay >= s.keepFrom || Date.parse(lastAt) >= Date.parse(`${s.keepFrom}T00:00:00Z`))
      throw refuse(`something of ${s.keepFrom} or later must stay`, "must_stay");
  }

  /** The two people are in the ledger, each with what they decided on. */
  private async assertTwoPeople(tx: Tx, c: CutRow): Promise<void> {
    for (const [step, who] of [
      ["request", c.requested_by],
      ["approve", c.approved_by],
    ] as const) {
      const r = await tx.query<{ actor_id: string; after_digest: string | null }>(
        `select actor_id, after_digest from audit.ledger
          where resource_type = 'ledger_cut' and resource_id = $1 and action = $2`,
        [c.id, `audit.ledger_cut.${step}`],
      );
      const [line] = r.rows;
      if (
        r.rows.length !== 1 ||
        line!.actor_id !== who ||
        line!.after_digest !== canonicalDigest(said(c, step))
      )
        throw refuse(`the ledger does not name who did: ${step}`, "not_decided");
    }
  }

  // ---- what goes

  private async plan(ctx: KernelContext, day: string) {
    if (!isDay(day)) throw new RangeError("day is a calendar date, YYYY-MM-DD (UTC)");
    const { id, row, key } = await this.anchorOf(ctx, day);
    const file = JSON.parse(
      new TextDecoder().decode((await this.o.storage.get(key)).body),
    ) as AnchorFile;
    if (
      file.tenant_id !== ctx.tenantId ||
      file.anchor_date !== day ||
      file.head_hash !== row.head_hash ||
      file.signature.value !== row.signature
    )
      throw new ConflictError(`the file of the anchor of ${day} is not the one that was signed`);
    await this.assertSigned(file);
    const last = await this.kernel.read(ctx, (tx) => lastCut(tx));
    if (last && last.anchor_seq >= file.seq)
      throw new ConflictError(
        `a cut up to ${last.through_day} ends at the same line or a later one: take a later day that has lines of its own`,
      );
    const lanes = anchorLanes(file);
    const g = await this.kernel.read(ctx, (tx) => this.going(tx, lanes, file.seq));
    if (!g.entries || !g.lastAt)
      throw new ConflictError(`no line of the ledger is as old as ${day}`);
    const lastAt = g.lastAt;
    await this.kernel.read(ctx, (tx) => this.assertWholeDay(tx, file, lastAt));
    return { anchorId: id, file, lanes, entries: g.entries, lastAt: g.lastAt };
  }

  private async anchorOf(ctx: KernelContext, day: string) {
    const r = await this.kernel.read(ctx, (tx) =>
      tx.query<{
        id: string;
        head_hash: string;
        signature: string;
        key_id: string;
        storage_key: string;
      }>(
        "select id, head_hash, signature, key_id, storage_key from audit.anchor where anchor_date = $1::date",
        [day],
      ),
    );
    const a = r.rows[0];
    if (!a) throw refuse(`${day} has no signed anchor`, "no_anchor");
    return {
      id: a.id,
      key: a.storage_key,
      row: { head_hash: a.head_hash, signature: a.signature, key_id: a.key_id, anchor_date: day },
    };
  }

  /**
   * A day goes as a whole or not at all: its anchor was signed when the day was over, no line of it or of
   * an earlier day lies behind the anchor, and no line of a later day before it.
   */
  private async assertWholeDay(tx: Tx, file: AnchorFile, lastAt: string): Promise<void> {
    const over = Date.parse(`${file.anchor_date}T00:00:00Z`) + 86_400_000;
    const behind = await tx.query(
      `select 1 from audit.ledger l
         left join jsonb_to_recordset($1::jsonb) as h (lane integer, seq bigint) on h.lane = coalesce(l.lane, 0)
        where l.occurred_at < $2 and coalesce(l.lane_seq, l.seq) > coalesce(h.seq, 0) limit 1`,
      [JSON.stringify(anchorLanes(file)), new Date(over).toISOString()],
    );
    if (!(Date.parse(file.created_at) >= over) || Date.parse(lastAt) >= over || behind.rows.length)
      throw refuse(
        `the anchor of ${file.anchor_date} does not end with that day: take another day`,
        "day_split",
      );
  }

  private async assertSigned(file: AnchorFile): Promise<void> {
    const { signature, ...body } = file;
    if (!(await signatureHolds(this.keys, signature, body)))
      throw refuse("the signature of the anchor is not good", "anchor_signature");
  }

  private async going(tx: Tx, lanes: readonly LaneHead[], seq: number) {
    const r = await tx.query<{ n: string; last: Date | null }>(
      `select count(*)::text as n, max(l.occurred_at) as last from ${GOING}`,
      [JSON.stringify(lanes), seq],
    );
    return { entries: Number(r.rows[0]!.n), lastAt: r.rows[0]!.last?.toISOString() ?? null };
  }

  /**
   * Before every run, also of a cut that a hold had stopped: what is left is whole up to the anchor, and
   * nothing is missing. A line that was changed in between is evidence and does not go. All of it is read
   * from one snapshot, so that a second run at the same time does not look like a deletion. False: the cut
   * has ended.
   */
  private async proveLeft(ctx: KernelContext, id: string): Promise<boolean> {
    return this.kernel.read(
      ctx,
      async (tx) => {
        if ((await this.find(tx, id)).done_at) return false;
        const c = await lastCut(tx);
        if (c?.id !== id || !(await cutHolds(this.keys, c)))
          throw refuse("the signature of this cut is not good", "cut_signature");
        if (!(await cutCounts(tx, c)))
          throw refuse("lines of this cut are missing that nobody wrote down", "chain_broken");
        await this.chainStands(tx, c.lanes, c.anchor_seq, c.entries - c.gone);
        return true;
      },
      { snapshot: true },
    );
  }

  /** The lines that go are whole and end at the anchor. A break is evidence, and evidence stays. */
  private async proveChain(
    ctx: KernelContext,
    heads: readonly LaneHead[],
    seq: number,
    entries: number,
  ): Promise<void> {
    await this.kernel.read(ctx, (tx) => this.chainStands(tx, heads, seq, entries), {
      snapshot: true,
    });
  }
  private async chainStands(
    tx: Tx,
    heads: readonly LaneHead[],
    seq: number,
    entries: number,
  ): Promise<void> {
    const upTo = new Map(heads.map((l) => [l.lane, l.seq]));
    const whole = async (): Promise<boolean> => {
      // A cut that somebody made up is no beginning: a new one on top of it would hide it.
      const before = await lastCut(tx);
      if (before && !(await cutHolds(this.keys, before))) return false;
      const start = await chainStart(tx, before);
      let lanes = start.lanes;
      let after = 0;
      let checked = 0;
      for (;;) {
        const page = await tx.query<LedgerRow>(
          "select * from audit.ledger where seq > $1 and seq <= $2 order by seq limit $3",
          [after, seq, PAGE],
        );
        if (!page.rows.length) break;
        const rows = page.rows.map(toEntry);
        after = rows.at(-1)!.seq;
        const v = verifyChain(
          rows.filter((e) => {
            const { lane, pos } = lanePosition(e);
            return pos <= (upTo.get(lane) ?? 0);
          }),
          { lanes, through: start.through },
        );
        if (!v.ok) return false;
        lanes = v.lanes;
        checked += v.checked;
      }
      return checked === entries && !laneHeadMismatch(lanes, heads);
    };
    if (!(await whole()))
      throw refuse("the lines that would go do not verify against the anchor", "chain_broken");
  }

  // ---- rows

  private async find(tx: Tx, id: string, lock = false) {
    const r = await tx.query<Record<string, unknown>>(
      `select ${CUT_COLUMNS}, c.requested_subject from audit.ledger_cut c where c.id = $1${lock ? " for update" : ""}`,
      [id],
    );
    if (!r.rows[0]) throw new NotFoundError("the cut of the ledger");
    return toCut(r.rows[0]) as unknown as CutRow & { requested_subject: string | null };
  }
  private async open(tx: Tx): Promise<CutRow | null> {
    const r = await tx.query<Record<string, unknown>>(
      `select ${CUT_COLUMNS} from audit.ledger_cut c where c.done_at is null and c.cancelled_at is null`,
    );
    return r.rows[0] ? (toCut(r.rows[0]) as unknown as CutRow) : null;
  }

  private note(tx: Tx, step: string, id: string, after: Record<string, unknown>) {
    return this.o.audit.record(tx, {
      action: `audit.ledger_cut.${step}`,
      resourceType: "ledger_cut",
      resourceId: id,
      after,
    });
  }
}

/** What the line of a person's step says; its hash is compared before a cut begins. */
const said = (c: CutRow, step: "request" | "approve") => ({
  step,
  through_day: c.through_day,
  anchor_hash: c.anchor_hash,
  entries: c.entries,
  keep_years: c.keep_years,
  decision: c.decision,
});

const view = (c: CutRow): LedgerCut => ({
  id: c.id,
  throughDay: c.through_day,
  entries: c.entries,
  gone: c.gone,
  lastAt: c.last_at,
  keepYears: c.keep_years,
  decision: c.decision,
  requestedBy: c.requested_by,
  requestedAt: c.requested_at,
  approvedBy: c.approved_by,
  approvedAt: c.approved_at,
  cancelledBy: c.cancelled_by,
  cancelledAt: c.cancelled_at,
  begunAt: c.begun_at,
  doneAt: c.done_at,
  stoppedBy: c.stopped_by,
});
