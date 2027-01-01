// Erasing accounts, stored files and workspaces (docs/phases/R1-deletion-plan.md, approved
// 24 Dec 2026; R1-D-667; IPB-02-24, -80, -81). This is what all kinds share; what one kind erases is
// its `ErasureHandler`. The way of an erasure, each step checked again by PostgreSQL (tenancy/0052):
//   request   one person asks, with a fresh proof; every owner is told.
//   approve   others approve, each with a fresh proof; the wait begins with the last one: 72 hours,
//             seven days for a workspace.
//   close     after the wait one of them closes the data. Nobody signs in and nothing is processed.
//   start     30 days later one of them starts the purge. From here on it cannot be cancelled.
//   run       first the entry in the register outside the database; without it nothing is erased.
//             Then batches, each with the checks again and under the lock that placing a hold takes
//             too. It ends with a signed report, as done or as incomplete.
//   cancel    until the start, by who asked, any owner or a security officer, alone.
// With the option `staysClosed` (PR-UDF-172) a closed account never opens again by the passing of time:
// the product gives the first day of the purge, an open check moves it to a later one, an approval that
// has grown old is asked for again, and two people cancel. The rules are in tenancy/0063 too.
// With the option `periodOver` (PR-LD-75) two people of the platform's staff ask and approve for files that
// were deleted already and whose period is over. All else is as above, and any owner still cancels.
// With the option `leftWorkspace` (PR-UDF-180) three people of the product's staff ask and approve for a
// workspace that has left: only with the client's written yes, and only after the exit is complete.
// What is refused is in the ledger too. Off unless the platform setting and the product's own option both name the same decision.
import {
  ERASURE_CLOSED_DAYS,
  ERASURE_CLOSED_MAX_DAYS,
  ERASURE_KINDS,
  ERASURE_LAPSE_DAYS,
  ERASURE_MOVE_DAYS,
  ERASURE_NOTICE_HOURS,
  ERASURE_RULES,
  ERASURE_VISIT_MINUTES,
  ErasureRequestInput,
  type Erasure,
  type ErasureAgreement,
  type ErasureCheck,
  type ErasureChecks,
  type ErasureEndState,
  type ErasureHandler,
  type ErasureKind,
  type ErasureNoticeKind,
  type ErasureNotice,
  type ErasurePlace,
  type ErasureRegisterEntry,
  type ErasureReport,
  type ErasureStop,
  type ErasureVisit,
  type ErasureWork,
  type SignedErasureReport,
} from "@infrabyx/contracts";
import { IpbError } from "@infrabyx/contracts/errors";
import {
  BUSINESS_ID_PATTERN,
  inClosedWorkspaces,
  type AuditSink,
  type KernelContext,
  type MutationKernel,
  type Tx,
} from "@infrabyx/contracts/kernel";
import type { KmsPort, VerifiedClaims } from "@infrabyx/contracts/ports";
import { canonicalize, newId, signRecord } from "@infrabyx/crypto";
import { joinsAmbient } from "../ambient.js";
import { PLATFORM_TENANT_ID, contextFromClaims } from "../context.js";
import { ConflictError, NotFoundError } from "../errors.js";
import { assertFreshSignIn } from "../fresh-proof.js";
import { assertHardwarePasskey } from "../hardware-passkey.js";
import { platformPersonIn } from "../platform-people.js";
import {
  ERASURE_CHECKER_ROLES,
  callerListed,
  erasureRoles,
  listedPeople,
  roleHeldBefore,
  samePersonRef,
  viaOf,
  type ErasurePerson,
  type ErasureVia,
  type PersonRef,
} from "./people.js";
import { erasureRegisterContext, type ErasureRegister } from "./register.js";
import { erasureDecision, type ErasureSwitch } from "./switch.js";

export interface ErasureOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  product: string;
  /** The product's own switch: for each kind, the owner's recorded decision. Empty: all off. */
  enabled: Readonly<Partial<Record<ErasureKind, string>>>;
  /** The platform's switch (`erasureSwitch`). */
  switch: ErasureSwitch;
  handlers: Readonly<Partial<Record<ErasureKind, ErasureHandler>>>;
  /** All three, or nothing can be asked for. */
  checks: ErasureChecks;
  register: ErasureRegister;
  /** Signs the report. */
  kms: KmsPort;
  signingKeyId: string;
  /** How long backups are kept, with the write-ahead log and every copy at a second provider. */
  backupDays: number;
  /** Longer than the 72 hours, for the kinds that allow it. */
  waitHours?: number;
  /**
   * Tells every owner of the tenant and the people concerned. True only when each of them was reached;
   * otherwise the job asks again. Without the message neither the closing nor the purge goes on.
   */
  notify(n: ErasureNotice): Promise<boolean>;
  /** The active people of a tenant, for a product that keeps them outside `tenancy.membership`. */
  people?(tenantId: string): Promise<ErasurePerson[]>;
  /** Whether two accounts belong to one human being, as far as the product knows. */
  samePerson?(a: PersonRef, b: PersonRef): Promise<boolean>;
  /**
   * For one account that stays closed for a long time (PR-UDF-172). Left out: the purge can start 30
   * days after the closing, and an approval that lapses opens the account again.
   */
  staysClosed?: {
    /**
     * The first day on which this account may be erased, up to eight years after its closing. Null:
     * 30 days after it. Asked at the closing, again as the day comes near, and at the start: a later
     * day counts, an earlier one does not.
     */
    firstDay(tx: Tx, w: ErasureWork): Promise<Date | null>;
  };
  /**
   * For files whose period is over (PR-LD-75). Left out: nobody can ask in this way.
   */
  periodOver?: {
    /** The owner's decision for this way alone; the platform setting names it too, for `objects`. */
    decision: string;
    /**
     * `clear` only when a person of the workspace deleted every target already and the period of each is
     * over. What is gone already counts as over. Asked at every step and before every batch, also when
     * an erasure is repeated after a restore: a backup can be older than the deletion, so the `close` of
     * a repetition puts the product's mark of the deletion back. Whatever takes a deletion back or makes
     * a period longer takes `lockErasures(tx)` first, or a batch can pass it.
     */
    over: ErasureCheck;
  };
  /**
   * For a workspace that has left, whose people no longer sign in (PR-UDF-180). Left out: nobody can ask
   * in this way. The roles that may ask or approve are named in a migration (`tenancy.erasure_names_left_role`).
   * Both checks are asked at every step and before every batch, also after a restore. So keep what they
   * read outside the workspace, or name it to stay: a batch erases the rest. `tx` is in the client's
   * workspace, so what the platform's own workspace keeps is read in a transaction of its own. Whatever
   * opens an exit again or takes a yes back calls `lockErasures(tx, tenantId)` first, with the client's
   * id, or a batch can pass it. An open hold of `LegalHolds` stops this way in any case.
   */
  leftWorkspace?: {
    /** The owner's decision for this way alone; the platform setting names it too, for `workspace`. */
    decision: string;
    /**
     * `clear` only when the file `w.left.key` is stored in the class `REGULATED`, has the hash
     * `w.left.sha256`, and is this client's written yes to the erasure.
     */
    agreed: ErasureCheck;
    /** `clear` only when the client has its export and nothing of the exit is open. */
    exitComplete: ErasureCheck;
  };
  now?: () => number;
}

interface Row {
  id: string;
  tenant_id: string;
  kind: ErasureKind;
  product: string;
  decision: string;
  targets: string[];
  requested_by: string;
  requested_subject: string | null;
  requested_via: ErasureVia;
  requested_at: Date;
  checkers: number;
  wait_hours: number;
  backup_days: number;
  plan: ErasurePlace[];
  opens_at: Date | null;
  told_request_at: Date | null;
  told_close_at: Date | null;
  told_purge_at: Date | null;
  closed_at: Date | null;
  closed_by: string | null;
  purge_at: Date | null;
  started_at: Date | null;
  started_by: string | null;
  register_no: string | null;
  cutoff: Date | null;
  held_at: Date | null;
  held_why: ErasureStop | null;
  ended_at: Date | null;
  end_state: ErasureEndState | null;
  report: SignedErasureReport | null;
  repeated: boolean;
  stays_closed: boolean;
  period_over: boolean;
  left_key: string | null;
  left_sha256: string | null;
  /** As text: a day has no time zone. */
  left_on: string | Date | null;
  round: number;
  round_at: Date | null;
  renewed_at: Date | null;
  cancel_at: Date | null;
  cancel_by: string | null;
  cancel_subject: string | null;
}
interface Approval {
  erasure_id: string;
  tenant_id: string;
  person_id: string;
  subject: string | null;
  via: ErasureVia;
  role: string;
  role_since: Date | string | null;
  proof_at: Date | string;
  approved_at: Date;
  round: number;
}

const APPROVAL =
  "erasure_id, tenant_id, person_id, subject, via, role, role_since, proof_at, approved_at";
/** Of every round; the later ones have a table of their own. */
const APPROVALS = `(select ${APPROVAL}, 1 as round from tenancy.erasure_approval
  union all select ${APPROVAL}, round from tenancy.erasure_round_approval) a`;
/** Writes an approval of this round. PostgreSQL's own rules set the time, except in a repetition. */
const addApproval = (
  tx: Tx,
  a: Omit<Approval, "approved_at"> & { approved_at?: Date | string },
) => {
  const values = [
    a.erasure_id,
    a.tenant_id,
    a.person_id,
    a.subject,
    a.via,
    a.role,
    a.role_since,
    a.proof_at,
    a.approved_at ?? new Date(),
  ];
  const again = a.approved_at ? " on conflict do nothing" : "";
  return a.round === 1
    ? tx.query(
        `insert into tenancy.erasure_approval (${APPROVAL})
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9)${again}`,
        values,
      )
    : tx.query(
        `insert into tenancy.erasure_round_approval (${APPROVAL}, round)
           values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)${again}`,
        [...values, a.round],
      );
};

const HOUR = 3_600_000;
const DAY = 24 * HOUR;
/** The files of the register outlive every backup by at least this long. */
const REGISTER_MARGIN_DAYS = 90;
const PLACE = /^[a-z][a-z0-9_.:-]{0,127}$/;
const date = (d: Date | null) => (d === null ? null : new Date(d));
const refuse = (
  code: "IPB-SEC-005" | "IPB-SEC-007" | "IPB-SEC-008" | "IPB-SEC-022",
  detail: string,
  refusal: string,
) => new IpbError(code, { detail, meta: { refusal } });

const switchedOff = () => refuse("IPB-SEC-005", "this erasure is switched off", "switched_off");
const staffOnly = () =>
  refuse(
    "IPB-SEC-005",
    "two people of the platform's staff ask and approve because a period is over",
    "staff_only",
  );
const leftOnly = () =>
  refuse(
    "IPB-SEC-005",
    "people of the product's staff ask and approve because the workspace has left",
    "staff_only",
  );
const INDIA = 5.5 * 3_600_000;
/** The driver gives a day as the first moment of it in this process's own time zone. */
const dayOf = (d: string | Date) =>
  typeof d === "string"
    ? d
    : [d.getFullYear(), d.getMonth() + 1, d.getDate()]
        .map((x) => String(x).padStart(2, "0"))
        .join("-");
const leftOf = (r: Row): ErasureAgreement | null =>
  r.left_key === null ? null : { key: r.left_key, sha256: r.left_sha256!, on: dayOf(r.left_on!) };
/** Which of the three ways: each has a decision of its own. */
type Way = "ordinary" | "period_over" | "left";
const wayOf = (r: Row): Way => (r.period_over ? "period_over" : r.left_key ? "left" : "ordinary");

/**
 * The lock that placing a legal hold and erasing a batch share: take it in the transaction that places
 * the hold, before the hold is written. It ends with the transaction. `tenantId` is for the platform's
 * own workspace, where the lock of another workspace is meant (PR-UDF-180).
 */
export async function lockErasures(tx: Tx, tenantId?: string): Promise<void> {
  if (tenantId === undefined) await tx.query("select tenancy.erasure_lock()");
  else await tx.query("select tenancy.erasure_lock_of($1)", [tenantId]);
}

/** Closed, and its approval has grown old. */
const waitsAgain = (r: Row) => r.round > 1 && r.renewed_at === null;
/** One person more in a later round: nobody asks for it again, and who asked may have left. */
const needed = (r: Row) => r.checkers + (r.round > 1 ? 1 : 0);
/** Since before this moment a checker holds the role. */
const roundAt = (r: Row) => new Date(r.round_at ?? r.requested_at);
/** Until when a closed erasure may start by what was approved. */
const goodUntil = (r: Row) =>
  !r.stays_closed
    ? +r.purge_at! + ERASURE_LAPSE_DAYS * DAY
    : r.round === 1
      ? +r.closed_at! + (ERASURE_CLOSED_DAYS + ERASURE_LAPSE_DAYS) * DAY
      : +(r.renewed_at ?? r.round_at!) + ERASURE_LAPSE_DAYS * DAY;
/** The first moment of the purge: its day, and the end of the wait of a later round. */
const purgeFrom = (r: Row) => new Date(Math.max(+r.purge_at!, +(r.renewed_at ?? 0)));

const view = (r: Row, approvals: readonly Approval[]): Erasure => ({
  id: r.id,
  tenantId: r.tenant_id,
  kind: r.kind,
  product: r.product,
  decision: r.decision,
  targets: r.targets,
  state:
    r.end_state ??
    (r.started_at
      ? r.held_at
        ? "held"
        : "running"
      : r.closed_at
        ? waitsAgain(r)
          ? "requested"
          : "closed"
        : r.opens_at
          ? "approved"
          : "requested"),
  requestedBy: r.requested_by,
  requestedAt: new Date(r.requested_at),
  checkers: needed(r),
  approvals: approvals
    .filter((a) => a.erasure_id === r.id && a.round === r.round)
    .map((a) => ({ by: a.person_id, via: a.via, role: a.role, at: new Date(a.approved_at) })),
  opensAt: date(r.opens_at),
  closedAt: date(r.closed_at),
  purgeAt: date(r.purge_at),
  startedAt: date(r.started_at),
  heldWhy: r.held_why,
  endedAt: date(r.ended_at),
  plan: r.plan,
  report: r.report,
  repeated: r.repeated,
  staysClosed: r.stays_closed,
  periodOver: r.period_over,
  left: leftOf(r),
  round: r.round,
  cancelAsked: r.cancel_at ? { by: r.cancel_by!, at: new Date(r.cancel_at) } : null,
});

export class Erasures {
  /** An erasure goes on in the workspace that it closed (PR-LD-20). */
  private readonly kernel: MutationKernel;
  constructor(private readonly o: ErasureOptions) {
    this.kernel = inClosedWorkspaces(o.kernel);
    if (!/^[a-z][a-z0-9_-]{0,62}$/.test(o.product))
      throw new RangeError("the product's id is needed");
    if (!(Number.isInteger(o.backupDays) && o.backupDays >= 0 && o.backupDays <= 3650))
      throw new RangeError("backupDays: how many days backups are kept, 0 to 3,650");
    if (!(o.register.retainDays >= o.backupDays + REGISTER_MARGIN_DAYS))
      throw new RangeError(
        `the register is kept ${REGISTER_MARGIN_DAYS} days longer than any backup`,
      );
    if (
      o.waitHours !== undefined &&
      !(Number.isInteger(o.waitHours) && o.waitHours >= 72 && o.waitHours <= 8760)
    )
      throw new RangeError("the wait is 72 to 8,760 hours");
    for (const k of ["hold", "openRequest", "retention"] as const)
      if (typeof o.checks?.[k] !== "function") throw new TypeError(`the check ${k} is missing`);
    if (o.staysClosed && typeof o.staysClosed.firstDay !== "function")
      throw new TypeError("staysClosed: the product gives the first day");
    if (o.periodOver) {
      const { decision, over } = o.periodOver;
      if (typeof over !== "function")
        throw new TypeError("periodOver: the product says whose period is over");
      if (typeof decision !== "string" || !decision.trim() || decision === o.enabled.objects)
        throw new TypeError("periodOver: it needs a decision of its own");
    }
    if (o.leftWorkspace) {
      const { decision, agreed, exitComplete } = o.leftWorkspace;
      if (typeof agreed !== "function" || typeof exitComplete !== "function")
        throw new TypeError("leftWorkspace: the product checks the written yes and the exit");
      if (typeof decision !== "string" || !decision.trim() || decision === o.enabled.workspace)
        throw new TypeError("leftWorkspace: it needs a decision of its own");
    }
    if (typeof o.notify !== "function") throw new TypeError("the people concerned have to be told");
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  // ---- reading

  async get(caller: KernelContext, tenantId: string, id: string): Promise<Erasure> {
    const ctx = this.inTenant(caller, tenantId);
    return this.kernel.read(ctx, async (tx) => {
      const sees = await this.sees(tx);
      const { row, approvals } = await this.load(tx, id);
      if (!(sees.all || (sees.accounts && row.kind === "account") || (sees.left && row.left_key)))
        throw new NotFoundError("the erasure");
      return view(row, approvals);
    });
  }

  /** The newest first; at most 200. */
  async list(caller: KernelContext, tenantId: string): Promise<Erasure[]> {
    const ctx = this.inTenant(caller, tenantId);
    return this.kernel.read(ctx, async (tx) => {
      const sees = await this.sees(tx);
      const rows = (
        await tx.query<Row>(
          `select * from tenancy.erasure where $1 or (kind = 'account' and $2) or (left_key is not null and $3)
            order by requested_at desc, id desc limit 200`,
          [sees.all, sees.accounts, sees.left],
        )
      ).rows;
      const approvals = (
        await tx.query<Approval>(
          `select * from ${APPROVALS} where erasure_id = any($1::text[]) order by approved_at`,
          [rows.map((r) => r.id)],
        )
      ).rows;
      return rows.map((r) => view(r, approvals));
    });
  }

  /**
   * Refuses who may see none. A role that the product named sees the erasures of one account alone, or
   * those of workspaces that have left alone.
   */
  private async sees(tx: Tx): Promise<{ all: boolean; accounts: boolean; left: boolean }> {
    const { ctx } = tx;
    const via = viaOf(ctx);
    if (
      this.held(ctx, [...ERASURE_CHECKER_ROLES[via], ...(via === "platform" ? ["PLT_DPO"] : [])])
        .length
    )
      return { all: true, accounts: true, left: true };
    const named = async (kind: ErasureKind, left = false) => {
      const { askers, approvers } = await erasureRoles(tx, kind, via, left);
      return this.held(ctx, [...askers, ...approvers]).length > 0;
    };
    const accounts = await named("account");
    const left = via === "platform" && (await named("workspace", true));
    if (accounts || left) return { all: false, accounts, left };
    throw refuse(
      "IPB-SEC-005",
      "erasures are shown to those who may ask for or approve them",
      "role",
    );
  }

  private roles(ctx: KernelContext, kind: ErasureKind, via: ErasureVia, left: boolean) {
    return this.kernel.read(ctx, (tx) => erasureRoles(tx, kind, via, left));
  }

  // ---- the steps of people

  request(
    caller: KernelContext,
    claims: VerifiedClaims,
    input: ErasureRequestInput,
  ): Promise<Erasure> {
    const i = ErasureRequestInput.parse(input);
    return this.person("request", caller, { tenantId: i.tenantId }, (ctx) =>
      this.doRequest(caller, ctx, claims, i),
    );
  }
  private async doRequest(
    caller: KernelContext,
    ctx: KernelContext,
    claims: VerifiedClaims,
    i: ErasureRequestInput,
  ): Promise<Erasure> {
    this.proof(caller, claims);
    const via = viaOf(ctx);
    if (i.kind === "workspace" && (i.targets.length !== 1 || i.targets[0] !== i.tenantId))
      throw new RangeError("a workspace is asked for by its own id alone");
    if (i.kind === "account" && i.targets.length !== 1)
      throw new RangeError("one account is asked for at a time");
    const periodOver = i.periodOver === true;
    if (periodOver && i.kind !== "objects")
      throw new RangeError("only stored files are asked for because their period is over");
    if (i.left && i.kind !== "workspace")
      throw new RangeError("only a workspace is asked for because it has left");
    if (i.left && i.left.on > new Date(this.now() + INDIA).toISOString().slice(0, 10))
      throw new RangeError("the client's written yes is of a day that has come");
    const decision = await this.on(
      i.kind,
      i.left ? "left" : periodOver ? "period_over" : "ordinary",
    );
    const handler = this.handler(i.kind);
    await this.o.register.assertQuiet();
    const me = await this.listed(ctx);
    await this.notAuthor(me);
    const role = roleHeldBefore(
      me,
      this.held(ctx, (await this.roles(ctx, i.kind, via, !!i.left)).askers),
      new Date(this.now()),
    );
    if (!role) throw refuse("IPB-SEC-005", "you may not ask for this erasure", "role");
    if (periodOver && via !== "platform") throw staffOnly();
    if (i.left && via !== "platform") throw leftOnly();
    const id = newId("ers");
    const rule = ERASURE_RULES[i.kind];
    const wait = rule.waitFixed ? rule.waitHours : Math.max(rule.waitHours, this.o.waitHours ?? 0);
    const work: ErasureWork = {
      id,
      tenantId: i.tenantId,
      targets: i.targets,
      cutoff: null,
      ...(periodOver ? { periodOver } : {}),
      ...(i.left ? { left: i.left } : {}),
    };
    const made = await this.kernel.mutate(
      ctx,
      async (tx) => {
        await lockErasures(tx);
        await this.clear(tx, i.kind, work);
        const twice = await tx.query(
          "select 1 from tenancy.erasure where ended_at is null and (kind = 'workspace' or targets && $1::text[]) limit 1",
          [i.targets],
        );
        if (twice.rows.length) throw new ConflictError("an erasure of this is open already");
        if (i.left) await this.freshYes(tx, i.left);
        const plan = checkPlaces(await handler.plan(tx, work));
        const row = (
          await tx.query<Row>(
            `insert into tenancy.erasure
               (id, tenant_id, kind, product, decision, targets, requested_by, requested_subject,
                requested_via, checkers, wait_hours, backup_days, plan, stays_closed, period_over,
                left_key, left_sha256, left_on)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13::jsonb, $14, $15, $16, $17, $18)
             returning *`,
            [
              id,
              i.tenantId,
              i.kind,
              this.o.product,
              decision,
              i.targets,
              ctx.principal.id,
              ctx.principal.subject ?? me.subject,
              via,
              rule.checkers,
              wait,
              this.o.backupDays,
              JSON.stringify(plan),
              i.kind === "account" && !!this.o.staysClosed,
              periodOver,
              i.left?.key ?? null,
              i.left?.sha256 ?? null,
              i.left?.on ?? null,
            ],
          )
        ).rows[0]!;
        await this.ledger(tx, "request", row, {
          kind: i.kind,
          decision,
          targets: i.targets.length,
          role: role.role,
          places: plan.map(({ place, does, count }) => ({ place, does, count })),
          ...(periodOver ? { period_over: true } : {}),
          ...(i.left ? { left: i.left } : {}),
        });
        return row;
      },
      { action: "tenancy.erasure.request" },
    );
    await this.tell(ctx, made, "requested");
    return this.get(caller, i.tenantId, id);
  }

  /** Somebody else cancelled an erasure with this yes, or the yes is older than the workspace. */
  private async freshYes(tx: Tx, left: ErasureAgreement): Promise<void> {
    const r = await tx.query<{ used: boolean; old: boolean }>(
      `select exists (select 1 from tenancy.erasure e where e.tenant_id = t.id and e.left_sha256 = $2
                         and e.end_state = 'cancelled'
                         and e.ended_by not in (e.requested_by, coalesce(e.requested_subject, e.requested_by))) as used,
              $3::date < (t.created_at at time zone 'Asia/Kolkata')::date as old
         from tenancy.tenant t where t.id = $1`,
      [tx.ctx.tenantId, left.sha256, left.on],
    );
    if (r.rows[0]?.used)
      throw refuse(
        "IPB-SEC-022",
        "an erasure with this written yes was cancelled; the client gives a new one",
        "yes_used",
      );
    if (r.rows[0]?.old)
      throw refuse("IPB-SEC-022", "the written yes is older than the workspace", "yes_old");
  }

  approve(
    caller: KernelContext,
    claims: VerifiedClaims,
    at: { tenantId: string; id: string },
  ): Promise<Erasure> {
    return this.person("approve", caller, at, (ctx) => this.doApprove(caller, ctx, claims, at));
  }
  private async doApprove(
    caller: KernelContext,
    ctx: KernelContext,
    claims: VerifiedClaims,
    at: { tenantId: string; id: string },
  ): Promise<Erasure> {
    const proofAt = this.proof(caller, claims);
    const before = await this.peek(ctx, at.id);
    await this.still(before);
    const via = viaOf(ctx);
    if (before.row.period_over && via !== "platform") throw staffOnly();
    if (before.row.left_key && via !== "platform") throw leftOnly();
    const me = await this.listed(ctx);
    const authors = await this.notAuthor(me);
    const asker: PersonRef = { id: before.row.requested_by, subject: before.row.requested_subject };
    // In a later round who asked may be one of those who approve, of whom there is one more.
    const others = before.approvals.map(approver);
    for (const other of before.row.round > 1 ? others : [asker, ...others])
      if (await this.same(me, other))
        throw refuse("IPB-SEC-007", "each person of an erasure is another one", "same_person");
    const role = roleHeldBefore(
      me,
      this.held(
        ctx,
        (await this.roles(ctx, before.row.kind, via, !!before.row.left_key)).approvers,
      ),
      roundAt(before.row),
    );
    if (!role)
      throw refuse(
        "IPB-SEC-005",
        "a checker held the role before the request was made",
        "role_since",
      );
    await this.kernel.mutate(
      ctx,
      async (tx) => {
        await lockErasures(tx);
        const { row, approvals } = await this.load(tx, at.id, true);
        if (row.ended_at || row.started_at || (row.round > 1 ? row.renewed_at : row.opens_at))
          throw new ConflictError("it no longer waits for an approval");
        if (+roundAt(row) + ERASURE_LAPSE_DAYS * DAY <= this.now())
          throw new ConflictError("the request has lapsed");
        await this.clear(tx, row.kind, this.work(row));
        if (via === "platform" && wayOf(row) === "ordinary") {
          const free = await this.platformPlaces(ctx, tx, row, asker, authors);
          if (approvals.filter((a) => a.via === "platform").length >= free)
            throw refuse(
              "IPB-SEC-005",
              "the workspace has checkers of its own; the platform fills only the missing places",
              "own_checkers_first",
            );
        }
        await addApproval(tx, {
          erasure_id: row.id,
          tenant_id: row.tenant_id,
          person_id: ctx.principal.id,
          subject: ctx.principal.subject ?? me.subject,
          via,
          role: role.role,
          role_since: role.since,
          proof_at: proofAt,
          round: row.round,
        });
        const full = approvals.length + 1 >= needed(row);
        if (full)
          await tx.query(
            `update tenancy.erasure e set ${row.round > 1 ? "renewed_at" : "opens_at"} =
                 (select max(a.approved_at) from ${APPROVALS}
                   where a.erasure_id = e.id and a.round = e.round) + make_interval(hours => e.wait_hours)
               where e.id = $1`,
            [row.id],
          );
        await this.ledger(tx, "approve", row, { via, role: role.role, complete: full });
      },
      { action: "tenancy.erasure.approve" },
    );
    return this.get(caller, at.tenantId, at.id);
  }

  /** After the wait: nobody signs in, and nothing is shown, sent or processed from here on. */
  close(
    caller: KernelContext,
    claims: VerifiedClaims,
    at: { tenantId: string; id: string },
  ): Promise<Erasure> {
    return this.person("close", caller, at, (ctx) => this.doClose(caller, ctx, claims, at));
  }
  private async doClose(
    caller: KernelContext,
    ctx: KernelContext,
    claims: VerifiedClaims,
    at: { tenantId: string; id: string },
  ): Promise<Erasure> {
    this.proof(caller, claims);
    const before = await this.peek(ctx, at.id);
    await this.still(before);
    await this.everybody(ctx, before);
    this.mine(ctx, before);
    const r = before.row;
    if (!r.opens_at || r.closed_at) throw new ConflictError("the data cannot be closed now");
    this.open(r.opens_at);
    this.told(r.told_request_at && r.told_close_at);
    const row = await this.kernel.mutate(
      ctx,
      async (tx) => {
        await lockErasures(tx);
        const now = await this.load(tx, at.id, true);
        await this.clear(tx, now.row.kind, this.work(now.row));
        const day = now.row.stays_closed
          ? await this.firstDay(tx, now.row, new Date(this.now()))
          : null;
        const done = await this.step(
          tx,
          `update tenancy.erasure set closed_at = clock_timestamp(), closed_by = $2,
                  purge_at = greatest(clock_timestamp() + make_interval(days => $3), $4::timestamptz)
            where id = $1 and closed_at is null and ended_at is null returning *`,
          [at.id, ctx.principal.id, ERASURE_CLOSED_DAYS, day],
        );
        await this.handler(done.kind).close(tx, this.work(done));
        await this.ledger(tx, "close", done, { purge_at: new Date(done.purge_at!).toISOString() });
        return done;
      },
      { action: "tenancy.erasure.close" },
    );
    await this.say(row, "closed");
    return this.get(caller, at.tenantId, at.id);
  }

  /** 30 days after the closing: the purge begins, and from here on nothing brings it back. */
  start(
    caller: KernelContext,
    claims: VerifiedClaims,
    at: { tenantId: string; id: string },
  ): Promise<Erasure> {
    return this.person("start", caller, at, (ctx) => this.doStart(caller, ctx, claims, at));
  }
  private async doStart(
    caller: KernelContext,
    ctx: KernelContext,
    claims: VerifiedClaims,
    at: { tenantId: string; id: string },
  ): Promise<Erasure> {
    const proofAt = this.proof(caller, claims);
    const before = await this.peek(ctx, at.id);
    await this.still(before);
    await this.everybody(ctx, before);
    this.mine(ctx, before);
    const r = before.row;
    if (!r.closed_at || !r.purge_at || r.started_at)
      throw new ConflictError("the purge cannot be started now");
    this.open(purgeFrom(r), goodUntil(r));
    if (this.cancelAsked(r))
      throw new ConflictError("somebody asked for the account to be opened again");
    this.told(r.told_purge_at);
    await this.kernel.mutate(
      ctx,
      async (tx) => {
        await lockErasures(tx);
        const now = await this.load(tx, at.id, true);
        await this.clear(tx, now.row.kind, this.work(now.row));
        if (now.row.stays_closed) {
          const day = await this.firstDay(tx, now.row, new Date(now.row.closed_at!));
          if (day && +day > this.now())
            throw refuse(
              "IPB-SEC-022",
              `this account may be erased from ${day.toISOString()} on`,
              "retention",
            );
        }
        await this.handler(now.row.kind).ready?.(tx, this.work(now.row));
        const row = await this.step(
          tx,
          `update tenancy.erasure set started_at = clock_timestamp(), started_by = $2, cutoff = clock_timestamp()
            where id = $1 and started_at is null and ended_at is null returning *`,
          [at.id, ctx.principal.id],
        );
        await this.ledger(tx, "start", row, {
          cutoff: new Date(row.cutoff!).toISOString(),
          proof_at: proofAt.toISOString(),
        });
      },
      { action: "tenancy.erasure.start" },
    );
    // The job tries again when this fails. Until then nothing is erased.
    await this.enter(ctx, at.id).catch(() => undefined);
    return this.get(caller, at.tenantId, at.id);
  }

  /**
   * The entry in the register, before the first deletion. It is written after the start, so that an
   * entry always means a purge: one that a person started and nobody can cancel any more.
   */
  private async enter(ctx: KernelContext, id: string): Promise<void> {
    const { row: r, approvals } = await this.peek(ctx, id);
    if (r.register_no !== null) return;
    const extra = await this.kernel.read(
      ctx,
      async (tx) => (await this.handler(r.kind).registerExtra?.(tx, this.work(r))) ?? {},
    );
    const { no } = await this.o.register.append({
      phase: "open",
      erasure_id: r.id,
      tenant_id: r.tenant_id,
      kind: r.kind,
      product: r.product,
      decision: r.decision,
      targets: r.targets,
      cutoff: new Date(r.cutoff!).toISOString(),
      evidence: this.evidence(r, approvals),
      extra,
    });
    await this.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          "update tenancy.erasure set register_no = $2 where id = $1 and register_no is null",
          [id, no],
        );
        await this.ledger(tx, "register", r, { register_no: no });
      },
      { action: "tenancy.erasure.register" },
    );
  }

  /**
   * Until the start: who asked, any owner or a security officer, alone, also when it is switched off.
   * An account that stays closed is opened again by two people: one of these asks, and within 14 days
   * another one, or somebody who may approve, does the same. The first call changes `cancelAsked` alone.
   */
  cancel(
    caller: KernelContext,
    at: { tenantId: string; id: string },
    claims?: VerifiedClaims,
  ): Promise<Erasure> {
    return this.person("cancel", caller, at, (ctx) => this.doCancel(caller, ctx, at, claims));
  }
  private async doCancel(
    caller: KernelContext,
    ctx: KernelContext,
    at: { tenantId: string; id: string },
    claims?: VerifiedClaims,
  ): Promise<Erasure> {
    const p = ctx.principal;
    if (p.type !== "user" || ctx.act || ctx.breakGlassGrantId || ctx.elevationGrantId)
      throw refuse("IPB-SEC-005", "a person cancels in their own name", "not_a_person");
    const before = await this.peek(ctx, at.id);
    if (before.row.product !== this.o.product) throw new NotFoundError("the erasure");
    // A restored database does not know what was purged since: the register says it first. A register
    // that does not answer stops no cancellation, and what was purged is repeated all the same.
    if ((await this.o.register.restoring()) || (await this.o.register.state()) === "ahead")
      throw refuse("IPB-SEC-005", "the database was restored; the erasures go first", "restored");
    const asker: PersonRef = { id: before.row.requested_by, subject: before.row.requested_subject };
    const via = viaOf(ctx);
    const alone =
      samePersonRef(p, asker) ||
      p.roles.includes(via === "platform" ? "PLT_SECURITY_OFFICER" : "ORG_OWNER");
    const two = before.row.stays_closed && before.row.closed_at !== null;
    const first = two ? this.cancelAsked(before.row) : null;
    if (
      !alone &&
      !(
        first &&
        this.held(ctx, (await this.roles(ctx, before.row.kind, via, false)).approvers).length
      )
    )
      throw refuse("IPB-SEC-005", "who asked, an owner or a security officer cancels", "role");
    // Opening closed data again asks for a fresh proof.
    if (before.row.closed_at) {
      if (!claims) throw refuse("IPB-SEC-005", "sign in again to open the data", "fresh_sign_in");
      this.proof(caller, claims);
    }
    if (two && !first) return view(await this.askCancel(ctx, at.id), before.approvals);
    if (first && (await this.same({ id: p.id, subject: p.subject ?? null }, first)))
      throw refuse("IPB-SEC-007", "another person opens the account again", "same_person");
    const row = await this.finish(ctx, "cancel", at.id, "cancelled");
    if (!row) throw new ConflictError("the purge has started, or it has ended already");
    // Not `get`: who asked may have lost the role since, and has cancelled all the same.
    return view(row, before.approvals);
  }

  // ---- the way into a closed workspace, for the start alone (PR-UDF-180)

  /**
   * For the page after a sign-in to a workspace that this erasure closed: whether this person may come
   * in to start it. Only somebody of the workspace who approved it and still holds the role, only from
   * the first day of the purge on, and with a sign-in of the last five minutes. Everybody else stays
   * out. The owners are told first, and it is in the ledger. Then `visit` does the one step.
   */
  async letIn(
    claims: VerifiedClaims,
    at: { tenantId: string; id: string },
  ): Promise<{ visit: ErasureVisit; erasure: Erasure }> {
    const caller = contextFromClaims(claims);
    return this.person("let_in", caller, at, async (ctx) => {
      this.proof(caller, claims);
      const e = await this.peek(ctx, at.id);
      await this.still(e);
      const r = e.row;
      if (viaOf(ctx) !== "tenant" || r.kind !== "workspace")
        throw refuse("IPB-SEC-005", "only people of a closed workspace need this way", "scope");
      this.mine(ctx, e);
      await this.everybody(ctx, e);
      if (!r.closed_at || !r.purge_at || r.started_at)
        throw new ConflictError("there is nothing to start");
      this.open(purgeFrom(r), goodUntil(r));
      const alone =
        samePersonRef(ctx.principal, { id: r.requested_by, subject: r.requested_subject }) ||
        ctx.principal.roles.includes("ORG_OWNER");
      const visit: ErasureVisit = {
        erasureId: r.id,
        tenantId: r.tenant_id,
        personId: ctx.principal.id,
        until: new Date(this.now() + ERASURE_VISIT_MINUTES * 60_000),
        may: alone ? ["start", "cancel"] : ["start"],
      };
      if (!(await this.say(r, "checker_signed_in")))
        throw refuse("IPB-SEC-008", "the owners have to be told first; try again", "not_told");
      await this.kernel.mutate(
        ctx,
        (tx) => this.ledger(tx, "let_in", r, { until: visit.until.toISOString() }),
        { action: "tenancy.erasure.let_in" },
      );
      return { visit, erasure: view(r, e.approvals) };
    });
  }

  /** The one step of a visit, by the person who was let in. Every rule of `start` and `cancel` counts. */
  async visit(
    visit: ErasureVisit,
    claims: VerifiedClaims,
    step: "start" | "cancel",
  ): Promise<Erasure> {
    const caller = contextFromClaims(claims);
    const at = { tenantId: visit.tenantId, id: visit.erasureId };
    if (
      caller.scope === "platform" ||
      caller.principal.id !== visit.personId ||
      !visit.may.includes(step) ||
      !(this.now() < +new Date(visit.until))
    )
      throw refuse("IPB-SEC-005", "this visit is over; sign in again", "visit");
    if (step === "cancel") return this.cancel(caller, at, claims);
    return this.start(caller, claims, at);
  }

  /** The first of two who open an account again, while it still counts. */
  private cancelAsked(r: Row): PersonRef | null {
    return r.cancel_at && +r.cancel_at + ERASURE_LAPSE_DAYS * DAY > this.now()
      ? { id: r.cancel_by!, subject: r.cancel_subject }
      : null;
  }
  private askCancel(ctx: KernelContext, id: string): Promise<Row> {
    return this.kernel.mutate(
      ctx,
      async (tx) => {
        await lockErasures(tx);
        const row = await this.step(
          tx,
          `update tenancy.erasure set cancel_at = clock_timestamp(), cancel_by = $2, cancel_subject = $3
            where id = $1 and started_at is null and ended_at is null returning *`,
          [id, ctx.principal.id, ctx.principal.subject ?? null],
        );
        await this.ledger(tx, "cancel.ask", row, {});
        return row;
      },
      { action: "tenancy.erasure.cancel.ask" },
    );
  }

  /** End what has not started, and open again what was closed. */
  private async finish(
    ctx: KernelContext,
    action: "cancel" | "lapse",
    id: string,
    state: "cancelled" | "lapsed",
  ): Promise<Row | null> {
    const row = await this.kernel.mutate(
      ctx,
      async (tx) => {
        await lockErasures(tx);
        const { row: old } = await this.load(tx, id, true);
        if (old.started_at || old.ended_at) {
          await this.ledger(tx, `${action}.refused`, old, {});
          return null;
        }
        const done = await this.step(
          tx,
          `update tenancy.erasure set ended_at = clock_timestamp(), ended_by = $2, end_state = $3
            where id = $1 returning *`,
          [id, ctx.principal.id, state],
        );
        if (old.closed_at) await this.handler(old.kind).reopen(tx, this.work(old));
        await this.ledger(tx, action, done, { reopened: old.closed_at !== null });
        return done;
      },
      { action: `tenancy.erasure.${action}` },
    );
    if (!row) return null;
    await this.say(row, state);
    return row;
  }

  // ---- the job

  /**
   * One round for a tenant, in the job's own context (`TenantSweep`): messages, lapses, and the purges
   * that a person started. `batches`: at most this many in this round. One that fails does not hold up
   * the others; the first error is thrown at the end, and the next round goes on where it stopped.
   */
  async run(
    ctx: KernelContext,
    o: { batches?: number; size?: number } = {},
  ): Promise<Array<{ id: string; state: string; batches: number }>> {
    if (ctx.tenantId === PLATFORM_TENANT_ID) return [];
    this.alone(ctx);
    const open = (
      await this.kernel.read(ctx, (tx) =>
        tx.query<Row>(
          "select * from tenancy.erasure where ended_at is null and product = $1 order by requested_at, id",
          [this.o.product],
        ),
      )
    ).rows;
    let left = o.batches ?? 100;
    const out: Array<{ id: string; state: string; batches: number }> = [];
    const errors: unknown[] = [];
    // After a restore an erasure can look as if it had never been started: then nothing lapses.
    let quiet: Promise<boolean> | undefined;
    for (const r of open)
      try {
        const did = r.started_at
          ? await this.purge(ctx, r, left, o.size ?? 500)
          : {
              state: await this.wait(ctx, r, () => (quiet ??= this.quiet())),
              batches: 0,
            };
        left -= did.batches;
        out.push({ id: r.id, ...did });
      } catch (e) {
        errors.push(e);
        // A purge that fails is held: after a restore the others can sign in, and it stays closed.
        if (r.started_at) await this.fail(ctx, r.id).catch((x: unknown) => errors.push(x));
      }
    if (errors.length) throw errors[0];
    return out;
  }

  private async wait(ctx: KernelContext, r: Row, quiet: () => Promise<boolean>): Promise<string> {
    if (!(await quiet())) return "waiting";
    if (r.stays_closed && r.closed_at) return this.waitClosed(ctx, r);
    const now = this.now();
    const from = r.purge_at ?? r.opens_at ?? r.requested_at;
    if (now >= +from + ERASURE_LAPSE_DAYS * DAY)
      return (await this.finish(ctx, "lapse", r.id, "lapsed")) ? "lapsed" : "running";
    if (!r.told_request_at) await this.tell(ctx, r, "requested");
    // A day before it is due, so that one failure does not move the date.
    const soon = (d: Date | null) => d && now >= +d - (ERASURE_NOTICE_HOURS + 24) * HOUR;
    if (!r.closed_at && !r.told_close_at && soon(r.opens_at)) await this.tell(ctx, r, "closing");
    if (r.closed_at && !r.told_purge_at && soon(r.purge_at)) await this.tell(ctx, r, "purging");
    return "waiting";
  }

  /**
   * An account that stays closed. From a week before its day on: an open check or a later day of the
   * product moves it; an approval that has grown old is asked for again; and the people concerned are
   * told. It never opens the account.
   */
  private async waitClosed(ctx: KernelContext, r: Row): Promise<string> {
    const now = this.now();
    if (now < +r.purge_at! - ERASURE_MOVE_DAYS * DAY) return "waiting";
    // Switched off: it stays as it is. A later decision of the owner counts from the next round on.
    const decision = await this.on(r.kind, "ordinary").catch(() => null);
    if (decision === null) return "waiting";
    const later = await this.kernel.read(ctx, async (tx) => {
      const day = await this.firstDay(tx, r, new Date(r.closed_at!));
      if (day && +day > +r.purge_at!) return { to: day, why: "first_day" };
      const why = await this.obstacle(tx, r.kind, this.work(r));
      return why && { to: new Date(Math.max(+r.purge_at!, now) + ERASURE_MOVE_DAYS * DAY), why };
    });
    if (later) {
      await this.move(ctx, r.id, later.to, later.why);
      return "waiting";
    }
    if (now >= goodUntil(r)) {
      await this.again(ctx, r.id, decision);
      return "waiting";
    }
    // Nobody is told of a day on which the approval will have grown old.
    const from = purgeFrom(r);
    const due = +from - (ERASURE_NOTICE_HOURS + 24) * HOUR;
    if (!waitsAgain(r) && !r.told_purge_at && now >= due && +from < goodUntil(r))
      await this.tell(ctx, r, "purging");
    return "waiting";
  }

  /** The day moves to a later one, and the people concerned are told again. */
  private async move(ctx: KernelContext, id: string, to: Date, why: string): Promise<void> {
    await this.kernel.mutate(
      ctx,
      async (tx) => {
        await lockErasures(tx);
        const { row } = await this.load(tx, id, true);
        const open = !row.started_at && !row.ended_at && +to > +row.purge_at!;
        if (open)
          await tx.query(
            "update tenancy.erasure set purge_at = $2, told_purge_at = null where id = $1",
            [id, to],
          );
        await this.ledger(tx, open ? `move.${why}` : "move.refused", row, {
          purge_at: to.toISOString(),
        });
      },
      { action: "tenancy.erasure.move" },
    );
  }

  /** A new round: what would be erased is counted again, and others approve anew. */
  private async again(ctx: KernelContext, id: string, decision: string): Promise<void> {
    const row = await this.kernel.mutate(
      ctx,
      async (tx) => {
        await lockErasures(tx);
        const { row: old } = await this.load(tx, id, true);
        if (old.started_at || old.ended_at || this.now() < goodUntil(old)) {
          await this.ledger(tx, "again.refused", old, {});
          return null;
        }
        const plan = checkPlaces(await this.handler(old.kind).plan(tx, this.work(old)));
        const next = await this.step(
          tx,
          `update tenancy.erasure set round = round + 1, round_at = clock_timestamp(), renewed_at = null,
                  told_purge_at = null, decision = $2, backup_days = $3, plan = $4::jsonb
            where id = $1 returning *`,
          [id, decision, this.o.backupDays, JSON.stringify(plan)],
        );
        await this.ledger(tx, "again", next, {
          round: next.round,
          decision,
          places: plan.map(({ place, does, count }) => ({ place, does, count })),
        });
        return next;
      },
      { action: "tenancy.erasure.again" },
    );
    if (row) await this.say(row, "approve_again");
  }

  /** The product's first day for an account that stays closed. `closed`: when it was, or is now. */
  private async firstDay(tx: Tx, r: Row, closed: Date): Promise<Date | null> {
    if (!this.o.staysClosed)
      throw new TypeError("an account stays closed here, and nobody gives its first day");
    const day = await this.o.staysClosed.firstDay(tx, this.work(r));
    if (day === null) return null;
    if (!(day instanceof Date) || !(+day <= +closed + ERASURE_CLOSED_MAX_DAYS * DAY))
      throw new RangeError("the first day is a date, at most eight years after the closing");
    return day;
  }

  private quiet(): Promise<boolean> {
    return this.o.register.assertQuiet().then(
      () => true,
      (e: { meta?: { refusal?: unknown } }) => {
        if (e.meta?.refusal === "restored" || e.meta?.refusal === "register_ahead") return false;
        throw e;
      },
    );
  }

  private async purge(
    ctx: KernelContext,
    r: Row,
    most: number,
    size: number,
  ): Promise<{ state: string; batches: number }> {
    if (!(Number.isInteger(size) && size >= 1 && size <= 10_000))
      throw new RangeError("a batch has 1 to 10,000");
    const handler = this.handler(r.kind);
    if (r.register_no === null) await this.enter(ctx, r.id);
    if (r.held_at && (await this.recheck(ctx, r))) return { state: "held", batches: 0 };
    const steps = await this.kernel.read(ctx, (tx) =>
      tx.query<{ place: string }>(
        "select place from tenancy.erasure_step where erasure_id = $1 and finished",
        [r.id],
      ),
    );
    const over = new Set(steps.rows.map((s) => s.place));
    let batches = 0;
    for (const { place } of r.plan.filter((p) => p.does === "erase" && !over.has(p.place)))
      for (;;) {
        if (batches >= most) return { state: "running", batches };
        const step = await this.batch(ctx, r, handler, place, size);
        if (step === "held") return { state: "held", batches };
        if (step === "over") break;
        batches++;
        if (step === "finished") break;
      }
    return { state: await this.end(ctx, r.id, handler), batches };
  }

  private switchedOn(r: Row): Promise<boolean> {
    return this.stillOn(r).then(
      () => true,
      () => false,
    );
  }

  /** One that is held: whether it still is, and why. Written only when that has changed. */
  private async recheck(ctx: KernelContext, r: Row): Promise<ErasureStop | null> {
    const on = await this.switchedOn(r);
    const why = await this.kernel.read(ctx, (tx) => this.stop(tx, r, on));
    if (why !== r.held_why) await this.hold(ctx, r.id, why);
    return why;
  }
  private async fail(ctx: KernelContext, id: string): Promise<void> {
    const { row } = await this.peek(ctx, id);
    if (!row.ended_at && !row.held_at) await this.hold(ctx, id, "unknown");
  }
  private async hold(ctx: KernelContext, id: string, why: ErasureStop | null): Promise<void> {
    await this.kernel.mutate(
      ctx,
      async (tx) => {
        const { row } = await this.load(tx, id, true);
        if (!row.ended_at) await this.setHeld(tx, id, why);
        await this.ledger(tx, why ? "hold" : "go_on", row, { why });
      },
      { action: "tenancy.erasure.batch" },
    );
  }
  private async setHeld(tx: Tx, id: string, why: ErasureStop | null): Promise<void> {
    await tx.query(
      `update tenancy.erasure set held_why = $2, held_at = case when $2::text is null then null
          else clock_timestamp() end where id = $1`,
      [id, why],
    );
  }

  /** Why nothing may go on now, or null. Asked again before every batch. */
  private async stop(tx: Tx, r: Row, on: boolean): Promise<ErasureStop | null> {
    return on ? this.obstacle(tx, r.kind, this.work(r)) : "switched_off";
  }

  private async batch(
    ctx: KernelContext,
    r: Row,
    handler: ErasureHandler,
    place: string,
    size: number,
  ): Promise<"held" | "over" | "more" | "finished"> {
    const on = await this.switchedOn(r);
    return this.kernel.mutate(
      ctx,
      async (tx) => {
        await lockErasures(tx);
        const { row } = await this.load(tx, r.id, true);
        const had = (
          await tx.query<{ finished: boolean }>(
            "select finished from tenancy.erasure_step where erasure_id = $1 and place = $2",
            [r.id, place],
          )
        ).rows[0];
        const why = await this.stop(tx, row, on);
        if (why !== row.held_why && !row.ended_at) await this.setHeld(tx, r.id, why);
        if (why) {
          await this.ledger(tx, "hold", row, { why });
          return "held";
        }
        if (had?.finished || row.ended_at) {
          await this.ledger(tx, "batch", row, { place, erased: 0 });
          return "over";
        }
        const did = await handler.eraseBatch(tx, {
          ...this.work(row),
          cutoff: new Date(row.cutoff!),
          place,
          size,
        });
        const passed = did.passed ?? 0;
        if (![did.erased, passed].every((n) => Number.isInteger(n) && n >= 0))
          throw new TypeError(`the handler gave no count for ${place}`);
        const over = did.finished === true || did.erased + passed === 0;
        await tx.query(
          `insert into tenancy.erasure_step as s (erasure_id, tenant_id, place, erased, finished)
           values ($1, $2, $3, $4, $5) on conflict (erasure_id, place)
           do update set erased = s.erased + excluded.erased, finished = excluded.finished`,
          [r.id, row.tenant_id, place, did.erased, over],
        );
        await this.ledger(tx, "batch", row, { place, erased: did.erased, passed });
        return over ? "finished" : "more";
      },
      { action: "tenancy.erasure.batch" },
    );
  }

  /** Every place is counted again. Only zeros, and what stays for a reason, end as done. */
  private async end(ctx: KernelContext, id: string, handler: ErasureHandler): Promise<string> {
    const row = await this.kernel.mutate(
      ctx,
      async (tx) => {
        await lockErasures(tx);
        const { row: r } = await this.load(tx, id, true);
        if (r.ended_at || r.held_at) {
          await this.ledger(tx, "end.refused", r, {});
          return r;
        }
        const left = checkPlaces(await handler.remaining(tx, this.work(r)));
        const steps = new Map(
          (
            await tx.query<{ place: string; erased: string }>(
              "select place, erased from tenancy.erasure_step where erasure_id = $1",
              [id],
            )
          ).rows.map((s) => [s.place, Number(s.erased)]),
        );
        const now = new Date(this.now());
        // A place of the plan that is not counted any more is no proof that it is empty.
        const gone = r.plan.filter((p) => !left.some((l) => l.place === p.place));
        const places: ErasureReport["places"] = [
          ...left,
          ...gone.map((p) => ({ ...p, count: null })),
        ].map((p) => ({
          place: p.place,
          does: p.does,
          erased: steps.get(p.place) ?? 0,
          left: p.count,
          ...(p.why ? { why: p.why } : {}),
        }));
        const state = places.every((p) => p.does === "stay" || (p.does === "erase" && p.left === 0))
          ? "done"
          : "incomplete";
        const report: ErasureReport = {
          format: "infrabyx-erasure/1",
          erasure_id: id,
          tenant_id: r.tenant_id,
          kind: r.kind,
          product: r.product,
          decision: r.decision,
          state,
          started_at: new Date(r.started_at!).toISOString(),
          ended_at: now.toISOString(),
          backups_until: new Date(+now + r.backup_days * DAY).toISOString().slice(0, 10),
          places,
          register: Number(r.register_no),
        };
        const signature = await signRecord(this.o.kms, this.o.signingKeyId, canonicalize(report), {
          now,
        });
        const signed: SignedErasureReport = { report, signature };
        const done = await this.step(
          tx,
          `update tenancy.erasure set ended_at = clock_timestamp(), ended_by = $2, end_state = $3, report = $4::jsonb
            where id = $1 returning *`,
          [id, ctx.principal.id, state, JSON.stringify(signed)],
        );
        await this.ledger(tx, "end", done, {
          state,
          places: places.map(({ place, does, erased, left: l }) => ({
            place,
            does,
            erased,
            left: l,
          })),
        });
        return done;
      },
      { action: "tenancy.erasure.end" },
    );
    if (row.end_state === "done" || row.end_state === "incomplete") {
      // The job closes the entry when this fails (`settleRegister`).
      await this.o.register.close(id, row.end_state).catch(() => undefined);
      await this.say(row, "done");
      return row.end_state;
    }
    return row.held_at ? "held" : (row.end_state ?? "running");
  }

  /**
   * Once in each round of the job, for all tenants: closes the entries of erasures that have ended and
   * whose entry a failure left open. `contextFor`: as `TenantSweep.tenantContext`.
   */
  async settleRegister(contextFor: (tenantId: string) => KernelContext): Promise<number> {
    let n = 0;
    for (const e of await this.o.register.unclosed()) {
      const r = await this.kernel.read(contextFor(e.tenantId), (tx) =>
        tx.query<{ end_state: ErasureEndState }>(
          "select end_state from tenancy.erasure where id = $1 and product = $2 and ended_at is not null",
          [e.erasureId, this.o.product],
        ),
      );
      if (!r.rows[0]) continue;
      await this.o.register.close(e.erasureId, r.rows[0].end_state);
      n++;
    }
    return n;
  }

  // ---- after a restore

  /**
   * Bring back an erasure that the register holds and the restored database does not know: closed, and
   * ready for the job. For `ErasureRestore`, in the context of a security officer in that tenant.
   */
  async repeat(
    ctx: KernelContext,
    e: ErasureRegisterEntry,
  ): Promise<"repeated" | "known" | "no_tenant"> {
    const id = e.erasure_id!;
    const ev = e.evidence as {
      asked: { by: string; subject: string | null; via: ErasureVia; at: string };
      approved: Array<{
        by: string;
        subject: string | null;
        via: ErasureVia;
        role: string;
        role_since: string | null;
        proof_at: string;
        at: string;
      }>;
      closed: {
        by: string;
        at: string;
        opens_at: string;
        purge_at: string;
        told: (string | null)[];
      };
      started: { by: string; at: string };
      wait_hours: number;
      backup_days: number;
      plan: ErasurePlace[];
      stays_closed?: boolean;
      period_over?: boolean;
      left?: ErasureAgreement;
      round?: number;
      round_at?: string | null;
      renewed_at?: string | null;
    };
    if (e.product !== this.o.product) throw new NotFoundError(`the product ${e.product} here`);
    const kind = e.kind!;
    const handler = this.handler(kind);
    return this.kernel.mutate(
      ctx,
      async (tx) => {
        await lockErasures(tx);
        const note = async (state: "repeated" | "known" | "no_tenant") => {
          await this.o.audit.record(tx, {
            action: "tenancy.erasure.repeat",
            resourceType: "tenancy.erasure",
            resourceId: id,
            after: { state, register_no: e.no },
          });
          return state;
        };
        const tenant = await tx.query("select 1 from tenancy.tenant where id = $1", [e.tenant_id]);
        if (!tenant.rows.length) return note("no_tenant");
        const had = (
          await tx.query<Row>("select * from tenancy.erasure where id = $1 for update", [id])
        ).rows[0];
        if (had?.started_at) return note("known");
        const [toldRequest, toldClose, toldPurge] = ev.closed.told;
        const values = [
          id,
          ev.closed.opens_at,
          toldRequest,
          toldClose,
          toldPurge,
          ev.closed.at,
          ev.closed.by,
          ev.closed.purge_at,
          ev.started.by,
          e.no,
          e.cutoff,
          ev.stays_closed ?? false,
          ev.round ?? 1,
          ev.round_at ?? null,
          ev.renewed_at ?? null,
        ];
        if (had)
          await tx.query(
            `update tenancy.erasure set opens_at = $2, told_request_at = $3, told_close_at = $4,
                 told_purge_at = $5, closed_at = $6, closed_by = $7, purge_at = $8, started_by = $9,
                 register_no = $10, cutoff = $11, started_at = clock_timestamp(), repeated = true,
                 ended_at = null, ended_by = null, end_state = null, stays_closed = $12, round = $13,
                 round_at = $14, renewed_at = $15, decision = $16, backup_days = $17, plan = $18::jsonb
               where id = $1`,
            [...values, e.decision, ev.backup_days, JSON.stringify(ev.plan)],
          );
        else
          await tx.query(
            `insert into tenancy.erasure
               (id, opens_at, told_request_at, told_close_at, told_purge_at, closed_at, closed_by, purge_at,
                started_by, register_no, cutoff, stays_closed, round, round_at, renewed_at, started_at, repeated, tenant_id, kind, product, decision,
                targets, requested_by, requested_subject, requested_via, requested_at, checkers, wait_hours,
                backup_days, plan, period_over, left_key, left_sha256, left_on)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, clock_timestamp(), true,
                $16, $17, $18, $19, $20, $21, $22, $23, $24, $25, $26, $27, $28::jsonb, $29, $30, $31, $32)`,
            [
              ...values,
              e.tenant_id,
              kind,
              e.product,
              e.decision,
              e.targets,
              ev.asked.by,
              ev.asked.subject,
              ev.asked.via,
              ev.asked.at,
              ERASURE_RULES[kind].checkers,
              ev.wait_hours,
              ev.backup_days,
              JSON.stringify(ev.plan),
              ev.period_over ?? false,
              ev.left?.key ?? null,
              ev.left?.sha256 ?? null,
              ev.left?.on ?? null,
            ],
          );
        for (const a of ev.approved)
          await addApproval(tx, {
            erasure_id: id,
            tenant_id: e.tenant_id!,
            person_id: a.by,
            subject: a.subject,
            via: a.via,
            role: a.role,
            role_since: a.role_since,
            proof_at: a.proof_at,
            approved_at: a.at,
            round: ev.round ?? 1,
          });
        await handler.close(tx, {
          id,
          tenantId: e.tenant_id!,
          targets: e.targets!,
          cutoff: new Date(e.cutoff!),
          plan: ev.plan,
          extra: e.extra ?? {},
          ...(ev.period_over ? { periodOver: true as const } : {}),
          ...(ev.left ? { left: ev.left } : {}),
        });
        return note("repeated");
      },
      { action: "tenancy.erasure.repeat" },
    );
  }

  // ---- shared

  /** One step of a person. What is refused is in the ledger too, by the id of who tried. */
  private async person<T>(
    step: string,
    caller: KernelContext,
    at: { tenantId: string; id?: string },
    fn: (ctx: KernelContext) => Promise<T>,
  ): Promise<T> {
    const ctx = this.inTenant(caller, at.tenantId);
    this.alone(ctx);
    try {
      return await fn(ctx);
    } catch (e) {
      const { code, meta } = e as { code?: unknown; meta?: { refusal?: unknown } };
      if (typeof code === "string" && !(e instanceof NotFoundError)) {
        const by = caller.principal.id;
        // The ledger keeps what follows the action as a digest only, so the action names the reason.
        const why = String(meta?.refusal ?? code)
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "_");
        await this.kernel
          .mutate(
            this.service(at.tenantId),
            (tx) =>
              this.o.audit.record(tx, {
                action: `tenancy.erasure.refused.${step}.${/^[a-z]/.test(why) ? why : `e_${why}`}`,
                resourceType: "tenancy.erasure",
                resourceId: at.id ?? at.tenantId,
                after: { step, why, by },
                ...(BUSINESS_ID_PATTERN.test(by) ? { businessIds: [by] } : {}),
              }),
            { action: "tenancy.erasure.refused" },
          )
          // The refusal itself stands in any case.
          .catch(() => undefined);
      }
      throw e;
    }
  }

  private service(tenantId: string): KernelContext {
    return { tenantId, principal: { id: "svc_erasure", type: "service", roles: [] } };
  }

  /** The register is written in between: a transaction around it could take back one and not the other. */
  private alone(ctx: KernelContext): void {
    if (joinsAmbient(this.o.kernel, ctx))
      throw new Error("a step of an erasure runs outside of any other mutation");
  }

  private inTenant(caller: KernelContext, tenantId: string): KernelContext {
    if (caller.scope === "platform") {
      if (caller.tenantId !== PLATFORM_TENANT_ID)
        throw refuse("IPB-SEC-005", "platform staff act from the platform", "scope");
      return platformPersonIn(caller, tenantId);
    }
    if (caller.tenantId !== tenantId || tenantId === PLATFORM_TENANT_ID)
      throw new NotFoundError("the erasure");
    return caller;
  }

  /** The proof of the person: the hardware passkey of platform staff, a fresh sign-in of a tenant's. */
  private proof(caller: KernelContext, claims: VerifiedClaims): Date {
    if (viaOf(caller) === "platform") assertHardwarePasskey(caller, claims, this.now());
    else assertFreshSignIn(caller, claims, this.now());
    return new Date(claims.auth_time! * 1000);
  }

  private handler(kind: ErasureKind): ErasureHandler {
    const h = Object.hasOwn(this.o.handlers, kind) ? this.o.handlers[kind] : undefined;
    if (!h)
      throw new IpbError("IPB-PORT-001", {
        detail: `nothing here erases ${kind}`,
        meta: { reason: "unsupported" },
      });
    return h;
  }

  /** Both switches, read now. A period that is over, and a workspace that has left, have their own. */
  private async on(kind: ErasureKind, way: Way): Promise<string> {
    if (!ERASURE_KINDS.includes(kind)) throw new RangeError("no kind of erasure");
    const own = { period_over: this.o.periodOver, left: this.o.leftWorkspace };
    const d = erasureDecision(
      await this.o.switch.decisions(),
      this.o.product,
      way === "ordinary" ? this.o.enabled : own[way] ? { [kind]: own[way].decision } : {},
      kind,
    );
    if (d === null) throw switchedOff();
    return d;
  }
  /** Still under the decision that an open erasure was asked for under. */
  private async stillOn(r: Row): Promise<void> {
    if ((await this.on(r.kind, wayOf(r))) !== r.decision) throw switchedOff();
  }

  private async still(e: { row: Row }): Promise<void> {
    if (e.row.ended_at) throw new ConflictError("the erasure has ended");
    if (e.row.product !== this.o.product) throw new NotFoundError("the erasure");
    await this.stillOn(e.row);
    await this.o.register.assertQuiet();
  }

  private people(ctx: KernelContext, via: ErasureVia): Promise<ErasurePerson[]> {
    if (via === "tenant" && this.o.people) return this.o.people(ctx.tenantId);
    return this.kernel.read(
      // The platform's list is not the caller's to read.
      via === "platform" ? erasureRegisterContext("svc_erasure") : ctx,
      listedPeople,
    );
  }

  private async listed(ctx: KernelContext): Promise<ErasurePerson> {
    return callerListed(ctx, await this.people(ctx, viaOf(ctx)));
  }

  /** The roles both the sign-in and the list have to show. */
  private held(ctx: KernelContext, roles: readonly string[]): string[] {
    return roles.filter((r) => ctx.principal.roles.includes(r));
  }

  private async same(a: PersonRef, b: PersonRef): Promise<boolean> {
    return samePersonRef(a, b) || (await this.o.samePerson?.(a, b)) === true;
  }

  private async notAuthor(me: PersonRef): Promise<readonly string[]> {
    const authors = await this.o.switch.authors();
    for (const id of authors)
      if (await this.same(me, { id }))
        throw refuse("IPB-SEC-007", "who changed the switch takes no part", "switch_author");
    return authors;
  }

  private work(r: Row): ErasureWork {
    const left = leftOf(r);
    return {
      id: r.id,
      tenantId: r.tenant_id,
      targets: r.targets,
      cutoff: date(r.cutoff),
      plan: r.plan,
      ...(r.period_over ? { periodOver: true as const } : {}),
      ...(left ? { left } : {}),
    };
  }

  private async obstacle(tx: Tx, kind: ErasureKind, w: ErasureWork): Promise<ErasureStop | null> {
    const { checks, periodOver, leftWorkspace } = this.o;
    // Each through its object: a product may write its checks as a class.
    const all: Array<[ErasureCheck, ErasureStop]> = [
      [(t, x) => checks.hold(t, x), "hold"],
      [(t, x) => checks.openRequest(t, x), "open_request"],
      [(t, x) => checks.retention(t, x), "retention"],
    ];
    if (w.periodOver) {
      if (!periodOver) return "switched_off";
      all.push([(t, x) => periodOver.over(t, x), "retention"]);
    }
    if (w.left) {
      if (!leftWorkspace) return "switched_off";
      const held = await tx.query(
        "select 1 from tenancy.legal_hold where tenant_id = $1 and lifted_at is null limit 1",
        [w.tenantId],
      );
      if (held.rows.length) return "hold";
      all.push(
        [(t, x) => leftWorkspace.agreed(t, x), "exit"],
        [(t, x) => leftWorkspace.exitComplete(t, x), "exit"],
      );
    }
    for (const [check, why] of all) {
      // A check that fails may have broken the transaction, so its error goes up and nothing is erased.
      const a: unknown = await check(tx, { ...w, kind });
      if (a === "stop") return why;
      if (a !== "clear") return "unknown";
    }
    return null;
  }

  private async clear(tx: Tx, kind: ErasureKind, w: ErasureWork): Promise<void> {
    const why = await this.obstacle(tx, kind, w);
    if (why)
      throw refuse(
        "IPB-SEC-022",
        why === "exit"
          ? "the client's written yes and a complete exit come first"
          : "a legal hold, an open request or a legal retention period stops this erasure",
        why,
      );
  }

  /** How many places of this erasure the tenant's own people cannot fill. */
  private async platformPlaces(
    ctx: KernelContext,
    tx: Tx,
    r: Row,
    asker: PersonRef,
    authors: readonly string[],
  ): Promise<number> {
    const people = this.o.people ? await this.o.people(ctx.tenantId) : await listedPeople(tx);
    const { approvers } = await erasureRoles(tx, r.kind, "tenant");
    const own: ErasurePerson[] = [];
    next: for (const p of people) {
      if (!roleHeldBefore(p, approvers, roundAt(r))) continue;
      for (const other of [
        ...(r.round > 1 ? [] : [asker]),
        ...own,
        ...authors.map((id) => ({ id })),
      ])
        if (await this.same(p, other)) continue next;
      own.push(p);
    }
    return Math.max(0, needed(r) - own.length);
  }

  /** Whoever asked and approved is still active and still holds the role. */
  private async everybody(
    ctx: KernelContext,
    e: { row: Row; approvals: Approval[] },
  ): Promise<void> {
    const { row, approvals } = e;
    const at = roundAt(row);
    const lists: Partial<Record<ErasureVia, ErasurePerson[]>> = {};
    const authors = await this.o.switch.authors();
    const check = async (ref: PersonRef, via: ErasureVia, roles: readonly string[]) => {
      lists[via] ??= await this.people(ctx, via);
      const p = lists[via].find((x) => samePersonRef(x, ref));
      let still = !!p && !!roleHeldBefore(p, roles, at);
      for (const id of authors) still &&= !(await this.same(p!, { id }));
      if (!still)
        throw refuse(
          "IPB-SEC-005",
          "somebody who asked or approved is no longer active in that role; ask again",
          "people_changed",
        );
    };
    // In a later round one person more has approved in place of the one who asked.
    if (row.round === 1)
      await check(
        { id: row.requested_by, subject: row.requested_subject },
        row.requested_via,
        (await this.roles(ctx, row.kind, row.requested_via, !!row.left_key)).askers,
      );
    if (approvals.length < needed(row))
      throw refuse("IPB-SEC-005", "not every checker has approved", "approvals");
    for (const a of approvals)
      await check(
        approver(a),
        a.via,
        (await this.roles(ctx, row.kind, a.via, !!row.left_key)).approvers,
      );
  }

  /** Who asked, approved, closed and started, for the register. */
  private evidence(row: Row, approvals: readonly Approval[]): Record<string, unknown> {
    const time = (d: Date | string | null) => (d === null ? null : new Date(d).toISOString());
    return {
      asked: {
        by: row.requested_by,
        subject: row.requested_subject,
        via: row.requested_via,
        at: time(row.requested_at),
      },
      approved: approvals.map((a) => ({
        by: a.person_id,
        subject: a.subject,
        via: a.via,
        role: a.role,
        role_since: time(a.role_since),
        proof_at: time(a.proof_at),
        at: time(a.approved_at),
      })),
      closed: {
        by: row.closed_by,
        at: time(row.closed_at),
        opens_at: time(row.opens_at),
        purge_at: time(row.purge_at),
        told: [time(row.told_request_at), time(row.told_close_at), time(row.told_purge_at)],
      },
      started: { by: row.started_by, at: time(row.started_at) },
      wait_hours: row.wait_hours,
      backup_days: row.backup_days,
      plan: row.plan,
      ...(row.stays_closed
        ? {
            stays_closed: true,
            round: row.round,
            round_at: time(row.round_at),
            renewed_at: time(row.renewed_at),
          }
        : {}),
      ...(row.period_over ? { period_over: true } : {}),
      ...(row.left_key ? { left: leftOf(row) } : {}),
    };
  }

  private mine(ctx: KernelContext, e: { approvals: Approval[] }): void {
    if (!e.approvals.some((a) => a.via === viaOf(ctx) && a.person_id === ctx.principal.id))
      throw refuse("IPB-SEC-005", "one of those who approved does this", "not_a_checker");
  }

  private open(from: Date, until = +from + ERASURE_LAPSE_DAYS * DAY): void {
    if (this.now() < +from)
      throw refuse("IPB-SEC-008", `the wait ends at ${new Date(from).toISOString()}`, "wait");
    if (this.now() >= until) throw new ConflictError("the approval has lapsed; ask again");
  }

  private told(at: Date | null): void {
    if (!at || +at + ERASURE_NOTICE_HOURS * HOUR > this.now())
      throw refuse(
        "IPB-SEC-008",
        `the people concerned are told ${ERASURE_NOTICE_HOURS} hours before`,
        "notice",
      );
  }

  private async load(
    tx: Tx,
    id: string,
    lock = false,
  ): Promise<{ row: Row; approvals: Approval[] }> {
    const row = (
      await tx.query<Row>(
        `select * from tenancy.erasure where id = $1${lock ? " for update" : ""}`,
        [id],
      )
    ).rows[0];
    if (!row) throw new NotFoundError("the erasure");
    const approvals = (
      await tx.query<Approval>(
        `select * from ${APPROVALS} where erasure_id = $1 and round = $2 order by approved_at, person_id`,
        [id, row.round],
      )
    ).rows;
    return { row, approvals };
  }
  private peek(ctx: KernelContext, id: string) {
    return this.kernel.read(ctx, (tx) => this.load(tx, id));
  }

  private async step(tx: Tx, sql: string, values: readonly unknown[]): Promise<Row> {
    const row = (await tx.query<Row>(sql, values)).rows[0];
    if (!row) throw new ConflictError("the erasure has changed in the meantime");
    return row;
  }

  private async ledger(
    tx: Tx,
    step: string,
    r: Row,
    detail: Record<string, unknown>,
  ): Promise<void> {
    await this.o.audit.record(tx, {
      action: `tenancy.erasure.${step}`,
      resourceType: "tenancy.erasure",
      resourceId: r.id,
      after: detail,
    });
  }

  private notice(r: Row, notice: ErasureNoticeKind): ErasureNotice {
    const closes = date(r.closed_at ?? r.opens_at);
    return {
      notice,
      erasureId: r.id,
      tenantId: r.tenant_id,
      kind: r.kind,
      targets: r.targets,
      closesAt: closes,
      purgesAt:
        (r.purge_at && purgeFrom(r)) ?? (closes && new Date(+closes + ERASURE_CLOSED_DAYS * DAY)),
      ...(r.period_over ? { periodOver: true as const } : {}),
      ...(r.left_key ? { left: true as const } : {}),
    };
  }

  /** A message that nothing waits for. */
  private async say(r: Row, notice: ErasureNoticeKind): Promise<boolean> {
    try {
      return (await this.o.notify(this.notice(r, notice))) === true;
    } catch {
      return false;
    }
  }

  /** A message that has to be sent before the next step; noted only when everybody was reached. */
  private async tell(
    ctx: KernelContext,
    r: Row,
    notice: "requested" | "closing" | "purging",
  ): Promise<void> {
    if (!(await this.say(r, notice))) return;
    const column = {
      requested: "told_request_at",
      closing: "told_close_at",
      purging: "told_purge_at",
    }[notice];
    await this.kernel.mutate(
      ctx,
      async (tx) => {
        await tx.query(
          `update tenancy.erasure set ${column} = clock_timestamp() where id = $1 and ${column} is null and ended_at is null`,
          [r.id],
        );
        await this.ledger(tx, "tell", r, { notice });
      },
      { action: "tenancy.erasure.tell" },
    );
  }
}

/** What keeps the ids of every erasure for good: a handler names these places in its plan and report. */
export const ERASURE_RECORDS: readonly ErasurePlace[] = [
  {
    place: "tenancy.erasure",
    does: "stay",
    count: null,
    why: "the request holds the ids of what was asked for: it is the evidence of the approval",
  },
  {
    place: "tenancy.erasure_register",
    does: "stay",
    count: null,
    why: "the register and its files hold the same ids: after a restore the erasure is repeated with them",
  },
];

const approver = (a: Approval): PersonRef => ({ id: a.person_id, subject: a.subject });

function checkPlaces(places: ErasurePlace[]): ErasurePlace[] {
  const seen = new Set<string>();
  for (const p of places) {
    if (!PLACE.test(p.place) || seen.has(p.place)) throw new TypeError("a place is named once");
    seen.add(p.place);
    const counted = Number.isInteger(p.count) && p.count! >= 0;
    if (
      !["erase", "stay", "elsewhere"].includes(p.does) ||
      !(counted || (p.count === null && p.does !== "erase"))
    )
      throw new TypeError(`${p.place} has no count`);
    if (p.does !== "erase" && !p.why?.trim())
      throw new TypeError(`${p.place} stays without a reason`);
  }
  return places.map((p) => ({
    place: p.place,
    does: p.does,
    count: p.count,
    ...(p.why ? { why: p.why } : {}),
  }));
}
