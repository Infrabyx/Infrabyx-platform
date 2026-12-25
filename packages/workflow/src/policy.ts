// The tenant's tighten-only maker-checker keys (PL3-D-08) read from `@infrabyx/config` settings,
// for `ApprovalsEngine({ tenantPolicy })` and `ApprovalWorkflow({ reminderHours, bulkThreshold })`.
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import type { TenantApprovalPolicy } from "@infrabyx/tenancy";

/** The slice of `SettingsService` this needs. */
export interface SettingsReader {
  /** Null where nobody set a value; IPB-UX-007 for an unregistered key; any other error means "not read". */
  get(ctx: KernelContext, key: string): Promise<unknown>;
  /** Used in place of `get` where it exists: it also names the stored values that `get` leaves out. */
  explain?(
    ctx: KernelContext,
    key: string,
  ): Promise<{ value: unknown; ignored: readonly { reason: string; looser?: true }[] }>;
  /** Closes the setting versions a request carried (`SettingsService.closeRequest`; PR-EQ-041). */
  closeRequest?(
    tx: Tx,
    requestId: string,
    outcome: "rejected" | "cancelled" | "expired",
  ): Promise<number>;
}

const ACTION_SEGMENT = /^[a-z0-9_-]+$/;
/** `payments.refund` → `payments_refund`, the `{action}` segment of the `mc.*` keys. */
export const mcActionSegment = (action: string): string => action.replace(/\./g, "_");

const isNumber = (v: unknown): v is number => typeof v === "number" && !Number.isNaN(v);
const isTexts = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string");

export function settingsApprovalPolicy(settings: SettingsReader): {
  tenantPolicy: (ctx: KernelContext, action: string) => Promise<TenantApprovalPolicy>;
  reminderHours: (ctx: KernelContext) => Promise<number>;
  bulkThreshold: (ctx: KernelContext) => Promise<number>;
} {
  /**
   * The value, or null where nobody set one or the key is not registered (IPB-UX-007). Any other
   * failure is thrown, and so is a value of another kind: the tenant may have a stricter rule that
   * could not be read, so the request, decision or run that asked is refused (PR-EQ-054; R1-D-627).
   */
  const read = async <T>(
    ctx: KernelContext,
    key: string,
    is: (v: unknown) => v is T,
  ): Promise<T | null> => {
    let v: unknown;
    try {
      if (settings.explain) {
        const r = await settings.explain(ctx, key);
        // A stored value that is not usable may have been stricter than the one that is left.
        if (r.ignored.some((i) => !i.looser))
          throw new Error(`setting ${key} has a value that is not usable`);
        v = r.value;
      } else v = await settings.get(ctx, key);
    } catch (e) {
      if ((e as { code?: unknown } | null)?.code === "IPB-UX-007") return null;
      throw e;
    }
    if (v === null || v === undefined) return null;
    if (!is(v)) throw new Error(`setting ${key} has a value that is not usable`);
    return v;
  };
  return {
    async tenantPolicy(ctx, action) {
      const seg = mcActionSegment(action);
      if (!ACTION_SEGMENT.test(seg) || ctx.scope === "platform") return {};
      return {
        checkerRoles: await read(ctx, `mc.checker_roles.${seg}`, isTexts),
        dualCheckerAbove: await read(ctx, `mc.dual_checker_above.${seg}`, isNumber),
        expiryHours: await read(ctx, `mc.expiry_hours.${seg}`, isNumber),
      };
    },
    async reminderHours(ctx) {
      return (await read(ctx, "mc.reminder_hours", isNumber)) ?? 24;
    },
    async bulkThreshold(ctx) {
      return (await read(ctx, "ux.bulk.confirm_threshold", isNumber)) ?? 20;
    },
  };
}
