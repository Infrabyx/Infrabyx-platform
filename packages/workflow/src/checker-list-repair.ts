// A tenant's list of checkers for settings that blocks its own repair (OWNER-QUESTIONS #360; R1-D-660):
// nobody can approve with it, and so nobody can approve its correction either. Two people of the
// platform remove it on the organisation's written request:
//   request  a PLT_SUPER_ADMIN asks for the removal, with the reference of that request.
//   decide   a different PLT_SECURITY_OFFICER approves or rejects. An approval removes the list and
//            tells the organisation's owners, in one transaction.
// Only this list, only its removal, and only while it is unusable; the platform never sets one. The
// request is the organisation's own record, so its people can see it, and an owner can cancel it.
import { IpbError } from "@infrabyx/contracts/errors";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import type {
  AuditSink,
  CheckerListProblem,
  HumanQueue,
  KernelContext,
  MutationKernel,
  Tx,
} from "@infrabyx/contracts/kernel";
import type { SettingsService } from "@infrabyx/config/settings";
import { ConflictError, NotFoundError, type ApprovalsEngine } from "@infrabyx/tenancy";

export const CHECKER_LIST_REMOVE_ACTION = "settings.checker_list.remove";
export const CHECKER_LIST_REQUEST_ACTION = "settings.checker_list.remove_request";
const SEGMENT = "settings_setting_change";
const KEY = `mc.checker_roles.${SEGMENT}`;
const MAKER = "PLT_SUPER_ADMIN";
const CHECKER = "PLT_SECURITY_OFFICER";

export interface CheckerListRepairOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  approvals: ApprovalsEngine;
  settings: Pick<SettingsService, "unusableCheckerList" | "scheduleApproved">;
  /** Raises the owners' task (`InboxService`). */
  inbox: HumanQueue;
  /** The organisation's page of approval rules, a path in the product's app. */
  deepLink: string;
  /** The product's own notice to the owners (mail, say), in the same transaction and tenant. */
  onRemoved?: (tx: Tx, removed: { requestId: string; reference: string }) => Promise<void>;
}

export class CheckerListRepair {
  constructor(private readonly o: CheckerListRepairOptions) {
    o.approvals.register(CHECKER_LIST_REMOVE_ACTION, {
      checkerRoles: [CHECKER],
      platformCheckerRoles: [CHECKER],
      peopleOnly: true,
      execute: (tx, payload, request) => this.remove(tx, payload, request.makerId, request.id),
    });
  }

  /** One of the platform's people with this role, in person, from the platform tenant. */
  private operator(caller: KernelContext, role: string): void {
    if (
      caller.scope !== "platform" ||
      caller.tenantId !== PLATFORM_TENANT_ID ||
      caller.principal.type !== "user" ||
      caller.act ||
      caller.breakGlassGrantId ||
      caller.elevationGrantId ||
      !caller.principal.roles.includes(role)
    )
      throw new IpbError("IPB-SEC-005", { detail: `only ${role}, in person, from the platform` });
  }

  /** The same person in the organisation. */
  private inTenant(c: KernelContext, tenantId: string): KernelContext {
    if (typeof tenantId !== "string" || !tenantId || tenantId === PLATFORM_TENANT_ID)
      throw new RangeError("the organisation's tenant id is needed");
    return {
      tenantId,
      principal: c.principal,
      scope: "platform",
      ...(c.traceId ? { traceId: c.traceId } : {}),
      ...(c.ip ? { ip: c.ip } : {}),
      ...(c.userAgent ? { userAgent: c.userAgent } : {}),
    };
  }

  /** What is wrong with the organisation's list, or null while somebody can approve with it. */
  async problem(caller: KernelContext, tenantId: string): Promise<CheckerListProblem | null> {
    this.operator(caller, caller.principal.roles.includes(MAKER) ? MAKER : CHECKER);
    return this.o.kernel.read(this.inTenant(caller, tenantId), (tx) =>
      this.o.settings.unusableCheckerList(tx, SEGMENT),
    );
  }

  /** `reference`: where the organisation's written request is filed. No personal data. */
  async request(
    caller: KernelContext,
    input: { tenantId: string; reference: string },
  ): Promise<{ requestId: string }> {
    this.operator(caller, MAKER);
    const reference = typeof input.reference === "string" ? input.reference.trim() : "";
    if (reference.length < 3 || reference.length > 200 || /\p{Cc}/u.test(reference))
      throw new RangeError("the reference of the organisation's request has 3 to 200 characters");
    return this.o.kernel.mutate(
      this.inTenant(caller, input.tenantId),
      async (tx) => {
        await this.unusable(tx);
        const { id } = await this.o.approvals.request(tx, {
          action: CHECKER_LIST_REMOVE_ACTION,
          riskClass: "R3",
          // The settings guard compares the first four with what is removed (config/0015).
          payload: { key: KEY, tier: "TENANT", scopeId: tx.ctx.tenantId, value: null, reference },
          payloadDataClass: "INTERNAL",
          summary: "Remove the list of checkers for settings, with which nobody can approve",
        });
        await this.o.audit.record(tx, {
          action: CHECKER_LIST_REQUEST_ACTION,
          resourceType: "setting",
          resourceId: KEY,
          after: { approval_id: id, reference },
        });
        return { requestId: id };
      },
      { action: CHECKER_LIST_REQUEST_ACTION },
    );
  }

  /** The second person's decision. The one who asked is refused (`IPB-SEC-007`). */
  async decide(
    caller: KernelContext,
    input: { tenantId: string; requestId: string },
    decision: "approve" | "reject",
    reason?: string,
  ): Promise<{ removed: boolean }> {
    this.operator(caller, CHECKER);
    const ctx = this.inTenant(caller, input.tenantId);
    if ((await this.o.approvals.get(ctx, input.requestId)).action !== CHECKER_LIST_REMOVE_ACTION)
      throw new NotFoundError(`removal ${input.requestId}`);
    const r = await this.o.approvals.decide(ctx, input.requestId, decision, reason);
    return { removed: r.state === "executed" };
  }

  private async unusable(tx: Tx): Promise<void> {
    if (!(await this.o.settings.unusableCheckerList(tx, SEGMENT)))
      throw new ConflictError("the organisation's list can be used, or there is none");
  }

  /** The approval's executor, however the approval was given: the same checks once more. */
  private async remove(
    tx: Tx,
    p: Record<string, unknown>,
    makerId: string,
    requestId: string,
  ): Promise<void> {
    const { principal, scope, tenantId } = tx.ctx;
    if (scope !== "platform" || !principal.roles.includes(CHECKER))
      throw new IpbError("IPB-SEC-005", { detail: `only ${CHECKER}, from the platform` });
    if (p.key !== KEY || p.tier !== "TENANT" || p.scopeId !== tenantId || p.value !== null)
      throw new ConflictError("the request is not the removal of this organisation's list");
    await this.assertAnotherPerson(tx.ctx, makerId, requestId);
    await this.unusable(tx);
    const r = await this.o.settings.scheduleApproved(
      tx,
      { key: KEY, tier: "TENANT", scopeId: tenantId, value: null },
      requestId,
    );
    if (r.status !== "applied") throw new ConflictError("the list was not removed");
    await this.o.inbox.raise(tx, {
      type: "task",
      productModule: "settings",
      recordRef: requestId,
      title:
        "The platform removed your list of checkers for settings, because nobody could approve with it. Check who may approve settings now",
      assignee: { kind: "role", id: "ORG_OWNER" },
      severity: "warning",
      actionHint: "review",
      deepLink: this.o.deepLink,
      helpKey: "hlp.approvals.checker_list",
    });
    await this.o.onRemoved?.(tx, { requestId, reference: String(p.reference) });
  }

  /** The user's id and the subject of the sign-in are one person: the platform's table says so. */
  private async assertAnotherPerson(
    ctx: KernelContext,
    makerId: string,
    requestId: string,
  ): Promise<void> {
    const { id, subject } = ctx.principal;
    const mine = [id, ...(subject ? [subject] : [])];
    const same =
      mine.includes(makerId) ||
      (await this.o.kernel.read(
        { ...ctx, tenantId: PLATFORM_TENANT_ID },
        async (at) =>
          (
            await at.query(
              `select 1 from tenancy."user" where $1 in (id, idp_subject)
                  and (id = any($2::text[]) or idp_subject = any($2::text[]))`,
              [makerId, mine],
            )
          ).rows.length > 0,
      ));
    if (same) throw new IpbError("IPB-SEC-007", { meta: { request_id: requestId } });
  }
}
