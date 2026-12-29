// One register of legal holds (docs/phases/R1-keeping-periods-plan.md; R1-D-726; IPB-08-37). One person
// places a hold, because it can only keep more; two others lift it (owner answer #397). It answers the clean-ups of the platform
// (`LegalHoldCheck`) and the erasures (`ErasureChecks.hold`), and it takes the lock that a batch of
// theirs holds, so that no deletion runs past a hold that was placed a moment before.
import type { ErasureCheck, ErasureWork, LegalHoldCheck } from "@infrabyx/contracts";
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { NotFoundError } from "../errors.js";
import {
  callerListed,
  listedPeople,
  samePersonRef,
  type ErasurePerson,
} from "../erasure/people.js";
import { lockErasures } from "../erasure/service.js";

/** Who may place a hold and take part in lifting one. A product may name fewer, never others (#397). */
export const HOLD_ROLES: readonly string[] = ["ORG_OWNER", "ORG_ADMIN", "ORG_CHECKER"];

/** `class`: a class of records, or a table that a clean-up names, such as `feedback.item`. */
export type HoldScope =
  | { holds: "all" }
  | { holds: "class" | "record" | "person"; /** An id, never a name or an address. */ ref: string };

export type LegalHold = HoldScope & {
  id: string;
  why: string;
  placedBy: string;
  placedAt: Date;
  liftAsked: { by: string; at: Date; why: string } | null;
  lifted: { by: string; at: Date } | null;
};

/** A record that somebody wants to delete, as far as it is known. */
export interface HoldQuestion {
  id: string;
  /** Its class, its table, or both. */
  classes?: readonly string[];
  /** Every id by which it names a person. */
  subjectRefs?: readonly string[];
}

export interface PeopleOptions {
  /** Only these of the roles, such as `["ORG_OWNER"]`. A role that is not among them is refused (#397). */
  roles?: readonly string[];
  /** The active people of a tenant, for a product that keeps them outside `tenancy.membership`. */
  people?(tenantId: string): Promise<ErasurePerson[]>;
}

interface Row {
  id: string;
  holds: LegalHold["holds"];
  ref: string | null;
  why: string;
  placed_by: string;
  placed_subject: string | null;
  placed_at: Date;
  lift_asked_by: string | null;
  lift_subject: string | null;
  lift_asked_at: Date | null;
  lift_why: string | null;
  lifted_by: string | null;
  lifted_at: Date | null;
}
const view = (r: Row): LegalHold =>
  ({
    id: r.id,
    holds: r.holds,
    ...(r.ref === null ? {} : { ref: r.ref }),
    why: r.why,
    placedBy: r.placed_by,
    placedAt: new Date(r.placed_at),
    liftAsked: r.lift_asked_by
      ? { by: r.lift_asked_by, at: new Date(r.lift_asked_at!), why: r.lift_why! }
      : null,
    lifted: r.lifted_by ? { by: r.lifted_by, at: new Date(r.lifted_at!) } : null,
  }) as LegalHold;

export const refused = (
  code: "IPB-SEC-005" | "IPB-SEC-007" | "IPB-SEC-022",
  detail: string,
  refusal: string,
) => new IpbError(code, { detail, meta: { refusal } });

/** The person who acts, in their own name, with one of the roles both at the sign-in and on the list. */
export async function actingPerson(
  tx: Tx,
  allowed: readonly string[],
  o: PeopleOptions,
): Promise<ErasurePerson> {
  return (await acting(tx, allowed, o)).me;
}

/** What is left of `allowed` after a product has narrowed it. */
export const narrowed = (allowed: readonly string[], o: PeopleOptions): readonly string[] =>
  o.roles ? allowed.filter((r) => o.roles!.includes(r)) : allowed;

/** A product narrows the list and never widens it (owner answer #397). */
export function assertNarrower(allowed: readonly string[], o: PeopleOptions): void {
  if (!o.roles) return;
  const other = o.roles.filter((r) => !allowed.includes(r));
  if (other.length)
    throw new RangeError(`${other.join(", ")}: name only roles among ${allowed.join(", ")}`);
  if (!narrowed(allowed, o).length) throw new RangeError(`name one of ${allowed.join(", ")}`);
}

/** The person who acts, and everybody on the list with one of the roles. */
async function acting(
  tx: Tx,
  allowed: readonly string[],
  o: PeopleOptions,
): Promise<{ me: ErasurePerson; able: ErasurePerson[] }> {
  const { ctx } = tx;
  if (ctx.scope === "platform")
    throw refused("IPB-SEC-005", "people of the tenant decide this", "not_in_tenant");
  const people = await (o.people?.(ctx.tenantId) ?? listedPeople(tx));
  const me = callerListed(ctx, people);
  const roles = narrowed(allowed, o);
  if (!roles.some((r) => ctx.principal.roles.includes(r) && me.roles.includes(r)))
    throw refused("IPB-SEC-005", `needs one of ${roles.join(", ")}`, "role");
  return { me, able: people.filter((p) => roles.some((r) => p.roles.includes(r))) };
}

export class LegalHolds {
  constructor(private readonly o: { kernel: MutationKernel; audit: AuditSink } & PeopleOptions) {
    assertNarrower(HOLD_ROLES, o);
  }

  /** It holds from the end of this call on. `why` names the case or the letter, and no person. */
  place(ctx: KernelContext, scope: HoldScope, why: string): Promise<LegalHold> {
    const action = "tenancy.legal_hold.place";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const me = await actingPerson(tx, HOLD_ROLES, this.o);
        const row = (
          await tx.query<Row>(
            `insert into tenancy.legal_hold (id, tenant_id, holds, ref, why, placed_by, placed_subject)
             values ($1, $2, $3, $4, $5, $6, $7) returning *`,
            [
              newId("hld"),
              ctx.tenantId,
              scope.holds,
              scope.holds === "all" ? null : scope.ref,
              why.trim(),
              ctx.principal.id,
              me.subject,
            ],
          )
        ).rows[0]!;
        await this.ledger(tx, action, row);
        return view(row);
      },
      { action },
    );
  }

  /**
   * Ask for the end of a hold. It holds until another person agrees. Whoever placed it takes no part, so
   * the workspace needs two others with a role; the refusal says so (`too_few_people`, #397).
   */
  askLift(ctx: KernelContext, id: string, why: string): Promise<LegalHold> {
    return this.step(ctx, id, "tenancy.legal_hold.lift_ask", async (tx, _row, me) => [
      `update tenancy.legal_hold set lift_asked_by = $2, lift_subject = $3, lift_asked_at = now(), lift_why = $4
        where id = $1 returning *`,
      [id, ctx.principal.id, me.subject, why.trim()],
    ]);
  }

  /** The second person ends the hold. */
  lift(ctx: KernelContext, id: string): Promise<LegalHold> {
    return this.step(ctx, id, "tenancy.legal_hold.lift", async (_tx, row, me) => {
      if (!row.lift_asked_by)
        throw refused("IPB-SEC-007", "somebody has to ask for this first", "not_asked");
      if (samePersonRef(me, { id: row.lift_asked_by, subject: row.lift_subject }))
        throw refused("IPB-SEC-007", "another person has to agree", "same_person");
      return [
        "update tenancy.legal_hold set lifted_by = $2, lifted_at = now() where id = $1 returning *",
        [id, ctx.principal.id],
      ];
    });
  }

  /** The newest first, at most 500. */
  list(ctx: KernelContext, o: { lifted?: boolean } = {}): Promise<LegalHold[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      await actingPerson(tx, HOLD_ROLES, this.o);
      const r = await tx.query<Row>(
        `select * from tenancy.legal_hold where $1 or lifted_at is null order by placed_at desc, id desc limit 500`,
        [o.lifted === true],
      );
      return r.rows.map(view);
    });
  }

  /** The ids of the records that a hold keeps now. For a deletion: call it in its transaction. */
  async heldAmong(tx: Tx, records: readonly HoldQuestion[]): Promise<Set<string>> {
    await lockErasures(tx);
    const open = await this.open(tx);
    const of = (h: LegalHold["holds"]) =>
      new Set(open.filter((r) => r.holds === h).map((r) => r.ref));
    if (open.some((r) => r.holds === "all")) return new Set(records.map((r) => r.id));
    const [classes, ids, people] = [of("class"), of("record"), of("person")];
    return new Set(
      records
        .filter(
          (r) =>
            ids.has(r.id) ||
            r.classes?.some((c) => classes.has(c)) ||
            r.subjectRefs?.some((s) => people.has(s)),
        )
        .map((r) => r.id),
    );
  }

  /**
   * For the option `legalHoldCheck` of the platform's clean-ups. `onHeld` hears what a job left out,
   * once for each question: a job may ask about the same record again in its next run.
   */
  cleanUpCheck(
    onHeld?: (left: { tenantId: string; resourceType: string; ids: readonly string[] }) => void,
  ): LegalHoldCheck {
    return async (q, tx) => {
      const ids = [
        ...(await this.heldAmong(
          tx,
          q.records.map((r) => ({
            id: r.id,
            classes: [q.resourceType],
            subjectRefs: r.subjectRefs,
          })),
        )),
      ];
      if (ids.length) onHeld?.({ tenantId: q.tenantId, resourceType: q.resourceType, ids });
      return ids;
    };
  }

  /**
   * For `ErasureChecks.hold`. Any open hold of the tenant stops an erasure, because nobody can tell from
   * the outside what it is about. `concerns` lets a product that can tell say so for one hold.
   */
  erasureCheck(
    concerns?: (tx: Tx, hold: LegalHold, w: ErasureWork) => Promise<boolean>,
  ): ErasureCheck {
    return async (tx, w) => {
      await lockErasures(tx);
      for (const h of (await this.open(tx)).map(view))
        if (h.holds === "all" || !concerns || (await concerns(tx, h, w)) !== false) return "stop";
      return "clear";
    };
  }

  private async open(tx: Tx): Promise<Row[]> {
    return (
      await tx.query<Row>(
        "select * from tenancy.legal_hold where tenant_id = $1 and lifted_at is null",
        [tx.ctx.tenantId],
      )
    ).rows;
  }

  private step(
    ctx: KernelContext,
    id: string,
    action: string,
    sql: (tx: Tx, row: Row, me: ErasurePerson) => Promise<[string, unknown[]]>,
  ): Promise<LegalHold> {
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const { me, able } = await acting(tx, HOLD_ROLES, this.o);
        await lockErasures(tx);
        const row = (
          await tx.query<Row>(
            "select * from tenancy.legal_hold where id = $1 and lifted_at is null for update",
            [id],
          )
        ).rows[0];
        if (!row) throw new NotFoundError("the hold");
        const placer = { id: row.placed_by, subject: row.placed_subject };
        // Once somebody has asked, one more person is enough.
        if (!row.lift_asked_by && able.filter((p) => !samePersonRef(p, placer)).length < 2)
          throw refused(
            "IPB-SEC-007",
            `lifting a hold needs two people who did not place it, each with one of ${narrowed(HOLD_ROLES, this.o).join(", ")}; this workspace has too few`,
            "too_few_people",
          );
        if (samePersonRef(me, placer))
          throw refused("IPB-SEC-007", "whoever placed a hold does not lift it", "placed_it");
        const after = (await tx.query<Row>(...(await sql(tx, row, me)))).rows[0]!;
        await this.ledger(tx, action, after);
        return view(after);
      },
      { action },
    );
  }

  private async ledger(tx: Tx, action: string, r: Row): Promise<void> {
    await this.o.audit.record(tx, {
      action,
      resourceType: "legal_hold",
      resourceId: r.id,
      after: { holds: r.holds, ref: r.ref, why: r.lift_why ?? r.why },
    });
  }
}
