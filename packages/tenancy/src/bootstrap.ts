// Tenant creation for a provisional id (LawDocsComply PR-LDC-12; R1-plan M37; R1-D-67). One
// ledgered transaction creates the tenant row, its initial tenant-tier settings (through the
// product's `SettingsService.setInitial`) and the product's own first rows (`onCreated`), and
// writes the tenant's first ledger entry. Idempotent per provisional id: the same request again
// returns the tenant; another request under the id is refused.
//
// Three entry points:
// - `bootstrap`: a direct call (local, test, dev, sandbox, uat, staging). Refused in `prod`, `dr`
//   and `pre-prod`, as seeds are (PL1-D-06, `SEED_REFUSED_ENVS`);
// - `provision`: the Operations Hub provisioning adapter's path (R1-plan M38), in every
//   environment, after it has verified the signed `TenantProvisioned` (Ecosystem Spec §6.29). It
//   records the provisioning request id in the ledger entry;
// - `openSelfServe`: a workspace that a customer opens themselves (LawDocs PR-LD-16), in every
//   environment. The product publishes `TenantSelfServeCreated` in the same transaction.
// - `ensurePlatform`: the line of the platform itself (`tnt_platform`), in every environment (Hub
//   PR-OH-61; R1-D-834). The seeds write it, and they never run in production.
// All run in a platform context: the caller's PLT_* principal (the kernel checks it), with the
// transaction's tenant set to the new tenant so its settings and ledger entry land in that tenant.
import { isSeedRefused, type AppEnv } from "@infrabyx/contracts/env";
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { TenantSelfServeCreatedData, type SelfServeOrigin } from "@infrabyx/contracts/events";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import { ConflictError } from "./errors.js";

export const TENANT_BOOTSTRAP_ACTION = "tenancy.tenant.bootstrap";
export const PLATFORM_ENSURE_ACTION = "tenancy.tenant.ensure_platform";
export const TENANT_PRODUCTS = ["LD", "LDC", "EQ", "FBX", "UDF", "OH"] as const;
export type TenantProduct = (typeof TENANT_PRODUCTS)[number];
const TENANT_ID = /^tnt_[0-9A-HJKMNP-TV-Z]{26}$/;

/** Initial tenant-tier values, written in the bootstrap's transaction (`SettingsService`). */
export interface TenantInitialSettings {
  setInitial(tx: Tx, key: string, value: unknown): Promise<unknown>;
}

export interface TenantBootstrapOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** The deployment's `APP_ENV`, from `@infrabyx/config` (IPB-01-19). */
  appEnv: AppEnv;
  settings?: TenantInitialSettings;
}

export interface TenantBootstrapInput {
  /** The provisional id the product already holds (`tnt_` + ULID). */
  tenantId: string;
  product: TenantProduct;
  name: string;
  residency?: "IN" | "IN-ZR" | "GLOBAL";
  orgId?: string;
  planRef?: string;
  brandId?: string;
  /**
   * A sandbox tenant (PR-LDC-29; R1-D-87): NOTIFY records and never sends, the AI gateway refuses
   * data above INTERNAL. Default false. Changed later only under maker-checker through `TenantSandbox.request`, `decide` and `apply` (#115).
   */
  sandbox?: boolean;
  /** Initial tenant-tier values by settings key; each key must be registered in `packages/config`. */
  settings?: Readonly<Record<string, unknown>>;
  /** The product's own first rows, in the same transaction, after the tenant and its settings. */
  onCreated?: (tx: Tx) => Promise<void>;
}

/** How the customer came to open the workspace (Ecosystem Spec §6.29, `TenantSelfServeCreated`). */
export interface SelfServeOpening {
  /** The product's own id of this sign-up, at most 128 characters: a retry sends the same. */
  signUpId: string;
  origin: SelfServeOrigin;
  /** The plan's and the segment's codes, never free text. */
  plan: string;
  segment: string;
  /**
   * Publishes the event in this transaction, once, when the workspace is new. The product builds the
   * Ecosystem envelope (`TENANT_SELF_SERVE_CREATED_TYPE`) around `data` and writes its own outbox.
   */
  publish: (tx: Tx, data: TenantSelfServeCreatedData) => Promise<void>;
}

const SELF_SERVE_PRODUCT = { LD: "LAWDOCS", LDC: "LAWDOCSCOMPLY" } as const;

/** What the ledger says of how a tenant came to be. */
interface Via {
  via: "direct" | "provisioning" | "self_serve";
  requestId: string | null;
  opened?: (tx: Tx) => Promise<void>;
}

export interface TenantBootstrapResult {
  tenantId: string;
  /** False when the tenant already existed with the same request (a retry). */
  created: boolean;
}

const requestOf = (h: Via) =>
  h.via === "self_serve" ? { sign_up_id: h.requestId } : { provisioning_request_id: h.requestId };

interface TenantRow {
  product: string;
  name: string;
  residency: string;
  org_id: string | null;
  plan_ref: string | null;
  brand_id: string | null;
  sandbox: boolean;
  status: string;
}

export class TenantBootstrap {
  constructor(private readonly o: TenantBootstrapOptions) {}

  /** A direct call; refused in `prod`, `dr` and `pre-prod` (PL1-D-06). */
  async bootstrap(ctx: KernelContext, input: TenantBootstrapInput): Promise<TenantBootstrapResult> {
    if (isSeedRefused(this.o.appEnv))
      throw new IpbError("IPB-SEED-001", {
        detail: `a tenant is created directly only outside prod, dr and pre-prod (APP_ENV ${this.o.appEnv}); use the Operations Hub provisioning path`,
        meta: { env: this.o.appEnv },
      });
    return this.run(ctx, input, { via: "direct", requestId: null });
  }

  /**
   * The provisioning adapter's path, in every environment, once it has verified the signed
   * `TenantProvisioned`; the ledger entry names the provisioning request.
   */
  async provision(
    ctx: KernelContext,
    input: TenantBootstrapInput & { provisioningRequestId: string },
  ): Promise<TenantBootstrapResult> {
    if (!input.provisioningRequestId || input.provisioningRequestId.length > 128)
      throw new RangeError("a provisioning request id of at most 128 characters");
    return this.run(ctx, input, { via: "provisioning", requestId: input.provisioningRequestId });
  }

  /**
   * A workspace that a customer opens themselves (PR-LD-16), once the product has checked them: a
   * confirmed address or number, its limit on new workspaces, the terms accepted. The tenant, its
   * first rows and the event are one transaction; the same sign-up again returns the workspace and
   * publishes nothing. Only the products the Specification names.
   */
  async openSelfServe(
    ctx: KernelContext,
    input: TenantBootstrapInput,
    opening: SelfServeOpening,
  ): Promise<TenantBootstrapResult> {
    if (!opening.signUpId || opening.signUpId.length > 128)
      throw new RangeError("a sign-up id of at most 128 characters");
    if (!Object.hasOwn(SELF_SERVE_PRODUCT, input.product))
      throw new RangeError(`${input.product} opens no workspace by self-service`);
    const data = TenantSelfServeCreatedData.parse({
      tenantid: input.tenantId,
      product: SELF_SERVE_PRODUCT[input.product as keyof typeof SELF_SERVE_PRODUCT],
      origin: opening.origin,
      plan: opening.plan,
      segment: opening.segment,
      created_at: new Date().toISOString(),
    });
    return this.run(ctx, input, {
      via: "self_serve",
      requestId: opening.signUpId,
      opened: (tx) => opening.publish(tx, data),
    });
  }

  /**
   * The line of the platform itself, written once, with its ledger entry, in every environment
   * (PR-OH-61). Membership of the platform's staff and every approval that waits there, such as the
   * promotion of a model, refer to it. Safe to call at each start: when the line is there, nothing
   * is written and its name stays. It gives nobody a role.
   */
  async ensurePlatform(
    ctx: KernelContext,
    input: { name?: string } = {},
  ): Promise<TenantBootstrapResult> {
    if (ctx.scope !== "platform" || ctx.tenantId !== PLATFORM_TENANT_ID)
      throw new IpbError("IPB-SEC-005", {
        detail: "the platform's own line is written in the platform tenant, in a platform context",
      });
    const name = (input.name ?? "Infrabyx").trim();
    if (name.length < 1 || name.length > 200) throw new RangeError("a name of 1 to 200 characters");
    const result = (created: boolean) => ({ tenantId: PLATFORM_TENANT_ID, created });
    const there = async (tx: Pick<Tx, "query">): Promise<boolean> => {
      const have = (
        await tx.query<{ product: string; status: string }>(
          "select product, status from tenancy.tenant where id = $1",
          [PLATFORM_TENANT_ID],
        )
      ).rows[0];
      if (have && (have.product !== "PLATFORM" || have.status !== "active"))
        throw new ConflictError(
          `${PLATFORM_TENANT_ID} is there as ${have.product}, ${have.status}; it must be PLATFORM and active`,
        );
      return have !== undefined;
    };
    if (await this.o.kernel.read(ctx, there)) return result(false);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query(
          `insert into tenancy.tenant (id, product, name) values ($1, 'PLATFORM', $2)
           on conflict (id) do nothing`,
          [PLATFORM_TENANT_ID, name],
        );
        const created = r.rowCount === 1;
        // Another start of the product was first: the same answer, and the ledger says so.
        if (!created) await there(tx);
        await this.o.audit.record(tx, {
          action: PLATFORM_ENSURE_ACTION,
          resourceType: "tenant",
          resourceId: PLATFORM_TENANT_ID,
          after: { product: "PLATFORM", name, created },
        });
        return result(created);
      },
      { action: PLATFORM_ENSURE_ACTION },
    );
  }

  private async run(
    caller: KernelContext,
    input: TenantBootstrapInput,
    how: Via,
  ): Promise<TenantBootstrapResult> {
    if (caller.scope !== "platform")
      throw new IpbError("IPB-SEC-005", { detail: "a tenant is created in a platform context" });
    if (!TENANT_ID.test(input.tenantId))
      throw new RangeError("a provisional tenant id is tnt_ followed by a ULID");
    if (!(TENANT_PRODUCTS as readonly string[]).includes(input.product))
      throw new RangeError(`unknown product ${input.product}`);
    const name = input.name.trim();
    if (name.length < 1 || name.length > 200) throw new RangeError("a name of 1 to 200 characters");
    const settings = Object.entries(input.settings ?? {});
    if (settings.length && !this.o.settings)
      throw new Error("initial settings need TenantBootstrapOptions.settings");
    const want = {
      product: input.product,
      name,
      residency: input.residency ?? "IN",
      org_id: input.orgId ?? null,
      plan_ref: input.planRef ?? null,
      brand_id: input.brandId ?? null,
      sandbox: input.sandbox ?? false,
    };
    // The new tenant's own context, still platform-scoped: the tenant row needs platform scope,
    // and the settings and the ledger entry belong to the new tenant.
    const ctx: KernelContext = { ...caller, tenantId: input.tenantId, scope: "platform" };
    delete ctx.entityId;
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const inserted = await tx.query(
          `insert into tenancy.tenant (id, org_id, product, name, residency, brand_id, plan_ref, sandbox)
           values ($1, $2, $3, $4, $5, $6, $7, $8) on conflict (id) do nothing`,
          [
            input.tenantId,
            want.org_id,
            want.product,
            want.name,
            want.residency,
            want.brand_id,
            want.plan_ref,
            want.sandbox,
          ],
        );
        if (!inserted.rowCount) {
          const r = await tx.query<TenantRow>(
            `select product, name, residency, org_id, plan_ref, brand_id, sandbox, status
               from tenancy.tenant where id = $1 for update`,
            [input.tenantId],
          );
          const have = r.rows[0];
          const same =
            have &&
            have.status === "active" &&
            (Object.keys(want) as Array<keyof typeof want>).every((k) => have[k] === want[k]);
          if (!same)
            throw new ConflictError(
              `tenant ${input.tenantId} already exists with another request (IPB-PORT-004)`,
            );
          // A retry: nothing written again. The ledger entry records that it was seen.
          await this.o.audit.record(tx, {
            action: `${TENANT_BOOTSTRAP_ACTION}.replay`,
            resourceType: "tenant",
            resourceId: input.tenantId,
            after: requestOf(how),
          });
          return { tenantId: input.tenantId, created: false };
        }
        await this.o.audit.record(tx, {
          action: TENANT_BOOTSTRAP_ACTION,
          resourceType: "tenant",
          resourceId: input.tenantId,
          after: {
            ...want,
            via: how.via,
            ...requestOf(how),
            settings: settings.map(([k]) => k).sort(),
          },
        });
        for (const [key, value] of settings)
          await (this.o.settings as TenantInitialSettings).setInitial(tx, key, value);
        if (input.onCreated) await input.onCreated(tx);
        if (how.opened) await how.opened(tx);
        return { tenantId: input.tenantId, created: true };
      },
      { action: TENANT_BOOTSTRAP_ACTION },
    );
  }
}
