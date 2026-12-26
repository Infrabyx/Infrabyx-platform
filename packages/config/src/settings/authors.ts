// Who ever changed a platform setting (R1-D-667): for a rule that keeps those people out of what the
// setting switches on.
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import type { KernelContext, MutationKernel } from "@infrabyx/contracts/kernel";

export interface SettingAuthors {
  /** Who wrote a value, or prepared one, whether or not it came into force. */
  people: string[];
  /** The approval requests of those values: who decided them is in `tenancy.approval_decision`. */
  requests: string[];
}

export async function platformSettingAuthors(
  kernel: Pick<MutationKernel, "read">,
  key: string,
): Promise<SettingAuthors> {
  // The rows of a platform setting are read in the platform's own scope only.
  const ctx: KernelContext = {
    tenantId: PLATFORM_TENANT_ID,
    scope: "platform",
    principal: { id: "svc_setting_authors", type: "service", roles: ["PLT_SECURITY_OFFICER"] },
  };
  return kernel.read(ctx, async (tx) => {
    const { rows } = await tx.query<{ person: string | null; request: string | null }>(
      `select actor_id as person, mc_request_id as request from config.setting_change
        where key = $1 and tier = 'PLATFORM'
       union
       select created_by, mc_request_id from config.setting_version
        where key = $1 and tier = 'PLATFORM'`,
      [key],
    );
    const list = (k: "person" | "request") => [
      ...new Set(rows.map((r) => r[k]).filter((v): v is string => v !== null)),
    ];
    return { people: list("person"), requests: list("request") };
  });
}
