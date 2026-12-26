// The way back for somebody who is alone in an organisation and lost every factor and the recovery
// code (OWNER-QUESTIONS #362; R1-D-661). Nobody there can confirm for them, so two people of the
// platform do, on the request the person made themselves with a fresh code:
//   check    a PLT_SUPER_ADMIN has checked who is asking, and records how and where that is filed,
//            with the code that the person reads from their own screen. A stranger who reads the
//            person's codes can cancel their request and make another one; that one has another code.
//   confirm  a different PLT_SECURITY_OFFICER confirms. The person is told at every address, and the
//            wait of 72 hours begins.
//   stop     one of them ends it, at any time before it is finished.
// The person finishes it on the device that asked (`finishFactorReset`), and a factor shown meanwhile
// ends it. The platform's people never see or set a factor. PostgreSQL holds the two people, their
// roles and the 72 hours (`connectors/0026`).
import {
  CUSTOMER_FACTOR_CHECK_METHODS,
  type CustomerFactorCheckMethod,
  type CustomerFactorDeskRequest,
} from "@infrabyx/contracts";
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { sha256Hex } from "@infrabyx/crypto";
import {
  assertPlatformPerson,
  ConflictError,
  isSamePlatformPerson,
  NotFoundError,
  platformPersonIn,
} from "@infrabyx/tenancy";
import { FACTOR_RESET_OPEN_DAYS, factorResetCode } from "./customer-factors.js";

/** The wait after the platform confirmed, in hours; no setting makes it shorter. */
export const CUSTOMER_FACTOR_DESK_WAIT_HOURS = 72;
const CHECKER = "PLT_SUPER_ADMIN";
const CONFIRMER = "PLT_SECURITY_OFFICER";
const CHECK_ACTION = "identity.customer.factor.reset.check";
const CONFIRM_ACTION = "identity.customer.factor.reset.confirm";
const NOTICE_ACTION = "identity.customer.factor.reset.notice";
const END_ACTION = "identity.customer.factor.reset.end";

/** What the desk asks of the customer identity adapter, which has both. */
export interface CustomerFactorDeskAccounts {
  /** Whether nobody in the organisation could confirm (`factorResetByPlatform`). */
  factorResetAlone(r: { tenantId: string; userId: string; resetId?: string }): Promise<boolean>;
  /** Tells the person of a confirmed request at every address; false when one was not reached. */
  tellFactorReset(tenantId: string, resetId: string): Promise<boolean>;
}

export interface CustomerFactorDeskOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  accounts: CustomerFactorDeskAccounts;
}

interface Row {
  id: string;
  user_id: string;
  requested_at: Date;
  expires_at: Date;
  checked_by: string | null;
  checked_at: Date | null;
  check_method: CustomerFactorCheckMethod | null;
  check_ref: string | null;
  confirmed_at: Date | null;
  confirmed_via: "platform" | null;
  opens_at: Date | null;
  noticed_at: Date | null;
}
const time = (d: Date) => new Date(d).toISOString();
const view = (r: Row): CustomerFactorDeskRequest => ({
  resetId: r.id,
  userId: r.user_id,
  requestedAt: time(r.requested_at),
  expiresAt: time(r.expires_at),
  ...(r.checked_by
    ? {
        check: {
          by: r.checked_by,
          at: time(r.checked_at!),
          method: r.check_method!,
          reference: r.check_ref!,
        },
      }
    : {}),
  ...(r.confirmed_at
    ? {
        confirmed: {
          at: time(r.confirmed_at),
          opensAt: time(r.opens_at!),
          byPlatform: r.confirmed_via === "platform",
          noticed: r.noticed_at !== null,
        },
      }
    : {}),
});
const OPEN = "ended_at is null and expires_at > clock_timestamp()";

export class CustomerFactorDesk {
  constructor(private readonly o: CustomerFactorDeskOptions) {}

  /** The open requests of a tenant, oldest first. */
  async requests(caller: KernelContext, tenantId: string): Promise<CustomerFactorDeskRequest[]> {
    assertPlatformPerson(caller, CHECKER, CONFIRMER);
    return this.o.kernel.read(platformPersonIn(caller, tenantId), async (tx) =>
      (
        await tx.query<Row>(
          `select * from connectors.customer_factor_reset where ${OPEN} order by requested_at limit 200`,
        )
      ).rows.map(view),
    );
  }

  /**
   * `code`: the one on the person's own screen, as they read it out during the check. Never tell it to
   * them. `reference`: where the check is filed, never a document number or anything seen in it.
   */
  async check(
    caller: KernelContext,
    input: {
      tenantId: string;
      resetId: string;
      code: string;
      method: CustomerFactorCheckMethod;
      reference: string;
    },
  ): Promise<CustomerFactorDeskRequest> {
    assertPlatformPerson(caller, CHECKER);
    if (!CUSTOMER_FACTOR_CHECK_METHODS.includes(input.method))
      throw new RangeError(`the check is one of ${CUSTOMER_FACTOR_CHECK_METHODS.join(", ")}`);
    const reference = typeof input.reference === "string" ? input.reference.trim() : "";
    if (reference.length < 3 || reference.length > 200 || /\p{Cc}/u.test(reference))
      throw new RangeError("the reference of the check has 3 to 200 characters");
    const letters = (s: unknown) =>
      String(s)
        .toUpperCase()
        .replace(/[^A-Z]/g, "");
    if (letters(input.code) !== letters(factorResetCode(String(input.resetId))))
      throw new ConflictError(
        "the code is not the one of this request: the person's own request may have been replaced",
      );
    const ctx = platformPersonIn(caller, input.tenantId);
    await this.alone(ctx, input.resetId);
    return this.change(
      ctx,
      CHECK_ACTION,
      input.resetId,
      `update connectors.customer_factor_reset
          set checked_by = $2, checked_at = clock_timestamp(), check_method = $3, check_ref = $4
        where id = $1 and ${OPEN} and checked_by is null and confirmed_by is null returning *`,
      [caller.principal.id, input.method, reference],
      { method: input.method, reference },
    );
  }

  /** `noticed: false`: the person was not reached at every address; call `tell` until they are. */
  async confirm(
    caller: KernelContext,
    input: { tenantId: string; resetId: string },
  ): Promise<CustomerFactorDeskRequest & { noticed: boolean }> {
    assertPlatformPerson(caller, CONFIRMER);
    const ctx = platformPersonIn(caller, input.tenantId);
    const row = await this.alone(ctx, input.resetId);
    if (!row.checked_by) throw new ConflictError("nobody has checked who is asking yet");
    if (await isSamePlatformPerson(this.o.kernel, ctx, row.checked_by))
      throw new IpbError("IPB-SEC-007", { meta: { request_id: input.resetId } });
    const done = await this.change(
      ctx,
      CONFIRM_ACTION,
      input.resetId,
      `update connectors.customer_factor_reset
          set confirmed_by = $2, confirmed_via = 'platform', confirmed_at = t.at,
              opens_at = t.at + make_interval(hours => $4),
              expires_at = t.at + make_interval(hours => $4, days => $5)
         from (select clock_timestamp() as at) t
        where id = $1 and ${OPEN} and confirmed_by is null and checked_by = $3 returning *`,
      [
        caller.principal.id,
        row.checked_by,
        CUSTOMER_FACTOR_DESK_WAIT_HOURS,
        FACTOR_RESET_OPEN_DAYS,
      ],
      { via: "platform" },
    );
    const noticed = await this.tellThem(ctx, input.resetId);
    return { ...done, confirmed: { ...done.confirmed!, noticed }, noticed };
  }

  /** Tell the person once more; an address that was reached before gets no second message. */
  async tell(
    caller: KernelContext,
    input: { tenantId: string; resetId: string },
  ): Promise<{ noticed: boolean }> {
    assertPlatformPerson(caller, CHECKER, CONFIRMER);
    const ctx = platformPersonIn(caller, input.tenantId);
    const row = await this.openRow(ctx, input.resetId);
    if (row.confirmed_via !== "platform") throw new ConflictError("the platform has not confirmed");
    return { noticed: row.noticed_at !== null || (await this.tellThem(ctx, input.resetId)) };
  }

  /** End an open request at any time. One person is enough: the account stays as it is. */
  async stop(caller: KernelContext, input: { tenantId: string; resetId: string }): Promise<void> {
    assertPlatformPerson(caller, CHECKER, CONFIRMER);
    await this.change(
      platformPersonIn(caller, input.tenantId),
      END_ACTION,
      input.resetId,
      `update connectors.customer_factor_reset set ended_at = clock_timestamp(), end_reason = 'cancelled'
        where id = $1 and ended_at is null returning *`,
      [],
      { why: "cancelled", via: "platform" },
    );
  }

  /** Tells the person, and writes down that they were told, so that a failure stays to be seen. */
  private async tellThem(ctx: KernelContext, resetId: string): Promise<boolean> {
    try {
      if (!(await this.o.accounts.tellFactorReset(ctx.tenantId, resetId))) return false;
      await this.change(
        ctx,
        NOTICE_ACTION,
        resetId,
        `update connectors.customer_factor_reset set noticed_at = coalesce(noticed_at, clock_timestamp())
          where id = $1 and ${OPEN} and confirmed_via = 'platform' returning *`,
        [],
        { via: "platform" },
      );
      return true;
    } catch {
      return false;
    }
  }

  private async openRow(ctx: KernelContext, resetId: string): Promise<Row> {
    const row = await this.o.kernel.read(
      ctx,
      async (tx) =>
        (
          await tx.query<Row>(
            `select * from connectors.customer_factor_reset where id = $1 and ${OPEN}`,
            [resetId],
          )
        ).rows[0],
    );
    if (!row) throw new NotFoundError("the request is no longer open");
    return row;
  }

  private async alone(ctx: KernelContext, resetId: string): Promise<Row> {
    const row = await this.openRow(ctx, resetId);
    if (
      !(await this.o.accounts.factorResetAlone({
        tenantId: ctx.tenantId,
        userId: row.user_id,
        resetId,
      }))
    )
      throw new ConflictError(
        "somebody in the organisation can confirm this; the platform does not",
      );
    return row;
  }

  private change(
    ctx: KernelContext,
    action: string,
    resetId: string,
    sql: string,
    values: unknown[],
    detail: Record<string, unknown>,
  ): Promise<CustomerFactorDeskRequest> {
    return this.o.kernel.mutate(
      ctx,
      async (tx: Tx) => {
        const row = (await tx.query<Row>(sql, [resetId, ...values])).rows[0];
        if (!row) throw new ConflictError("the request is no longer open, or was decided already");
        await this.o.audit.record(tx, {
          action,
          resourceType: "identity.customer_factor_reset",
          resourceId: resetId,
          // As the person's own steps: the account as its hash.
          after: { account: sha256Hex(`customer:${row.user_id}`), ...detail },
        });
        return view(row);
      },
      { action },
    );
  }
}
