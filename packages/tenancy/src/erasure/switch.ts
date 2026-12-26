// The two switches of an erasure (docs/phases/R1-deletion-plan.md, rule 1; R1-D-667): the platform
// setting `trust.erasure.decisions` and the product's own option in code. Both must name the same
// decision of the owner, and both are read again at every step.
import { platformSettingAuthors, type SettingsService } from "@infrabyx/config/settings";
import type { ErasureKind } from "@infrabyx/contracts";
import type { KernelContext, MutationKernel } from "@infrabyx/contracts/kernel";
import { PLATFORM_TENANT_ID } from "../context.js";

export const ERASURE_SETTING = "trust.erasure.decisions";

export interface ErasureSwitch {
  /** `product:kind:decision`, as the platform setting holds them now. */
  decisions(): Promise<readonly string[]>;
  /** Everybody who ever changed, prepared or decided a value of the setting. */
  authors(): Promise<readonly string[]>;
}

/** The switch read from the settings of the platform. */
export function erasureSwitch(
  settings: Pick<SettingsService, "get">,
  kernel: Pick<MutationKernel, "read">,
): ErasureSwitch {
  const ctx: KernelContext = {
    tenantId: PLATFORM_TENANT_ID,
    scope: "platform",
    principal: { id: "svc_erasure", type: "service", roles: ["PLT_SECURITY_OFFICER"] },
  };
  return {
    decisions: () => settings.get(ctx, ERASURE_SETTING),
    async authors() {
      const { people, requests } = await platformSettingAuthors(kernel, ERASURE_SETTING);
      if (!requests.length) return people;
      const deciders = await kernel.read(ctx, (tx) =>
        tx.query<{ id: string }>(
          "select distinct checker_id as id from tenancy.approval_decision where request_id = any($1::text[])",
          [requests],
        ),
      );
      return [...people, ...deciders.rows.map((r) => r.id)];
    },
  };
}

/** The decision both switches name for this product and kind, or null: then nothing goes on. */
export function erasureDecision(
  decisions: unknown,
  product: string,
  enabled: Readonly<Partial<Record<ErasureKind, string>>>,
  kind: ErasureKind,
): string | null {
  const decision = Object.hasOwn(enabled, kind) ? enabled[kind] : undefined;
  if (typeof decision !== "string" || !decision.trim() || !Array.isArray(decisions)) return null;
  return decisions.includes(`${product}:${kind}:${decision}`) ? decision : null;
}
