// A legal entity's ecosystem id (Finbyx PR-FBX-920; R1-D-459; Ecosystem Spec §3.2 `reid`, §4.1,
// §6.24). The Operations Hub assigns an RE its `reid` (`re_` + ULID) at onboarding, and a non-RE
// lender its ecosystem lender id (`lnd_` + ULID, `lender_type` NON_RE_SOCIETY). Every CloudEvent a
// tenant produces for the entity carries it in `reid`, and consumers refuse an unmapped one, so a
// wrong id misroutes regulated messages:
//   * `requestSet` raises an R3 `tenancy.entity_reid.set` request (ORG_OWNER or ORG_ADMIN, a named
//     user in the tenant); its executor (`register(engine)`) writes the id once a different
//     ORG_OWNER or ORG_ADMIN approves. A correction is another request: it supersedes the current
//     row, which is kept (tenancy 0039), so the id an earlier event carried can still be read.
//   * `of`, `reidOf` and `all` read it for any principal of the tenant; `ofIn` reads it in the
//     caller's transaction (an event producer's outbox write).
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import type { ApprovalRecord, ApprovalsEngine } from "./approvals/engine.js";
import { ConflictError, NotFoundError } from "./errors.js";

export const ENTITY_REID_SET_ACTION = "tenancy.entity_reid.set";
/** Who may raise and decide a change; the checker is never the maker (IPB-SEC-007). */
export const ENTITY_REID_ROLES: readonly string[] = ["ORG_OWNER", "ORG_ADMIN"];

/** Spec §6.24: absent `lender_type` means RE; a credit co-operative society is NON_RE_SOCIETY. */
export type EcosystemLenderType = "RE" | "NON_RE_SOCIETY";

export interface EntityEcosystemId {
  legalEntityId: string;
  /** The value for a CloudEvent's `reid`: `re_` + ULID, or `lnd_` + ULID for a non-RE lender. */
  reid: string;
  lenderType: EcosystemLenderType;
  setAt: string;
  /** Null for the current id. */
  supersededAt: string | null;
  requestId: string;
  makerId: string;
  approvedBy: string;
}

const ULID = "[0-9A-HJKMNP-TV-Z]{26}";
const RE_ID = new RegExp(`^re_${ULID}$`);
const LENDER_ID = new RegExp(`^lnd_${ULID}$`);
const ENTITY_ID = new RegExp(`^ent_${ULID}$`);

/** The lender type an ecosystem id implies, or a RangeError when it is neither form. */
export function lenderTypeOf(ecosystemId: string): EcosystemLenderType {
  if (RE_ID.test(ecosystemId)) return "RE";
  if (LENDER_ID.test(ecosystemId)) return "NON_RE_SOCIETY";
  throw new RangeError("an ecosystem id is re_ or lnd_ followed by a ULID");
}

function entityId(id: string): string {
  if (!ENTITY_ID.test(id)) throw new RangeError("legalEntityId is ent_ followed by a ULID");
  return id;
}

interface Row {
  legal_entity_id: string;
  ecosystem_id: string;
  lender_type: EcosystemLenderType;
  set_at: Date;
  superseded_at: Date | null;
  request_id: string;
  maker_id: string;
  approved_by: string;
}
const COLUMNS =
  "legal_entity_id, ecosystem_id, lender_type, set_at, superseded_at, request_id, maker_id, approved_by";
const toId = (r: Row): EntityEcosystemId => ({
  legalEntityId: r.legal_entity_id,
  reid: r.ecosystem_id,
  lenderType: r.lender_type,
  setAt: r.set_at.toISOString(),
  supersededAt: r.superseded_at ? r.superseded_at.toISOString() : null,
  requestId: r.request_id,
  makerId: r.maker_id,
  approvedBy: r.approved_by,
});

function assertManager(ctx: KernelContext): void {
  if (ctx.scope === "platform" || ctx.principal.type !== "user")
    throw new IpbError("IPB-SEC-005", {
      detail: "an entity's ecosystem id is set in the tenant by a named user",
    });
  if (!ctx.principal.roles.some((r) => ENTITY_REID_ROLES.includes(r)))
    throw new IpbError("IPB-UX-011", { detail: `needs one of ${ENTITY_REID_ROLES.join(", ")}` });
}

function tenantOf(tx: Tx): string {
  const t = tx.ctx.tenantId;
  if (!t) throw new RangeError("a tenant context is required");
  return t;
}

export class EntityEcosystemIds {
  constructor(
    private readonly o: {
      kernel: MutationKernel;
      audit: AuditSink;
      /** Every change goes through it; without it no id can be set. */
      approvals?: ApprovalsEngine;
    },
  ) {}

  /** Register the request's checker roles and executor on the tenant's approvals engine. */
  register(engine: ApprovalsEngine | undefined = this.o.approvals): this {
    if (!engine) throw new RangeError("an approvals engine is required");
    engine.register(ENTITY_REID_SET_ACTION, {
      checkerRoles: ENTITY_REID_ROLES,
      execute: (tx, payload, request) => this.execute(tx, payload, request),
    });
    return this;
  }

  /**
   * Ask for `legalEntityId` to carry `reid` (`re_` or `lnd_` + ULID, as the Operations Hub assigned
   * it); a different ORG_OWNER or ORG_ADMIN approves (R3). Refused when it is already current.
   */
  async requestSet(
    ctx: KernelContext,
    d: { legalEntityId: string; reid: string; reason: string },
  ): Promise<{ requestId: string }> {
    assertManager(ctx);
    const approvals = this.o.approvals;
    if (!approvals) throw new RangeError("an approvals engine is required");
    const legalEntityId = entityId(d.legalEntityId);
    const lenderType = lenderTypeOf(d.reid);
    const reason = d.reason.trim();
    if (reason.length < 5 || reason.length > 500)
      throw new RangeError("a reason of 5 to 500 characters");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const current = await this.check(tx, tenantOf(tx), legalEntityId, d.reid);
        const after = { legal_entity_id: legalEntityId, reid: d.reid, lender_type: lenderType };
        const { id } = await approvals.request(tx, {
          action: ENTITY_REID_SET_ACTION,
          riskClass: "R3",
          payload: { ...after, reason },
          payloadDataClass: "INTERNAL",
          summary: `Set the ecosystem id of ${legalEntityId} to ${d.reid}`,
          diff: { before: current ? { reid: current.reid } : null, after },
        });
        await this.o.audit.record(tx, {
          action: "tenancy.entity_reid.request",
          resourceType: "approval_request",
          resourceId: id,
          before: current ? { reid: current.reid } : null,
          after,
        });
        return { requestId: id };
      },
      { action: "tenancy.entity_reid.request" },
    );
  }

  /** The entity's current id, or null when none is set. */
  async of(ctx: KernelContext, legalEntityId: string): Promise<EntityEcosystemId | null> {
    const id = entityId(legalEntityId);
    return this.o.kernel.read(ctx, (tx) => this.ofIn(tx, id));
  }

  /** The value for a CloudEvent's `reid`, or null when the entity has none yet. */
  async reidOf(ctx: KernelContext, legalEntityId: string): Promise<string | null> {
    return (await this.of(ctx, legalEntityId))?.reid ?? null;
  }

  /** The current id in the caller's transaction (an event producer's outbox write). */
  async ofIn(tx: Tx, legalEntityId: string): Promise<EntityEcosystemId | null> {
    const r = await tx.query<Row>(
      `select ${COLUMNS} from tenancy.entity_ecosystem_id
        where tenant_id = $1 and legal_entity_id = $2 and superseded_at is null`,
      [tenantOf(tx), entityId(legalEntityId)],
    );
    return r.rows[0] ? toId(r.rows[0]) : null;
  }

  /** Every entity's current id, or with `history` every id ever set, oldest first. */
  async all(ctx: KernelContext, opts: { history?: boolean } = {}): Promise<EntityEcosystemId[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<Row>(
        `select ${COLUMNS} from tenancy.entity_ecosystem_id
          where tenant_id = $1 ${opts.history ? "" : "and superseded_at is null"}
          order by legal_entity_id, seq`,
        [ctx.tenantId],
      );
      return r.rows.map(toId);
    });
  }

  /** The entity exists in the tenant and `reid` is not already current there; the current id. */
  private async check(
    tx: Tx,
    tenantId: string,
    legalEntityId: string,
    reid: string,
  ): Promise<EntityEcosystemId | null> {
    const entity = await tx.query(
      "select 1 from tenancy.legal_entity where tenant_id = $1 and id = $2 and deleted_at is null",
      [tenantId, legalEntityId],
    );
    if (!entity.rows.length) throw new NotFoundError("legal entity");
    const r = await tx.query<Row>(
      `select ${COLUMNS} from tenancy.entity_ecosystem_id
        where tenant_id = $1 and legal_entity_id = $2 and superseded_at is null`,
      [tenantId, legalEntityId],
    );
    const current = r.rows[0] ? toId(r.rows[0]) : null;
    if (current?.reid === reid) throw new ConflictError("the entity already carries that id");
    const other = await tx.query(
      `select 1 from tenancy.entity_ecosystem_id
        where tenant_id = $1 and ecosystem_id = $2 and superseded_at is null`,
      [tenantId, reid],
    );
    if (other.rows.length) throw new ConflictError("another entity of the tenant carries that id");
    return current;
  }

  private async execute(
    tx: Tx,
    payload: Record<string, unknown>,
    request: ApprovalRecord,
  ): Promise<void> {
    // The request's tenant, whoever decided it.
    const tenantId = request.tenantId;
    const legalEntityId = entityId(String(payload.legal_entity_id));
    const reid = String(payload.reid);
    const lenderType = lenderTypeOf(reid);
    const current = await this.check(tx, tenantId, legalEntityId, reid);
    const checkers = await tx.query<{ checker_id: string }>(
      `select checker_id from tenancy.approval_decision
        where request_id = $1 and decision = 'approve' order by decided_at desc`,
      [request.id],
    );
    const approvedBy = checkers.rows[0]?.checker_id;
    if (!approvedBy) throw new ConflictError("the request has no approving checker");
    const seq = await tx.query<{ n: number }>(
      `select coalesce(max(seq), 0)::int + 1 as n from tenancy.entity_ecosystem_id
        where tenant_id = $1 and legal_entity_id = $2`,
      [tenantId, legalEntityId],
    );
    if (current)
      await tx.query(
        `update tenancy.entity_ecosystem_id set superseded_at = now()
          where tenant_id = $1 and legal_entity_id = $2 and superseded_at is null`,
        [tenantId, legalEntityId],
      );
    await tx.query(
      `insert into tenancy.entity_ecosystem_id
         (tenant_id, legal_entity_id, seq, ecosystem_id, lender_type, request_id, maker_id, approved_by)
       values ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        tenantId,
        legalEntityId,
        seq.rows[0]?.n ?? 1,
        reid,
        lenderType,
        request.id,
        request.makerId,
        approvedBy,
      ],
    );
    await this.o.audit.record(tx, {
      action: "tenancy.entity_reid.set",
      resourceType: "legal_entity",
      resourceId: legalEntityId,
      before: current ? { reid: current.reid, lender_type: current.lenderType } : null,
      after: { reid, lender_type: lenderType },
    });
  }
}
