// The companies that another product may ask about (PR-OH-48 part 2; owner answer #391; R1-D-738), kept
// by the product that is asked. A link names the client, its one right and the company. Two people
// make it, for at most 90 days; one person ends it at once. Without a link nothing is answered. Each
// answer and each refusal is in the ledger, and never what was answered. Off until the setting
// `int.machine_links.enabled` is on. The same list serves callers with a bound token (PR-FBX-940; R1-D-753).
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import {
  BOUND_RIGHT,
  MACHINE_COMPANY,
  MACHINE_RIGHT_PRODUCTS,
  type BoundRights,
  type MachineCall,
  type MachineClient,
  type MachineRight,
} from "@infrabyx/contracts/machine";
import { isBool, readSettingOr, type SettingSource } from "@infrabyx/contracts/setting-read";
import { newId } from "@infrabyx/crypto";
import { roleHeldBefore, samePersonRef } from "../erasure/people.js";
import { ConflictError, NotFoundError } from "../errors.js";
import { assertFreshSignIn } from "../fresh-proof.js";
import {
  actingPerson,
  assertNarrower,
  narrowed,
  refused,
  type PeopleOptions,
} from "../keeping/holds.js";

export const PRODUCT_LINK_ASKERS: readonly string[] = ["ORG_OWNER", "ORG_ADMIN"];
export const PRODUCT_LINK_APPROVERS: readonly string[] = ["ORG_OWNER", "ORG_ADMIN", "ORG_CHECKER"];
/** A link ends after this many days without a new yes. */
export const PRODUCT_LINK_MAX_DAYS = 90;
/** An approval has to come within this time. */
export const PRODUCT_LINK_LAPSE_DAYS = 14;
export const PRODUCT_LINKS_SETTING = "int.machine_links.enabled";

const DAY = 86_400_000;

export interface ProductLink<R extends string = MachineRight> extends MachineClient<R> {
  id: string;
  company: string;
  why: string;
  days: number;
  state: "asked" | "lapsed" | "on" | "ended";
  askedBy: string;
  approvedBy: string | null;
  /** The end of an approved link. */
  until: Date | null;
}

export interface ProductLinksOptions<R extends string = MachineRight> extends PeopleOptions {
  /**
   * The rights that a link may name and who may hold each. Left out: what one product of the group may
   * ask another. Give your own for callers with a bound token (`BoundGuard`; PR-FBX-940).
   */
  rights?: BoundRights<R>;
  kernel: MutationKernel;
  audit: AuditSink;
  /** `SettingsService`. A switch that cannot be read is off. */
  settings: SettingSource;
  now?: () => number;
}

interface Row {
  id: string;
  client_id: string;
  product: string;
  machine_right: string;
  company: string;
  why: string;
  days: number;
  asked_by: string;
  asked_subject: string | null;
  asked_at: Date;
  approved_by: string | null;
  approved_at: Date | null;
  until: Date | null;
  ended_at: Date | null;
}

export class ProductLinks<R extends string = MachineRight> {
  private readonly rights: BoundRights;

  constructor(private readonly o: ProductLinksOptions<R>) {
    this.rights = o.rights ?? MACHINE_RIGHT_PRODUCTS;
    for (const r of Object.keys(this.rights))
      if (!BOUND_RIGHT.test(r)) throw new RangeError(`${r}: a right is domain.resource:action`);
    assertNarrower(PRODUCT_LINK_APPROVERS, o);
    if (!narrowed(PRODUCT_LINK_ASKERS, o).length)
      throw new RangeError(`roles: name one of ${PRODUCT_LINK_ASKERS.join(", ")}, who can ask`);
  }

  private now(): number {
    return this.o.now?.() ?? Date.now();
  }

  /** Ask that this client may ask about this company. Do it again before the end for a new yes. */
  async ask(
    ctx: KernelContext,
    claims: VerifiedClaims,
    d: MachineClient<R> & {
      company: string;
      /** The agreement or the letter; no person. */
      why: string;
      /** At most 90, which is the default. */
      days?: number;
    },
  ): Promise<ProductLink<R>> {
    assertFreshSignIn(ctx, claims, this.now());
    const days = d.days ?? PRODUCT_LINK_MAX_DAYS;
    if (!(Number.isInteger(days) && days >= 1 && days <= PRODUCT_LINK_MAX_DAYS))
      throw new RangeError(`days: 1 to ${PRODUCT_LINK_MAX_DAYS}`);
    if (!(Object.hasOwn(this.rights, d.right) && this.rights[d.right]!.includes(d.product)))
      throw new RangeError(`${d.product} may not have ${d.right}: the owner decides that`);
    if (!MACHINE_COMPANY.test(d.company)) throw new RangeError("company: an id, never a name");
    const action = "tenancy.product_link.ask";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const me = await actingPerson(tx, PRODUCT_LINK_ASKERS, this.o);
        const row = (
          await tx.query<Row>(
            `insert into tenancy.product_link
               (id, tenant_id, client_id, product, machine_right, company, why, days, asked_by, asked_subject)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning *`,
            [
              newId("plk"),
              ctx.tenantId,
              d.clientId,
              d.product,
              d.right,
              d.company,
              d.why.trim(),
              days,
              ctx.principal.id,
              me.subject,
            ],
          )
        ).rows[0]!;
        await this.ledger(tx, action, row);
        return this.view(row);
      },
      { action },
    );
  }

  /** The second person. The link runs from now; an earlier one for the same company ends. */
  async approve(ctx: KernelContext, claims: VerifiedClaims, id: string): Promise<ProductLink<R>> {
    assertFreshSignIn(ctx, claims, this.now());
    const action = "tenancy.product_link.approve";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const me = await actingPerson(tx, PRODUCT_LINK_APPROVERS, this.o);
        const c = await this.row(tx, id);
        const { state } = this.view(c);
        if (state !== "asked") throw new ConflictError(`this link is ${state}`);
        if (samePersonRef(me, { id: c.asked_by, subject: c.asked_subject }))
          throw refused("IPB-SEC-007", "another person has to agree", "same_person");
        const allowed = narrowed(PRODUCT_LINK_APPROVERS, this.o).filter((r) =>
          ctx.principal.roles.includes(r),
        );
        if (!roleHeldBefore(me, allowed, new Date(c.asked_at)))
          throw refused("IPB-SEC-007", "the role was given after the request", "role_too_new");
        await tx.query(
          `update tenancy.product_link set ended_by = $4, ended_at = now()
            where client_id = $1 and machine_right = $2 and company = $3
              and approved_at is not null and ended_at is null`,
          [c.client_id, c.machine_right, c.company, ctx.principal.id],
        );
        const row = (
          await tx.query<Row>(
            `update tenancy.product_link set approved_by = $2, approved_at = now()
              where id = $1 returning *`,
            [id, ctx.principal.id],
          )
        ).rows[0]!;
        await this.ledger(tx, action, row);
        return this.view(row);
      },
      { action },
    );
  }

  /** One person ends a link, or a request, at once. */
  end(ctx: KernelContext, id: string): Promise<ProductLink<R>> {
    const action = "tenancy.product_link.end";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await actingPerson(tx, PRODUCT_LINK_APPROVERS, this.o);
        const c = await this.row(tx, id);
        if (c.ended_at) throw new ConflictError("this link has ended");
        const row = (
          await tx.query<Row>(
            "update tenancy.product_link set ended_by = $2, ended_at = now() where id = $1 returning *",
            [id, ctx.principal.id],
          )
        ).rows[0]!;
        await this.ledger(tx, action, row);
        return this.view(row);
      },
      { action },
    );
  }

  /** The newest first, at most 200. */
  list(ctx: KernelContext): Promise<ProductLink<R>[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      await actingPerson(tx, PRODUCT_LINK_APPROVERS, this.o);
      const r = await tx.query<Row>(
        "select * from tenancy.product_link order by asked_at desc, id desc limit 200",
      );
      return r.rows.map((x) => this.view(x));
    });
  }

  /**
   * Answers one call that `MachineGuard.verify` or `BoundGuard.verify` let through. `ctx` is a service of the tenant that
   * keeps the links. `read` runs in the same transaction, after the link was found, so an answer
   * without its line in the ledger cannot leave. Give only the fields that the right names.
   */
  async answer<T>(
    ctx: KernelContext,
    call: MachineCall<R> & { tenantId?: string },
    read: (tx: Tx) => Promise<T>,
  ): Promise<T> {
    // A bound token is for one tenant: a route that took another one has a fault, and answers nothing.
    if (call.tenantId !== undefined && call.tenantId !== ctx.tenantId)
      throw refused("IPB-SEC-005", "nothing to answer", "no_product_link");
    const on = await readSettingOr(this.o.settings, ctx, PRODUCT_LINKS_SETTING, {
      is: isBool,
      unreadable: false,
      used: "strict",
    });
    const about = {
      clientId: call.clientId,
      right: call.right,
      company: call.company,
      callId: call.callId,
    };
    const action = "tenancy.product_link.answer";
    const answered = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const link = on
          ? (
              await tx.query<{ id: string }>(
                `select id from tenancy.product_link
                  where client_id = $1 and product = $2 and machine_right = $3 and company = $4
                    and approved_at is not null and ended_at is null and until > now() and until > $5`,
                [call.clientId, call.product, call.right, call.company, new Date(this.now())],
              )
            ).rows[0]
          : undefined;
        const value = link ? { is: await read(tx) } : null;
        await this.o.audit.record(tx, {
          action: link ? action : "tenancy.product_link.refuse",
          resourceType: "product_link",
          resourceId: link?.id ?? call.clientId,
          after: about,
        });
        return value;
      },
      { action },
    );
    // After the refusal was written. The same words for no link, an ended one and the switch.
    if (!answered) throw refused("IPB-SEC-005", "nothing to answer", "no_product_link");
    return answered.is;
  }

  private async row(tx: Tx, id: string): Promise<Row> {
    const r = await tx.query<Row>("select * from tenancy.product_link where id = $1 for update", [
      id,
    ]);
    if (!r.rows[0]) throw new NotFoundError("the link");
    return r.rows[0];
  }

  private view(r: Row): ProductLink<R> {
    const until = r.until ? new Date(r.until) : null;
    return {
      id: r.id,
      clientId: r.client_id,
      product: r.product,
      right: r.machine_right as R,
      company: r.company,
      why: r.why,
      days: r.days,
      state:
        r.ended_at || (until && until.getTime() <= this.now())
          ? "ended"
          : until
            ? "on"
            : this.now() - new Date(r.asked_at).getTime() >= PRODUCT_LINK_LAPSE_DAYS * DAY
              ? "lapsed"
              : "asked",
      askedBy: r.asked_by,
      approvedBy: r.approved_by,
      until,
    };
  }

  private async ledger(tx: Tx, action: string, r: Row): Promise<void> {
    await this.o.audit.record(tx, {
      action,
      resourceType: "product_link",
      resourceId: r.id,
      after: {
        clientId: r.client_id,
        right: r.machine_right,
        company: r.company,
        days: r.days,
        why: r.why,
      },
    });
  }
}
