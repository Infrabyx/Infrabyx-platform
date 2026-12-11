// Named tenant functions (Finbyx PR-FBX-20; IPB-02-33; R1-D-39). A regulated tenant names the
// people who hold statutory functions: the CRO vets a product, the CCO approves it, the compliance
// officer acts in their own right; a product registers more (`FN:PRINCIPAL_OFFICER`, …).
//
// * `requestAssign` raises an R3 `tenancy.function.assign` request through the tenant's approvals
//   engine; its executor (registered by `register(engine)`) writes the assignment, refusing when the
//   assignee approved it. ORG_OWNER and ORG_ADMIN check it; the engine keeps maker ≠ checker.
// * `revoke` ends an assignment at once (ORG_OWNER or ORG_ADMIN), with a reason, ledgered.
// * `withFunctions(ctx)` returns the context with the person's active functions added to its roles,
//   so `mc.checker_roles.<action>` (`FN:` entries) and an action's `checkerFunctions` can test them.
//
// A function's policy (Finbyx PR-FBX-31; R1-D-46) can make it held per legal entity (an entity
// reference and the product's officer-register row), by one person at a time for the tenant or
// entity (a unique index, 0014), and ended only through an approved R3 `tenancy.function.revoke`
// request. Without a policy a function behaves as in R1-D-39. A policy may also declare the
// attributes an assignment can carry (Finbyx PR-FBX-82; R1-D-421), for example HEAD for the
// ALCO's head, each optionally unique per tenant or entity (the partial unique index of 0036).
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { FUNCTION_ROLE_REGEX, PLATFORM_FUNCTIONS } from "@infrabyx/contracts/roles";
import { newId } from "@infrabyx/crypto";
import type { ApprovalRecord, ApprovalsEngine } from "./approvals/engine.js";
import { ConflictError, NotFoundError } from "./errors.js";

export const FUNCTION_ASSIGN_ACTION = "tenancy.function.assign";
export const FUNCTION_REVOKE_ACTION = "tenancy.function.revoke";
const MANAGERS = ["ORG_OWNER", "ORG_ADMIN"];
const REF = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
const REGISTER_REF = /^[A-Za-z0-9][A-Za-z0-9_.:/-]{0,127}$/;
const ATTRIBUTE = /^[A-Z][A-Z0-9_]{0,31}$/;

/** How a function is held and ended (PR-FBX-31; R1-D-46). Every flag defaults to false. */
export interface FunctionPolicy {
  /** Held for one legal entity: an assignment names `entityRef`, and counts only in that entity. */
  perEntity?: boolean;
  /** At most one active holder per tenant (or per entity when `perEntity`). */
  singleHolder?: boolean;
  /** Ended only by an approved `tenancy.function.revoke` request, never at once. */
  checkedRevocation?: boolean;
  /** An assignment must name the product's officer-register row (`registerRef`). */
  registerRequired?: boolean;
  /**
   * The attributes an assignment may carry (PR-FBX-82), by name (`^[A-Z][A-Z0-9_]{0,31}$`). A
   * `unique` one is carried by at most one active holder per tenant (or per entity when
   * `perEntity`). An attribute the policy does not declare is refused.
   */
  attributes?: Readonly<Record<string, { unique?: boolean }>>;
}

/** The officer policy Finbyx asked for (PR-FBX-31): per entity, one holder, checked both ways. */
export const OFFICER_POLICY: Readonly<FunctionPolicy> = Object.freeze({
  perEntity: true,
  singleHolder: true,
  checkedRevocation: true,
  registerRequired: true,
});

/**
 * The policies the platform gives its officer functions when the product passes none for them
 * (PR-FBX-77; R1-D-413). The first three platform functions have no default, as before.
 */
export const DEFAULT_FUNCTION_POLICIES: Readonly<Record<string, Readonly<FunctionPolicy>>> =
  Object.freeze({
    "FN:WHOLE_TIME_DIRECTOR": OFFICER_POLICY,
    "FN:MD_CEO": OFFICER_POLICY,
  });

/**
 * A product's approved maker-checker request, for `assignIn` and `revokeIn` (PR-FBX-78): its
 * reference (stored as the assignment's request id), its maker and the checker who approved it.
 */
export interface ProductApproval {
  requestRef: string;
  makerId: string;
  approvedBy: string;
}

export interface FunctionAssignment {
  id: string;
  userId: string;
  function: string;
  /** The legal entity it is held for; null when tenant-wide. */
  entityRef: string | null;
  /** The product's officer-register row. */
  registerRef: string | null;
  singleHolder: boolean;
  /** The declared attribute it carries (PR-FBX-82), or null. */
  attribute: string | null;
  requestId: string;
  makerId: string;
  approvedBy: string;
  assignedAt: string;
  revokedAt: string | null;
}

interface Row {
  id: string;
  user_id: string;
  function: string;
  entity_ref: string | null;
  register_ref: string | null;
  single_holder: boolean;
  attribute: string | null;
  request_id: string;
  maker_id: string;
  approved_by: string;
  assigned_at: Date;
  revoked_at: Date | null;
}

const COLUMNS =
  "id, user_id, function, entity_ref, register_ref, single_holder, attribute, request_id, maker_id, approved_by, assigned_at, revoked_at";

const toAssignment = (r: Row): FunctionAssignment => ({
  id: r.id,
  userId: r.user_id,
  function: r.function,
  entityRef: r.entity_ref,
  registerRef: r.register_ref,
  singleHolder: r.single_holder,
  attribute: r.attribute,
  requestId: r.request_id,
  makerId: r.maker_id,
  approvedBy: r.approved_by,
  assignedAt: r.assigned_at.toISOString(),
  revokedAt: r.revoked_at ? r.revoked_at.toISOString() : null,
});

function assertManager(ctx: KernelContext, what: string): void {
  if (ctx.scope === "platform" || ctx.principal.type !== "user")
    throw new IpbError("IPB-SEC-005", { detail: `${what} is done in the tenant by a named user` });
  if (!ctx.principal.roles.some((r) => MANAGERS.includes(r)))
    throw new IpbError("IPB-UX-011", { detail: `needs one of ${MANAGERS.join(", ")}` });
}

export class TenantFunctions {
  private readonly known: ReadonlySet<string>;
  private readonly policies: ReadonlyMap<string, FunctionPolicy>;

  constructor(
    private readonly o: {
      kernel: MutationKernel;
      audit: AuditSink;
      approvals: ApprovalsEngine;
      /** The product's own functions, `FN:<CODE>`; the platform's three are always known. */
      functions?: readonly string[];
      /** Policies by function, for the platform's three or the product's own (PR-FBX-31). */
      policies?: Readonly<Record<string, FunctionPolicy>>;
    },
  ) {
    for (const f of o.functions ?? [])
      if (!FUNCTION_ROLE_REGEX.test(f)) throw new RangeError(`function ${f} must match FN:<CODE>`);
    this.known = new Set([...PLATFORM_FUNCTIONS, ...(o.functions ?? [])]);
    const policies = new Map<string, FunctionPolicy>();
    for (const [f, p] of Object.entries(DEFAULT_FUNCTION_POLICIES)) policies.set(f, { ...p });
    for (const [f, p] of Object.entries(o.policies ?? {})) {
      if (!this.known.has(f)) throw new RangeError(`policy for unknown function ${f}`);
      for (const a of Object.keys(p.attributes ?? {}))
        if (!ATTRIBUTE.test(a))
          throw new RangeError(`attribute ${a} of ${f} must match ${ATTRIBUTE}`);
      policies.set(f, { ...p });
    }
    this.policies = policies;
  }

  /** The policy of a function (all flags false when none was given). */
  policyOf(fn: string): FunctionPolicy {
    return this.policies.get(fn) ?? {};
  }

  /** The functions a tenant may assign. */
  list(): string[] {
    return [...this.known];
  }

  /** Register the assignment's checker roles and executor on the tenant's approvals engine. */
  register(engine: ApprovalsEngine = this.o.approvals): this {
    engine.register(FUNCTION_ASSIGN_ACTION, {
      checkerRoles: MANAGERS,
      execute: (tx, payload, request) => this.executeAssign(tx, payload, request),
    });
    engine.register(FUNCTION_REVOKE_ACTION, {
      checkerRoles: MANAGERS,
      execute: (tx, payload, request) => this.executeRevoke(tx, payload, request),
    });
    return this;
  }

  /** Ask for `userId` to hold `fn`; a different ORG_OWNER or ORG_ADMIN approves (R3). */
  async requestAssign(
    ctx: KernelContext,
    d: {
      userId: string;
      function: string;
      reason: string;
      /** The legal entity, for a `perEntity` function (required there, refused elsewhere). */
      entityRef?: string;
      /** The product's officer-register row (required by `registerRequired`). */
      registerRef?: string;
      /** An attribute the function's policy declares (PR-FBX-82). */
      attribute?: string;
    },
  ): Promise<{ requestId: string }> {
    assertManager(ctx, "assigning a function");
    if (!this.known.has(d.function)) throw new RangeError(`unknown function ${d.function}`);
    if (d.reason.trim().length < 5) throw new RangeError("a reason of at least 5 characters");
    const policy = this.policyOf(d.function);
    const entityRef = this.checkEntity(policy, d.function, d.entityRef);
    const registerRef = checkRegister(policy, d.function, d.registerRef);
    const attr = checkAttribute(policy, d.function, d.attribute);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const member = await tx.query(
          "select 1 from tenancy.membership where tenant_id = $1 and user_id = $2",
          [ctx.tenantId, d.userId],
        );
        if (!member.rows.length) throw new NotFoundError("member");
        await this.checkFree(tx, ctx.tenantId, d.userId, d.function, policy, entityRef, attr);
        const target = {
          user_id: d.userId,
          function: d.function,
          entity_ref: entityRef,
          ...(attr.attribute ? { attribute: attr.attribute } : {}),
        };
        const { id } = await this.o.approvals.request(tx, {
          action: FUNCTION_ASSIGN_ACTION,
          riskClass: "R3",
          payload: { ...target, register_ref: registerRef, reason: d.reason.trim() },
          payloadDataClass: "INTERNAL",
          summary: `Assign ${d.function}${attr.attribute ? ` (${attr.attribute})` : ""} to ${d.userId}${entityRef ? ` for ${entityRef}` : ""}`,
          diff: { before: null, after: target },
        });
        await this.o.audit.record(tx, {
          action: "tenancy.function.request",
          resourceType: "approval_request",
          resourceId: id,
          after: target,
        });
        return { requestId: id };
      },
      { action: "tenancy.function.request" },
    );
  }

  private async executeAssign(
    tx: Tx,
    payload: Record<string, unknown>,
    request: ApprovalRecord,
  ): Promise<void> {
    const userId = String(payload.user_id);
    const fn = String(payload.function);
    if (!this.known.has(fn)) throw new RangeError(`unknown function ${fn}`);
    // The policy in force when the request is executed decides (it may have been tightened since).
    const policy = this.policyOf(fn);
    const entityRef = this.checkEntity(
      policy,
      fn,
      typeof payload.entity_ref === "string" ? payload.entity_ref : undefined,
    );
    const registerRef = checkRegister(
      policy,
      fn,
      typeof payload.register_ref === "string" ? payload.register_ref : undefined,
    );
    const attr = checkAttribute(
      policy,
      fn,
      typeof payload.attribute === "string" ? payload.attribute : undefined,
    );
    const checkers = await tx.query<{ checker_id: string }>(
      `select checker_id from tenancy.approval_decision
        where request_id = $1 and decision = 'approve' order by decided_at desc`,
      [request.id],
    );
    const ids = checkers.rows.map((r) => r.checker_id);
    if (ids.includes(userId))
      throw new IpbError("IPB-SEC-006", {
        detail: "a person cannot approve their own assignment to a function",
      });
    const approvedBy = ids[0];
    if (!approvedBy) throw new ConflictError("the request has no approving checker");
    await this.insert(tx, request.tenantId, {
      userId,
      fn,
      policy,
      entityRef,
      registerRef,
      attr,
      reason: String(payload.reason),
      requestId: request.id,
      makerId: request.makerId,
      approvedBy,
      assignedAt: null,
      via: null,
    });
  }

  /**
   * Assign a function inside a product's own approved maker-checker executor (PR-FBX-78;
   * R1-D-413), in its transaction: the same checks and ledger entries as an approved
   * `tenancy.function.assign` request. The approver is neither the maker nor the assignee.
   * `assignedAt` backfills a past designation (never in the future).
   *
   * Call it only from an executor of an approved request: the platform cannot see the
   * product's approval, so a call outside one bypasses the product's maker-checker.
   */
  async assignIn(
    tx: Tx,
    d: {
      userId: string;
      function: string;
      reason: string;
      entityRef?: string;
      registerRef?: string;
      /** An attribute the function's policy declares (PR-FBX-82). */
      attribute?: string;
      approval: ProductApproval;
      assignedAt?: Date;
    },
  ): Promise<{ assignmentId: string }> {
    const tenantId = tenantOf(tx);
    if (!this.known.has(d.function)) throw new RangeError(`unknown function ${d.function}`);
    if (d.reason.trim().length < 5) throw new RangeError("a reason of at least 5 characters");
    const a = checkApproval(d.approval);
    if (a.approvedBy === a.makerId || a.approvedBy === d.userId)
      throw new IpbError("IPB-SEC-006", {
        detail: "the approver is neither the maker nor the person assigned",
      });
    const policy = this.policyOf(d.function);
    const entityRef = this.checkEntity(policy, d.function, d.entityRef);
    const registerRef = checkRegister(policy, d.function, d.registerRef);
    const attr = checkAttribute(policy, d.function, d.attribute);
    const member = await tx.query(
      "select 1 from tenancy.membership where tenant_id = $1 and user_id = $2",
      [tenantId, d.userId],
    );
    if (!member.rows.length) throw new NotFoundError("member");
    const assignmentId = await this.insert(tx, tenantId, {
      userId: d.userId,
      fn: d.function,
      policy,
      entityRef,
      registerRef,
      attr,
      reason: d.reason.trim(),
      requestId: a.requestRef,
      makerId: a.makerId,
      approvedBy: a.approvedBy,
      assignedAt: pastOrNow(d.assignedAt, "assignedAt"),
      via: "product",
    });
    return { assignmentId };
  }

  /**
   * End an assignment inside a product's own approved executor (PR-FBX-78; R1-D-413), any
   * policy's (the product's request is the check). `revokedAt` backfills a past end: not in
   * the future, not before the assignment began. Call it only from an approved executor.
   */
  async revokeIn(
    tx: Tx,
    assignmentId: string,
    d: { reason: string; approval: Omit<ProductApproval, "makerId">; revokedAt?: Date },
  ): Promise<void> {
    if (d.reason.trim().length < 5) throw new RangeError("a reason of at least 5 characters");
    const a = checkApproval({ ...d.approval, makerId: "-" });
    const cur = await this.active(tx, assignmentId);
    const at = pastOrNow(d.revokedAt, "revokedAt");
    if (at && at < new Date(cur.assigned_at))
      throw new RangeError("revokedAt is before the assignment began");
    await this.end(tx, cur, a.approvedBy, d.reason.trim(), a.requestRef, at, "product");
  }

  private async insert(
    tx: Tx,
    tenantId: string,
    r: {
      userId: string;
      fn: string;
      policy: FunctionPolicy;
      entityRef: string | null;
      registerRef: string | null;
      attr: Attr;
      reason: string;
      requestId: string;
      makerId: string;
      approvedBy: string;
      assignedAt: Date | null;
      via: "product" | null;
    },
  ): Promise<string> {
    await this.checkFree(tx, tenantId, r.userId, r.fn, r.policy, r.entityRef, r.attr);
    const id = newId("fna");
    await tx.query(
      `insert into tenancy.function_assignment
         (id, tenant_id, user_id, function, request_id, maker_id, approved_by, reason,
          entity_ref, register_ref, single_holder, attribute, attribute_unique, assigned_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13,
               coalesce($14::timestamptz, now()))`,
      [
        id,
        tenantId,
        r.userId,
        r.fn,
        r.requestId,
        r.makerId,
        r.approvedBy,
        r.reason,
        r.entityRef,
        r.registerRef,
        r.policy.singleHolder === true,
        r.attr.attribute,
        r.attr.unique,
        r.assignedAt,
      ],
    );
    await this.o.audit.record(tx, {
      action: "tenancy.function.assign",
      resourceType: "function_assignment",
      resourceId: id,
      after: {
        user_id: r.userId,
        function: r.fn,
        entity_ref: r.entityRef,
        register_ref: r.registerRef,
        ...(r.attr.attribute ? { attribute: r.attr.attribute } : {}),
        request_id: r.requestId,
        approved_by: r.approvedBy,
        ...(r.via ? { via: r.via } : {}),
        ...(r.assignedAt ? { assigned_at: r.assignedAt.toISOString() } : {}),
      },
    });
    return id;
  }

  /** A `perEntity` function names a valid entity; any other names none. */
  private checkEntity(policy: FunctionPolicy, fn: string, entityRef?: string): string | null {
    if (!policy.perEntity) {
      if (entityRef !== undefined)
        throw new RangeError(`${fn} is held tenant-wide, not per entity`);
      return null;
    }
    if (!entityRef || !REF.test(entityRef))
      throw new RangeError(`${fn} is held per legal entity: name the entity`);
    return entityRef;
  }

  /**
   * The person does not hold it already, the entity is theirs, a single holder is free, and a
   * unique attribute is not carried by another active holder.
   */
  private async checkFree(
    tx: Tx,
    tenantId: string,
    userId: string,
    fn: string,
    policy: FunctionPolicy,
    entityRef: string | null,
    attr: Attr = NO_ATTRIBUTE,
  ): Promise<void> {
    if (entityRef !== null) {
      const m = await tx.query<{ entity_ids: string[] }>(
        "select entity_ids from tenancy.membership where tenant_id = $1 and user_id = $2",
        [tenantId, userId],
      );
      const ids = m.rows[0]?.entity_ids ?? [];
      if (ids.length && !ids.includes(entityRef))
        throw new ConflictError("the person is not a member of that entity");
    }
    const held = await tx.query(
      `select 1 from tenancy.function_assignment
        where tenant_id = $1 and user_id = $2 and function = $3
          and coalesce(entity_ref, '') = $4 and revoked_at is null`,
      [tenantId, userId, fn, entityRef ?? ""],
    );
    if (held.rows.length)
      throw new ConflictError(
        `the person already holds this function${entityRef ? ` for ${entityRef}` : ""}`,
      );
    if (policy.singleHolder) {
      const taken = await tx.query(
        `select 1 from tenancy.function_assignment
          where tenant_id = $1 and function = $2 and coalesce(entity_ref, '') = $3
            and revoked_at is null and single_holder`,
        [tenantId, fn, entityRef ?? ""],
      );
      if (taken.rows.length)
        throw new ConflictError(
          `${fn} already has a holder${entityRef ? ` for ${entityRef}` : ""}; end that assignment first`,
        );
    }
    if (attr.attribute && attr.unique) {
      const taken = await tx.query(
        `select 1 from tenancy.function_assignment
          where tenant_id = $1 and function = $2 and coalesce(entity_ref, '') = $3
            and attribute = $4 and revoked_at is null and attribute_unique`,
        [tenantId, fn, entityRef ?? "", attr.attribute],
      );
      if (taken.rows.length)
        throw new ConflictError(
          `${fn} already has a ${attr.attribute}${entityRef ? ` for ${entityRef}` : ""}; end that assignment first`,
        );
    }
  }

  /**
   * End an assignment at once (ORG_OWNER or ORG_ADMIN), with a reason. A function with
   * `checkedRevocation` is refused here and ended through `requestRevoke`.
   */
  async revoke(ctx: KernelContext, assignmentId: string, reason: string): Promise<void> {
    assertManager(ctx, "revoking a function");
    if (reason.trim().length < 5) throw new RangeError("a reason of at least 5 characters");
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const cur = await this.active(tx, assignmentId);
        if (this.policyOf(cur.function).checkedRevocation)
          throw new IpbError("IPB-SEC-006", {
            detail: `${cur.function} is ended through an approved request (requestRevoke)`,
          });
        await this.end(tx, cur, ctx.principal.id, reason.trim(), null);
      },
      { action: "tenancy.function.revoke" },
    );
  }

  /** Ask to end an assignment; a different ORG_OWNER or ORG_ADMIN approves (R3). */
  async requestRevoke(
    ctx: KernelContext,
    assignmentId: string,
    reason: string,
  ): Promise<{ requestId: string }> {
    assertManager(ctx, "ending a function");
    if (reason.trim().length < 5) throw new RangeError("a reason of at least 5 characters");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const cur = await this.active(tx, assignmentId);
        const target = {
          assignment_id: cur.id,
          user_id: cur.user_id,
          function: cur.function,
          entity_ref: cur.entity_ref,
        };
        const { id } = await this.o.approvals.request(tx, {
          action: FUNCTION_REVOKE_ACTION,
          riskClass: "R3",
          payload: { ...target, reason: reason.trim() },
          payloadDataClass: "INTERNAL",
          summary: `End ${cur.function} of ${cur.user_id}${cur.entity_ref ? ` for ${cur.entity_ref}` : ""}`,
          diff: { before: { ...target, revoked: false }, after: { ...target, revoked: true } },
        });
        await this.o.audit.record(tx, {
          action: "tenancy.function.revoke_request",
          resourceType: "approval_request",
          resourceId: id,
          after: target,
        });
        return { requestId: id };
      },
      { action: "tenancy.function.revoke_request" },
    );
  }

  private async executeRevoke(
    tx: Tx,
    payload: Record<string, unknown>,
    request: ApprovalRecord,
  ): Promise<void> {
    const cur = await this.active(tx, String(payload.assignment_id));
    const checkers = await tx.query<{ checker_id: string }>(
      `select checker_id from tenancy.approval_decision
        where request_id = $1 and decision = 'approve' order by decided_at desc`,
      [request.id],
    );
    const approvedBy = checkers.rows[0]?.checker_id;
    if (!approvedBy) throw new ConflictError("the request has no approving checker");
    await this.end(tx, cur, approvedBy, String(payload.reason), request.id);
  }

  private async active(tx: Tx, assignmentId: string): Promise<Row> {
    const r = await tx.query<Row>(
      `select ${COLUMNS} from tenancy.function_assignment
        where id = $1 and tenant_id = $2 and revoked_at is null`,
      [assignmentId, tx.ctx.tenantId],
    );
    const row = r.rows[0];
    if (!row) throw new NotFoundError("active function assignment");
    return row;
  }

  private async end(
    tx: Tx,
    cur: Row,
    by: string,
    reason: string,
    requestId: string | null,
    at: Date | null = null,
    via: "product" | null = null,
  ): Promise<void> {
    const r = await tx.query(
      `update tenancy.function_assignment
          set revoked_at = coalesce($5::timestamptz, now()), revoked_by = $2, revoke_reason = $3,
              revoke_request_id = $4
        where id = $1 and revoked_at is null`,
      [cur.id, by, reason, requestId, at],
    );
    if (!r.rowCount) throw new NotFoundError("active function assignment");
    await this.o.audit.record(tx, {
      action: "tenancy.function.revoke",
      resourceType: "function_assignment",
      resourceId: cur.id,
      before: { revoked: false },
      after: {
        revoked: true,
        user_id: cur.user_id,
        function: cur.function,
        entity_ref: cur.entity_ref,
        request_id: requestId,
        ...(via ? { via } : {}),
        ...(at ? { revoked_at: at.toISOString() } : {}),
      },
    });
  }

  /** The tenant's assignments, active only unless `all`. */
  async assignments(
    ctx: KernelContext,
    opts: { all?: boolean } = {},
  ): Promise<FunctionAssignment[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<Row>(
        `select ${COLUMNS} from tenancy.function_assignment
          where tenant_id = $1 ${opts.all ? "" : "and revoked_at is null"}
          order by assigned_at, id`,
        [ctx.tenantId],
      );
      return r.rows.map(toAssignment);
    });
  }

  /**
   * The active holders of a function in the caller's transaction (PR-FBX-82), for one entity when
   * `entityRef` is given (a per-entity function), in the order they were assigned, each with its
   * attribute. For a product's executor or read model; `assignments` reads through the kernel.
   */
  async holdersIn(tx: Tx, fn: string, entityRef?: string): Promise<FunctionAssignment[]> {
    const tenantId = tenantOf(tx, "holdersIn");
    if (!this.known.has(fn)) throw new RangeError(`unknown function ${fn}`);
    if (entityRef !== undefined && !REF.test(entityRef))
      throw new RangeError("entityRef is not a valid reference");
    const r = await tx.query<Row>(
      `select ${COLUMNS} from tenancy.function_assignment
        where tenant_id = $1 and function = $2 and revoked_at is null
          ${entityRef === undefined ? "" : "and entity_ref = $3"}
        order by assigned_at, id`,
      entityRef === undefined ? [tenantId, fn] : [tenantId, fn, entityRef],
    );
    return r.rows.map(toAssignment);
  }

  /**
   * The active functions of the context's person in its tenant. A per-entity assignment counts
   * only when the context's `entityId` is its entity.
   */
  async functionsOf(ctx: KernelContext): Promise<string[]> {
    const held = await this.heldBy(ctx);
    const out = new Set<string>();
    for (const h of held)
      if (h.entityRef === null || h.entityRef === ctx.entityId) out.add(h.function);
    return [...out].sort();
  }

  /**
   * The AUTHZ attribute of the context's person (PR-FBX-31): each held function with the entities
   * it is held for, `"*"` for tenant-wide. Pass it as `principal.attr.functions`.
   */
  async authzAttributes(ctx: KernelContext): Promise<{ functions: Record<string, string[]> }> {
    const functions: Record<string, string[]> = {};
    for (const h of await this.heldBy(ctx)) (functions[h.function] ??= []).push(h.entityRef ?? "*");
    for (const k of Object.keys(functions)) functions[k] = [...new Set(functions[k])].sort();
    return { functions };
  }

  private async heldBy(
    ctx: KernelContext,
  ): Promise<Array<{ function: string; entityRef: string | null }>> {
    if (ctx.scope === "platform" || ctx.principal.type !== "user") return [];
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<{ function: string; entity_ref: string | null }>(
        `select function, entity_ref from tenancy.function_assignment
          where tenant_id = $1 and user_id = $2 and revoked_at is null order by function, entity_ref`,
        [ctx.tenantId, ctx.principal.id],
      );
      return r.rows
        .filter((x) => this.known.has(x.function))
        .map((x) => ({ function: x.function, entityRef: x.entity_ref }));
    });
  }

  /**
   * The context with the person's active functions added to its roles. Call it once per request
   * after the token is verified; `FN:` roles that came from anywhere else are removed first.
   */
  async withFunctions(ctx: KernelContext): Promise<KernelContext> {
    const fns = await this.functionsOf(ctx);
    const base = ctx.principal.roles.filter((r) => !FUNCTION_ROLE_REGEX.test(r));
    return { ...ctx, principal: { ...ctx.principal, roles: [...base, ...fns] } };
  }
}

type Attr = { attribute: string | null; unique: boolean };
const NO_ATTRIBUTE: Attr = Object.freeze({ attribute: null, unique: false }) as Attr;

/** An attribute the function's policy declares, with whether it is unique; none when not given. */
function checkAttribute(policy: FunctionPolicy, fn: string, attribute?: string): Attr {
  if (attribute === undefined || attribute === "") return NO_ATTRIBUTE;
  const declared = Object.hasOwn(policy.attributes ?? {}, attribute)
    ? policy.attributes?.[attribute]
    : undefined;
  if (!declared) throw new RangeError(`${fn} does not declare the attribute ${attribute}`);
  return { attribute, unique: declared.unique === true };
}

function checkRegister(policy: FunctionPolicy, fn: string, registerRef?: string): string | null {
  if (registerRef === undefined || registerRef === "") {
    if (policy.registerRequired) throw new RangeError(`${fn} needs the officer-register row`);
    return null;
  }
  if (!REGISTER_REF.test(registerRef)) throw new RangeError("registerRef is not a valid reference");
  return registerRef;
}

const REQUEST_REF = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,63}$/;
function checkApproval(a: ProductApproval): ProductApproval {
  if (!a || typeof a !== "object") throw new RangeError("the product's approval is required");
  if (typeof a.requestRef !== "string" || !REQUEST_REF.test(a.requestRef))
    throw new RangeError("approval.requestRef is not a valid reference");
  for (const k of ["makerId", "approvedBy"] as const)
    if (typeof a[k] !== "string" || a[k].trim() === "")
      throw new RangeError(`approval.${k} is required`);
  return a;
}

/** A backfill time: a valid date not in the future (null: now). */
function pastOrNow(at: Date | undefined, field: string): Date | null {
  if (at === undefined) return null;
  if (!(at instanceof Date) || Number.isNaN(at.getTime()))
    throw new RangeError(`${field} is not a date`);
  if (at.getTime() > Date.now()) throw new RangeError(`${field} is in the future`);
  return at;
}

/** The tenant of the caller's transaction (an executor's), never a platform context. */
function tenantOf(tx: Tx, what = "assignIn and revokeIn"): string {
  const t = tx.ctx?.tenantId;
  if (!t || tx.ctx.scope === "platform")
    throw new IpbError("IPB-UX-011", {
      detail: `${what}: only in a tenant's transaction`,
    });
  return t;
}
