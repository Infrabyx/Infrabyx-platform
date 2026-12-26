// The tenant brand layer service (LawDocsComply PR-LDC-26; R1-D-87, M57). A tenant's ORG_ADMIN or
// ORG_OWNER proposes a layer over its product's pack; a tenant checker approves it through the
// approvals engine (`brand.tenant_layer.change`, R3), and the executor applies it with an audit
// ledger entry in the same transaction. Every value passes the guards a pack publish uses, at the
// proposal and again when it is applied: the contrast guard on the resulting colour set, the SVG
// sanitiser, a verified email domain, and host uniqueness across pack hosts and tenant domains.
//   propose ──▶ pending_approval ──approve──▶ active (the previous one superseded)
//   revert(to) ──▶ a new version with that body ──approve──▶ active
import { IpbError } from "@infrabyx/contracts/errors";
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import { PRODUCT_ROLE_REGEX } from "@infrabyx/contracts/roles";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import type { StoragePort } from "@infrabyx/contracts/ports";
import { storageKey } from "@infrabyx/contracts/ports";
import { canonicalDigest, sha256Hex, ulid } from "@infrabyx/crypto";
import {
  ConflictError,
  isAgentPrincipal,
  NotFoundError,
  type ApprovalRecord,
  type ApprovalsEngine,
} from "@infrabyx/tenancy";
import type { Product, ProductLook } from "@infrabyx/ui/tokens";
import { contrastGuard, contrastMessage, type ContrastGuardResult } from "./contrast.js";
import { faviconSet, type FaviconSet } from "./favicon.js";
import { normaliseHost, resolveHost, type HostResolution } from "./hosts.js";
import { portalNameProblem } from "./names.js";
import { rasteriseFavicons, type RasteriseOptions } from "./raster.js";
import { BrandPackBody, type BrandProduct, type MediaRef } from "./shape.js";
import { loadHostMap, type LogoPngs } from "./studio.js";
import { sanitiseSvg } from "./svg.js";
import {
  applyTenantLayer,
  layerColours,
  layerEmailDomain,
  layerFields,
  TenantLayerBody,
  type TenantLayerBodyInput,
  type TenantTypeface,
} from "./tenant-shape.js";

export const TENANT_LAYER_ACTION = "brand.tenant_layer.change";
/** Outward identity (sender, domain, logo) changes: R3, maker-checker locked (R1-D-90). */
export const TENANT_LAYER_RISK = "R3" as const;
export const TENANT_LAYER_MAKERS = ["ORG_ADMIN", "ORG_OWNER"] as const;
const SANITISED_TAG = "ipb_svg_sanitised";
const REENCODED_TAG = "ipb_png_reencoded";
/** An uploaded PNG logo: at most this many bytes, */
export const PNG_LOGO_MAX_BYTES = 2 * 1024 * 1024;
/** at least this wide and high, stored at most this wide. */
export const PNG_LOGO_MIN_PIXELS = 48;
export const PNG_LOGO_MAX_WIDTH = 1280;
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
const LETTERHEAD_TYPES = ["application/pdf", "image/png", "image/jpeg", "image/svg+xml"];

export type TenantLayerStatus = "pending_approval" | "active" | "superseded" | "withdrawn";

export interface TenantLayerVersion {
  tenantId: string;
  version: number;
  packId: string;
  body: TenantLayerBody;
  domain: string | null;
  status: TenantLayerStatus;
  approvalId: string | null;
  revertOf: number | null;
  makerId: string;
  createdAt: Date;
  activatedAt: Date | null;
}

/** The pack served with the tenant layer applied. */
export interface AppliedBrand {
  packId: string;
  revisionId: string;
  tenantId: string | null;
  layerVersion: number | null;
  /** The pack body with the layer's colours, logo and email identity. */
  body: BrandPackBody;
  favicon: MediaRef | null;
  letterhead: MediaRef | null;
  /** Letterhead header and footer text (PR-LDC-43). */
  letterheadText: { header: string | null; footer: string | null } | null;
  /** The cover asset of generated PDFs (PR-LDC-43). */
  cover: MediaRef | null;
  loginMessage: string | null;
  domain: string | null;
  /** The tenant's subdomain label (PR-LDC-43), served as `<label>.<the pack's app host>`. */
  subdomain: string | null;
  /** The approved typeface served (PR-EQ-033); its stack is in `body.tokens.font`. */
  typeface: TenantTypeface | null;
  /** The portal's display name (PR-EQ-034); `body.app_name` stays the pack's. */
  portalName: string | null;
  /** A PNG logo (PR-EQ-047). When set it takes the place of `body.logo`, which is then the pack's. */
  logoPng: { light: MediaRef; dark: MediaRef | null } | null;
  /** The guard on the colour set served (re-run at every resolution). */
  contrast: ContrastGuardResult;
  /**
   * `tenant_colours_dropped`: the pack changed and the layer's colours no longer pass the guard,
   * so the pack's colours are served until the tenant changes them. `tenant_typeface_dropped` and
   * `tenant_portal_name_dropped`: the product took the typeface off its list, or now bans the name.
   */
  events: {
    code: "tenant_colours_dropped" | "tenant_typeface_dropped" | "tenant_portal_name_dropped";
    detail: string;
  }[];
}

/** A layer somebody is still working on: one for each tenant, never served (PR-EQ-047). */
export interface TenantLayerDraft {
  packId: string | null;
  body: TenantLayerBody;
  /** Pass it back when saving or proposing; a `ConflictError` means somebody saved in between. */
  revision: number;
  updatedBy: string;
  updatedAt: Date;
}

export interface TenantBrandLayerHooks {
  /** NOTIFY: SPF, DKIM and DMARC verified for the sending domain (IPB-04-28), as for a pack. */
  emailIdentityVerified(ctx: KernelContext, domain: string): Promise<boolean>;
  /**
   * EDGE: the tenant proved control of the domain (IPB-01 EDGE `verifyDomain`). Omitted or false,
   * the domain is recorded unverified and never selects the layer, as for an unverified pack host.
   */
  domainVerified?(ctx: KernelContext, host: string): Promise<boolean>;
  /** The tenant's plan allows a brand layer (white-label); omitted means allowed. */
  enabled?(ctx: KernelContext): Promise<boolean>;
}

export interface TenantBrandLayerOptions extends RasteriseOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  approvals: ApprovalsEngine;
  storage: StoragePort;
  /** The product whose default pack the layer is over (unless the proposal names another). */
  brandProduct: BrandProduct;
  hooks: TenantBrandLayerHooks;
  /** The products' own looks, as for `BrandStudio` (PR-LDC-76). */
  looks?: Partial<Record<Product, ProductLook>>;
  /** `brand.contrast.min_text` and `brand.contrast.min_ui` (raise only), as for a pack. */
  contrastMinimums?: (ctx: KernelContext) => Promise<{ minText?: number; minUi?: number }>;
  /** A host-resolution signal (unknown host, forwarded-host mismatch) for the security log. */
  onHostEvent?(event: HostResolution["events"][number]): void;
  /**
   * The typefaces a tenant may choose (PR-EQ-033), each hosted by the product itself. Omitted or
   * empty, no layer may name one.
   */
  typefaces?: readonly TenantTypeface[];
  /**
   * Roles of your own that may change the look beside `ORG_ADMIN` and `ORG_OWNER` (PR-UDF-154), such
   * as `UDF_RE_ADMIN`. Another person still approves every change; these roles do not make them one.
   */
  makerRoles?: readonly string[];
  /** Words no portal name may hold (PR-EQ-034), besides `PORTAL_NAME_BANNED`. */
  bannedPortalNames?: readonly string[];
}

interface VersionRow {
  tenant_id: string;
  version: number;
  pack_id: string;
  body: TenantLayerBody;
  digest: string;
  domain: string | null;
  status: TenantLayerStatus;
  approval_id: string | null;
  revert_of: number | null;
  maker_id: string;
  created_at: Date;
  activated_at: Date | null;
}

const toVersion = (r: VersionRow): TenantLayerVersion => ({
  tenantId: r.tenant_id,
  version: r.version,
  packId: r.pack_id,
  body: r.body,
  domain: r.domain,
  status: r.status,
  approvalId: r.approval_id,
  revertOf: r.revert_of,
  makerId: r.maker_id,
  createdAt: r.created_at,
  activatedAt: r.activated_at,
});

interface PackRow {
  id: string;
  product: string;
  revision_id: string;
  body: BrandPackBody;
}

const digestOf = (packId: string, body: TenantLayerBody) => canonicalDigest({ packId, body });

/** Roles of the platform, of agents, services and support are never a tenant's own. */
const NOT_A_TENANTS = /^(PLT|AGT|SVC|OPS|SUP|ORG)_/;

export class TenantBrandLayers {
  /** Who may propose a change here; for the page that says so. */
  readonly makers: readonly string[];
  constructor(private readonly o: TenantBrandLayerOptions) {
    const ids = (o.typefaces ?? []).map((t) => t.id);
    if (new Set(ids).size !== ids.length) throw new RangeError("a typeface id is listed twice");
    for (const r of o.makerRoles ?? [])
      if (NOT_A_TENANTS.test(r) || !PRODUCT_ROLE_REGEX.test(r))
        throw new Error(`makerRoles: ${r} is not a product role`);
    this.makers = [...new Set<string>([...TENANT_LAYER_MAKERS, ...(o.makerRoles ?? [])])];
    // Default tenant checkers (ORG_CHECKER, ORG_ADMIN, ORG_OWNER); never the maker (IPB-SEC-007).
    o.approvals.register(TENANT_LAYER_ACTION, {
      execute: (tx, payload, request) => this.executeChange(tx, payload, request),
    });
  }

  /** A tenant context, one of `makers`, never an agent, on a plan that allows it. */
  private async assertMaker(ctx: KernelContext): Promise<void> {
    if (ctx.scope === "platform" || ctx.tenantId === PLATFORM_TENANT_ID)
      throw new IpbError("IPB-UX-011", { detail: "a tenant brand layer is set in its tenant" });
    if (isAgentPrincipal(ctx))
      throw new IpbError("IPB-SEC-004", { detail: "an agent never changes a tenant's brand" });
    if (!ctx.principal.roles.some((r) => this.makers.includes(r)))
      throw new IpbError("IPB-UX-011", {
        detail: `a tenant brand layer is changed by ${this.makers.join(" or ")}`,
      });
    if (this.o.hooks.enabled && !(await this.o.hooks.enabled(ctx)))
      throw new IpbError("IPB-UX-011", { detail: "the tenant's plan has no brand layer" });
  }

  /**
   * Sanitise an uploaded SVG (logo, favicon or letterhead) and store only the result under the
   * tenant's own key, with the PNG favicon sizes when a MEDIA port can rasterise (#53).
   */
  async uploadSvg(
    ctx: KernelContext,
    upload: string | Uint8Array,
  ): Promise<{ ref: MediaRef; removed: string[]; png: LogoPngs }> {
    await this.assertMaker(ctx);
    const { svg, removed } = sanitiseSvg(upload);
    const bytes = new TextEncoder().encode(svg);
    const sha256 = sha256Hex(bytes);
    const key = storageKey(ctx.tenantId, "brand", ulid(), "svg");
    const pngs = await rasteriseFavicons(this.o, ctx, svg);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.o.storage.put(key, bytes, {
          contentType: "image/svg+xml",
          bucketClass: "PUBLIC_ASSETS",
          sha256,
          tags: { [SANITISED_TAG]: "1", tenant_layer: "1" },
        });
        const png: LogoPngs = {};
        for (const p of pngs) {
          const pKey = storageKey(ctx.tenantId, "brand", ulid(), "png");
          const pSha = sha256Hex(p.bytes);
          await this.o.storage.put(pKey, p.bytes, {
            contentType: "image/png",
            bucketClass: "PUBLIC_ASSETS",
            sha256: pSha,
            tags: { tenant_layer: "1", favicon: String(p.size) },
          });
          png[String(p.size) as keyof LogoPngs] = {
            key: pKey,
            sha256: pSha,
            content_type: "image/png",
          };
        }
        await this.o.audit.record(tx, {
          action: "brand.tenant_layer.upload",
          resourceType: "brand_tenant_layer",
          resourceId: ctx.tenantId,
          after: { key, sha256, removed: removed.length, png: Object.keys(png) },
        });
        return { ref: { key, sha256, content_type: "image/svg+xml" }, removed, png };
      },
      { action: "brand.tenant_layer.upload" },
    );
  }

  /**
   * Store a PNG logo (PR-EQ-047): decoded and written again through the MEDIA port, so that nothing
   * of the upload but its pixels is kept, and at most `PNG_LOGO_MAX_WIDTH` wide. Refused when no
   * port can do that, or re-encoding is off: a PNG is never stored as it came.
   */
  async uploadPng(
    ctx: KernelContext,
    upload: Uint8Array,
  ): Promise<{ ref: MediaRef; width: number; height: number }> {
    await this.assertMaker(ctx);
    if (upload.byteLength > PNG_LOGO_MAX_BYTES)
      throw new IpbError("IPB-SEC-013", { detail: "a PNG logo is at most 2 MB" });
    if (PNG_MAGIC.some((b, i) => upload[i] !== b))
      throw new IpbError("IPB-SEC-010", { detail: "the file is not a PNG" });
    const media = this.o.media;
    if (
      !media ||
      media.descriptor.capabilities?.reencode === "unsupported" ||
      (this.o.reencodeEnabled && !(await this.o.reencodeEnabled(ctx)))
    )
      throw new IpbError("IPB-UX-011", { detail: "PNG logos need image re-encoding; use an SVG" });
    const [out] = await media.reencode({
      bytes: upload,
      mime: "image/png",
      widths: [PNG_LOGO_MAX_WIDTH],
      formats: ["png"],
    });
    if (out?.mime !== "image/png")
      throw new IpbError("IPB-SEC-014", { detail: "the image could not be written again" });
    if (out.width < PNG_LOGO_MIN_PIXELS || out.height < PNG_LOGO_MIN_PIXELS)
      throw new IpbError("IPB-SEC-013", {
        detail: `a logo is at least ${PNG_LOGO_MIN_PIXELS} pixels wide and high`,
      });
    const sha256 = sha256Hex(out.bytes);
    const key = storageKey(ctx.tenantId, "brand", ulid(), "png");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.o.storage.put(key, out.bytes, {
          contentType: "image/png",
          bucketClass: "PUBLIC_ASSETS",
          sha256,
          tags: { [REENCODED_TAG]: "1", tenant_layer: "1" },
        });
        await this.o.audit.record(tx, {
          action: "brand.tenant_layer.upload",
          resourceType: "brand_tenant_layer",
          resourceId: ctx.tenantId,
          after: { key, sha256, width: out.width, height: out.height },
        });
        return {
          ref: { key, sha256, content_type: "image/png" },
          width: out.width,
          height: out.height,
        };
      },
      { action: "brand.tenant_layer.upload" },
    );
  }

  /** The typefaces a tenant may choose. */
  typefaces(): readonly TenantTypeface[] {
    return this.o.typefaces ?? [];
  }

  private look(product: string): Product | ProductLook {
    return this.o.looks?.[product as Product] ?? (product as Product);
  }

  /**
   * Every guard a pack publish uses, on a layer over `pack` for `ctx`'s tenant: contrast on the
   * resulting colour set (`IPB-BRD-003`), sanitised SVGs in the tenant's own storage
   * (`IPB-BRD-001`; another tenant's or a missing object is `IPB-STOR-001`), the letterhead's type
   * (`IPB-SEC-010`), a verified email domain (`IPB-BRD-005`) and the domain's format. Host
   * uniqueness needs the database and is checked in the transaction (`IPB-BRD-002`).
   */
  async check(
    ctx: KernelContext,
    pack: { product: string; body: BrandPackBody },
    input: TenantLayerBodyInput | TenantLayerBody,
  ): Promise<TenantLayerBody> {
    const layer = TenantLayerBody.parse(input);
    const guard = contrastGuard(
      this.look(pack.product),
      layerColours(pack.body.tokens.colour, layer),
      (await this.o.contrastMinimums?.(ctx)) ?? {},
    );
    if (!guard.passed)
      throw new IpbError("IPB-BRD-003", {
        detail: contrastMessage(guard.failures[0]!),
        meta: { pairs: guard.failures },
      });
    if (layer.logo) {
      await this.assertSanitisedSvg(ctx, layer.logo.svg, "logo");
      if (layer.logo.dark_variant)
        await this.assertSanitisedSvg(ctx, layer.logo.dark_variant, "dark logo");
      for (const ref of Object.values(layer.logo.png))
        await this.assertAsset(ctx, ref, ["image/png"]);
    }
    if (layer.logo_png)
      for (const ref of [layer.logo_png.light, layer.logo_png.dark])
        if (ref) await this.assertReencodedPng(ctx, ref);
    if (layer.typeface && !this.typeface(layer.typeface))
      throw new IpbError("IPB-CMS-001", {
        meta: { field: "typeface" },
        detail: "that typeface is not on the product's list",
      });
    const nameProblem = this.portalNameProblem(layer.portal_name);
    if (nameProblem)
      throw new IpbError("IPB-CMS-001", {
        meta: { field: "portal_name" },
        detail: `portal name: ${nameProblem}`,
      });
    if (layer.favicon) await this.assertSanitisedSvg(ctx, layer.favicon, "favicon");
    for (const [what, ref] of [
      ["letterhead", layer.letterhead],
      ["cover", layer.cover],
    ] as const) {
      if (!ref) continue;
      if (ref.content_type === "image/svg+xml") await this.assertSanitisedSvg(ctx, ref, what);
      else await this.assertAsset(ctx, ref, LETTERHEAD_TYPES);
    }
    const domain = layerEmailDomain(layer);
    if (domain && !(await this.o.hooks.emailIdentityVerified(ctx, domain)))
      throw new IpbError("IPB-BRD-005", { detail: `${domain} is not verified` });
    if (layer.domain && normaliseHost(layer.domain) !== layer.domain)
      throw new IpbError("IPB-BRD-002", { detail: `${layer.domain} is not a host name` });
    return layer;
  }

  /**
   * Propose a layer: an R3 approval request whose executor applies it. Refused when a guard fails,
   * when the domain is already a pack host or another tenant's domain, or while another change is
   * pending. `packId` names the base pack (a published pack of the product; default its default).
   */
  async propose(
    ctx: KernelContext,
    input: TenantLayerBodyInput,
    o: { packId?: string; revertOf?: number } = {},
  ): Promise<{ approvalId: string; version: number }> {
    return this.proposeLayer(ctx, input, o);
  }

  private async proposeLayer(
    ctx: KernelContext,
    input: TenantLayerBodyInput,
    o: { packId?: string; revertOf?: number; draft?: number },
  ): Promise<{ approvalId: string; version: number }> {
    await this.assertMaker(ctx);
    const pack = await this.o.kernel.read(ctx, (tx) => this.basePack(tx, o.packId));
    const layer = await this.check(ctx, pack, input);
    const stale = await this.stalePending(ctx);
    const digest = digestOf(pack.id, layer);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        if (o.draft !== undefined) await this.dropDraft(tx, o.draft);
        if (stale)
          await tx.query(
            `update brand.tenant_layer_version set status = 'withdrawn'
              where tenant_id = $1 and version = $2 and status = 'pending_approval'`,
            [ctx.tenantId, stale],
          );
        const prev = await this.activeRow(tx);
        const max = await tx.query<{ v: number | null }>(
          "select max(version) as v from brand.tenant_layer_version where tenant_id = $1",
          [ctx.tenantId],
        );
        const version = (max.rows[0]?.v ?? 0) + 1;
        await tx.query(
          `insert into brand.tenant_layer_version
             (tenant_id, version, pack_id, body, digest, domain, revert_of, maker_id)
           values ($1, $2, $3, $4::jsonb, $5, $6, $7, $8)`,
          [
            ctx.tenantId,
            version,
            pack.id,
            JSON.stringify(layer),
            digest,
            layer.domain ?? null,
            o.revertOf ?? null,
            ctx.principal.id,
          ],
        );
        if (layer.domain) await this.assertHostFree(tx, layer.domain, version, pack.id, true);
        if (layer.subdomain) {
          const sub = await this.subdomainHost(tx, pack.id, layer.subdomain);
          await this.assertHostFree(tx, sub.host, version, pack.id, true);
        }
        const fields = layerFields(layer);
        const { id } = await this.o.approvals.request(tx, {
          action: TENANT_LAYER_ACTION,
          riskClass: TENANT_LAYER_RISK,
          payload: { tenantId: ctx.tenantId, version, digest },
          payloadDataClass: "INTERNAL",
          summary: `${o.revertOf ? `Revert the brand layer to version ${o.revertOf}` : "Change the brand layer"}: ${fields.join(", ") || "clear every field"}`,
          diff: { before: prev ? { ...prev.body } : null, after: { ...layer } },
        });
        await tx.query(
          "update brand.tenant_layer_version set approval_id = $3 where tenant_id = $1 and version = $2",
          [ctx.tenantId, version, id],
        );
        await this.o.audit.record(tx, {
          action: "brand.tenant_layer.propose",
          resourceType: "brand_tenant_layer",
          resourceId: ctx.tenantId,
          before: { version: prev?.version ?? null },
          after: {
            version,
            pack_id: pack.id,
            fields,
            domain: layer.domain ?? null,
            approval_id: id,
            revert_of: o.revertOf ?? null,
          },
        });
        return { approvalId: id, version };
      },
      { action: "brand.tenant_layer.propose" },
    );
  }

  /**
   * Take back a proposal that still waits (PR-EQ-047): by the person who made it, in one
   * transaction with its approval request. Nothing served changes.
   */
  async withdraw(ctx: KernelContext, version: number): Promise<TenantLayerVersion> {
    await this.assertMaker(ctx);
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        // The request first, as when it is decided, so that the two never wait for each other.
        const seen = await this.loadRow(tx, version, false);
        if (seen.maker_id !== ctx.principal.id)
          throw new IpbError("IPB-UX-011", {
            detail: "only the person who proposed it withdraws it",
          });
        if (seen.status !== "pending_approval" || !seen.approval_id)
          throw new ConflictError(`brand layer version ${version} is ${seen.status}`);
        await this.o.approvals.cancelIn(tx, seen.approval_id, "withdrawn by its maker");
        const r = await tx.query<VersionRow>(
          `update brand.tenant_layer_version set status = 'withdrawn'
            where tenant_id = $1 and version = $2 and status = 'pending_approval' returning *`,
          [ctx.tenantId, version],
        );
        if (!r.rows[0]) throw new ConflictError(`brand layer version ${version} was just decided`);
        await this.o.audit.record(tx, {
          action: "brand.tenant_layer.withdraw",
          resourceType: "brand_tenant_layer",
          resourceId: ctx.tenantId,
          before: { version, status: "pending_approval" },
          after: { version, status: "withdrawn", approval_id: seen.approval_id },
        });
        return toVersion(r.rows[0]);
      },
      { action: "brand.tenant_layer.withdraw" },
    );
  }

  /** The tenant's draft, or null (PR-EQ-047). */
  async draft(ctx: KernelContext): Promise<TenantLayerDraft | null> {
    await this.assertMaker(ctx);
    return this.o.kernel.read(ctx, (tx) => this.draftRow(tx, false));
  }

  /**
   * Keep a layer that is not ready. Its shape must be right; what a proposal would refuse comes back
   * in `problem`, and the draft is kept. `revision` is the draft's as read, or 0 for a new one.
   */
  async saveDraft(
    ctx: KernelContext,
    input: TenantLayerBodyInput,
    o: { revision: number; packId?: string },
  ): Promise<{ draft: TenantLayerDraft; problem: { code: string; detail: string } | null }> {
    await this.assertMaker(ctx);
    const body = TenantLayerBody.parse(input);
    const pack = await this.o.kernel.read(ctx, (tx) => this.basePack(tx, o.packId));
    let problem: { code: string; detail: string } | null = null;
    try {
      await this.check(ctx, pack, body);
    } catch (e) {
      if (!(e instanceof IpbError)) throw e;
      problem = { code: e.code, detail: e.message };
    }
    const draft = await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const r = await tx.query(
          o.revision === 0
            ? `insert into brand.tenant_layer_draft (tenant_id, pack_id, body, updated_by)
               values ($1, $2, $3::jsonb, $4) on conflict (tenant_id) do nothing returning 1`
            : `update brand.tenant_layer_draft
                  set pack_id = $2, body = $3::jsonb, updated_by = $4, updated_at = now(),
                      revision = nextval('brand.tenant_layer_draft_revision')
                where tenant_id = $1 and revision = $5 returning 1`,
          [
            ctx.tenantId,
            o.packId ?? null,
            JSON.stringify(body),
            ctx.principal.id,
            ...(o.revision === 0 ? [] : [o.revision]),
          ],
        );
        if (!r.rows.length) throw new ConflictError("the draft changed; read it again");
        const saved = (await this.draftRow(tx, false))!;
        await this.o.audit.record(tx, {
          action: "brand.tenant_layer.draft_save",
          resourceType: "brand_tenant_layer",
          resourceId: ctx.tenantId,
          after: { revision: saved.revision, fields: layerFields(body) },
        });
        return saved;
      },
      { action: "brand.tenant_layer.draft_save" },
    );
    return { draft, problem };
  }

  async discardDraft(ctx: KernelContext, revision: number): Promise<void> {
    await this.assertMaker(ctx);
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        await this.dropDraft(tx, revision);
        await this.o.audit.record(tx, {
          action: "brand.tenant_layer.draft_discard",
          resourceType: "brand_tenant_layer",
          resourceId: ctx.tenantId,
          before: { revision },
        });
      },
      { action: "brand.tenant_layer.draft_discard" },
    );
  }

  /** Propose the draft as it was read; it is gone once the proposal is made. */
  async proposeDraft(
    ctx: KernelContext,
    revision: number,
  ): Promise<{ approvalId: string; version: number }> {
    const d = await this.draft(ctx);
    if (!d || d.revision !== revision) throw new ConflictError("the draft changed; read it again");
    return this.proposeLayer(ctx, d.body, {
      ...(d.packId ? { packId: d.packId } : {}),
      draft: revision,
    });
  }

  private async draftRow(tx: Tx, lock: boolean): Promise<TenantLayerDraft | null> {
    const r = await tx.query<{
      pack_id: string | null;
      body: TenantLayerBody;
      revision: number;
      updated_by: string;
      updated_at: Date;
    }>(
      `select pack_id, body, revision, updated_by, updated_at from brand.tenant_layer_draft
        where tenant_id = $1${lock ? " for update" : ""}`,
      [tx.ctx.tenantId],
    );
    const d = r.rows[0];
    return d
      ? {
          packId: d.pack_id,
          body: d.body,
          revision: d.revision,
          updatedBy: d.updated_by,
          updatedAt: d.updated_at,
        }
      : null;
  }

  private async dropDraft(tx: Tx, revision: number): Promise<void> {
    const r = await tx.query(
      "delete from brand.tenant_layer_draft where tenant_id = $1 and revision = $2 returning 1",
      [tx.ctx.tenantId, revision],
    );
    if (!r.rows.length) throw new ConflictError("the draft changed; read it again");
  }

  private typeface(id: string | undefined): TenantTypeface | null {
    return (id && this.o.typefaces?.find((t) => t.id === id)) || null;
  }

  private portalNameProblem(name: string | undefined): string | null {
    return name === undefined ? null : portalNameProblem(name, this.o.bannedPortalNames);
  }

  /** Propose an earlier version's layer again, under the same guards and maker-checker. */
  async revert(
    ctx: KernelContext,
    toVersion: number,
  ): Promise<{ approvalId: string; version: number }> {
    await this.assertMaker(ctx);
    const target = await this.o.kernel.read(ctx, (tx) => this.loadRow(tx, toVersion, false));
    if (!["active", "superseded"].includes(target.status))
      throw new IpbError("IPB-UX-011", { detail: "a revert targets an applied version" });
    if (target.status === "active")
      throw new IpbError("IPB-UX-011", { detail: "that version is applied already" });
    return this.propose(ctx, target.body, { packId: target.pack_id, revertOf: toVersion });
  }

  /** The applied layer of `ctx`'s tenant, or null. */
  async current(ctx: KernelContext): Promise<TenantLayerVersion | null> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await this.activeRow(tx);
      return r ? toVersion(r) : null;
    });
  }

  /** The tenant's versions, newest first (the history and the revert targets). */
  async history(ctx: KernelContext): Promise<TenantLayerVersion[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<VersionRow>(
        "select * from brand.tenant_layer_version where tenant_id = $1 order by version desc limit 100",
        [ctx.tenantId],
      );
      return r.rows.map(toVersion);
    });
  }

  /**
   * The pack for `ctx`'s tenant with its applied layer (the product default pack and no layer
   * when none is applied). The contrast guard runs again on the colour set served: when the pack
   * changed and the layer's colours no longer pass, the pack's colours are served instead.
   */
  async resolveForTenant(ctx: KernelContext): Promise<AppliedBrand> {
    const { pack, row } = await this.o.kernel.read(ctx, async (tx) => {
      const row = ctx.tenantId === PLATFORM_TENANT_ID ? null : await this.activeRow(tx);
      return { pack: await this.basePack(tx, row?.pack_id), row };
    });
    const min = (await this.o.contrastMinimums?.(ctx)) ?? {};
    const layer = row?.body ?? null;
    const events: AppliedBrand["events"] = [];
    let colours = layerColours(pack.body.tokens.colour, layer);
    let contrast = contrastGuard(this.look(pack.product), colours, min);
    if (!contrast.passed && layer?.colour) {
      events.push({
        code: "tenant_colours_dropped",
        detail: `layer version ${row!.version}: ${contrastMessage(contrast.failures[0]!)}`,
      });
      colours = pack.body.tokens.colour;
      contrast = contrastGuard(this.look(pack.product), colours, min);
    }
    const coloursKept = events.length === 0;
    const typeface = this.typeface(layer?.typeface);
    if (layer?.typeface && !typeface)
      events.push({
        code: "tenant_typeface_dropped",
        detail: `layer version ${row!.version}: ${layer.typeface} is no longer offered`,
      });
    const nameProblem = this.portalNameProblem(layer?.portal_name);
    if (nameProblem)
      events.push({
        code: "tenant_portal_name_dropped",
        detail: `layer version ${row!.version}: ${nameProblem}`,
      });
    return {
      packId: pack.id,
      revisionId: pack.revision_id,
      tenantId: row ? row.tenant_id : null,
      layerVersion: row?.version ?? null,
      body: applyTenantLayer(pack.body, layer, { colours: coloursKept, typeface }),
      favicon: layer?.favicon ?? null,
      letterhead: layer?.letterhead ?? null,
      letterheadText: layer?.letterhead_text
        ? {
            header: layer.letterhead_text.header ?? null,
            footer: layer.letterhead_text.footer ?? null,
          }
        : null,
      cover: layer?.cover ?? null,
      loginMessage: layer?.login_message ?? null,
      domain: layer?.domain ?? null,
      subdomain: layer?.subdomain ?? null,
      typeface,
      portalName: nameProblem ? null : (layer?.portal_name ?? null),
      logoPng: layer?.logo_png
        ? { light: layer.logo_png.light, dark: layer.logo_png.dark ?? null }
        : null,
      contrast,
      events,
    };
  }

  /**
   * Resolve a request by its `Host` header (never `X-Forwarded-Host`), in a context of the
   * platform tenant (the host resolver runs before any tenant is known): a verified tenant domain
   * gives that tenant's pack with its layer, read in that tenant's context; a pack host gives the
   * pack; an unknown host the product default with `noindex` (`IPB-BRD-007`).
   */
  async resolveHost(
    ctx: KernelContext,
    headers: { host: string | null | undefined; forwardedHost?: string | null | undefined },
  ): Promise<{ resolution: HostResolution; brand: AppliedBrand | null }> {
    const { map, fallback } = await this.o.kernel.read(ctx, (tx) =>
      loadHostMap(tx, this.o.brandProduct),
    );
    if (!fallback) throw new NotFoundError("published default brand pack");
    const resolution = resolveHost(map, fallback, headers);
    for (const e of resolution.events) this.o.onHostEvent?.(e);
    if (!resolution.tenantId) return { resolution, brand: null };
    const tenantCtx: KernelContext = {
      tenantId: resolution.tenantId,
      principal: ctx.principal,
      ...(ctx.traceId ? { traceId: ctx.traceId } : {}),
    };
    return { resolution, brand: await this.resolveForTenant(tenantCtx) };
  }

  /** The favicon set of an applied brand: the tenant's favicon or logo, else the pack's logo. */
  async favicons(applied: AppliedBrand): Promise<FaviconSet> {
    const ref = applied.favicon ?? applied.body.logo?.svg ?? null;
    const svg = ref ? new TextDecoder().decode((await this.o.storage.get(ref.key)).body) : null;
    return faviconSet(applied.body, svg, applied.contrast.previews.light.colours.primary);
  }

  /** The approved request's executor: guards again, then apply and ledger in this transaction. */
  private async executeChange(
    tx: Tx,
    payload: Record<string, unknown>,
    request: ApprovalRecord,
  ): Promise<void> {
    const ctx = tx.ctx;
    if (payload.tenantId !== ctx.tenantId)
      throw new IpbError("IPB-UX-011", { detail: "the change belongs to another tenant" });
    const row = await this.loadRow(tx, Number(payload.version), true);
    if (
      row.status !== "pending_approval" ||
      row.approval_id !== request.id ||
      row.digest !== payload.digest ||
      digestOf(row.pack_id, row.body) !== row.digest
    )
      throw new ConflictError("the tenant brand layer no longer matches the approved request");
    const pack = await this.basePack(tx, row.pack_id);
    const layer = await this.check(ctx, pack, row.body);
    const prev = await this.activeRow(tx);
    if (prev)
      await tx.query(
        `update brand.tenant_layer_version set status = 'superseded'
          where tenant_id = $1 and version = $2`,
        [ctx.tenantId, prev.version],
      );
    await tx.query(
      `update brand.tenant_layer_version set status = 'active', activated_at = now()
        where tenant_id = $1 and version = $2`,
      [ctx.tenantId, row.version],
    );
    await tx.query("delete from brand.tenant_host where tenant_id = $1", [ctx.tenantId]);
    let verified = false;
    if (layer.domain) {
      verified = (await this.o.hooks.domainVerified?.(ctx, layer.domain)) ?? false;
      await this.assertHostFree(tx, layer.domain, row.version, pack.id, false, verified);
    }
    // The subdomain is verified when the pack's app host is: its DNS and certificate are the
    // product's own deployment, not the tenant's (PR-LDC-43).
    let subdomainHost: string | null = null;
    if (layer.subdomain) {
      const sub = await this.subdomainHost(tx, pack.id, layer.subdomain);
      subdomainHost = sub.host;
      await this.assertHostFree(tx, sub.host, row.version, pack.id, false, sub.verified);
    }
    await this.o.audit.record(tx, {
      action: row.revert_of ? "brand.tenant_layer.revert" : "brand.tenant_layer.apply",
      resourceType: "brand_tenant_layer",
      resourceId: ctx.tenantId,
      before: { version: prev?.version ?? null, domain: prev?.domain ?? null },
      after: {
        version: row.version,
        pack_id: pack.id,
        fields: layerFields(layer),
        domain: layer.domain ?? null,
        domain_verified: verified,
        subdomain_host: subdomainHost,
        approval_id: request.id,
        revert_of: row.revert_of,
      },
    });
  }

  /**
   * Refuse a host that is a pack host or another tenant's domain (`IPB-BRD-002`). A tenant cannot
   * read another tenant's domains, so the claim is tried: `on conflict do nothing` sees every row
   * whatever the policies. With `probe` the claim is removed again (the proposal); otherwise it
   * stays (the executor), in the transaction that applies the layer.
   */
  private async assertHostFree(
    tx: Tx,
    host: string,
    version: number,
    packId: string,
    probe: boolean,
    verified = false,
  ): Promise<void> {
    const pack = await tx.query("select 1 from brand.host where host = $1", [host]);
    if (pack.rows.length)
      throw new IpbError("IPB-BRD-002", { detail: `${host} is mapped to a brand pack` });
    const own = await tx.query(
      "select 1 from brand.tenant_host where host = $1 and tenant_id = $2",
      [host, tx.ctx.tenantId],
    );
    if (own.rows.length && probe) return;
    const claimed = await tx.query(
      `insert into brand.tenant_host (host, tenant_id, version, pack_id, verified)
       values ($1, $2, $3, $4, $5) on conflict (host) do nothing returning host`,
      [host, tx.ctx.tenantId, version, packId, verified],
    );
    if (!claimed.rows.length)
      throw new IpbError("IPB-BRD-002", { detail: `${host} is another tenant's domain` });
    if (probe)
      await tx.query("delete from brand.tenant_host where host = $1 and tenant_id = $2", [
        host,
        tx.ctx.tenantId,
      ]);
  }

  /**
   * The host a subdomain label serves: `<label>.<the pack's APP host>`. The pack must have exactly
   * one APP host; with none or several there is no single parent and the label is refused
   * (`IPB-BRD-002`). The result is verified when the APP host is.
   */
  private async subdomainHost(
    tx: Tx,
    packId: string,
    label: string,
  ): Promise<{ host: string; verified: boolean }> {
    const r = await tx.query<{ host: string; verified: boolean }>(
      "select host, verified from brand.host where pack_id = $1 and role = 'APP' order by host",
      [packId],
    );
    if (r.rows.length !== 1)
      throw new IpbError("IPB-BRD-002", {
        detail: "a subdomain needs the brand pack to have exactly one app host",
      });
    const parent = r.rows[0]!;
    const host = `${label}.${parent.host}`;
    if (host.length > 253 || normaliseHost(host) !== host)
      throw new IpbError("IPB-BRD-002", { detail: `${host} is not a host name` });
    return { host, verified: parent.verified };
  }

  /** A pending version whose request was rejected, cancelled or expired, or null; refused while one is live. */
  private async stalePending(ctx: KernelContext): Promise<number | null> {
    const pending = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<VersionRow>(
        "select * from brand.tenant_layer_version where tenant_id = $1 and status = 'pending_approval'",
        [ctx.tenantId],
      );
      return r.rows[0] ?? null;
    });
    if (!pending) return null;
    const state = pending.approval_id
      ? (await this.o.approvals.get(ctx, pending.approval_id)).state
      : "cancelled";
    if (!["rejected", "cancelled", "expired"].includes(state))
      throw new ConflictError(
        `brand layer version ${pending.version} is waiting for approval (${pending.approval_id})`,
      );
    return pending.version;
  }

  private async assertSanitisedSvg(ctx: KernelContext, ref: MediaRef, what: string): Promise<void> {
    if (ref.content_type !== "image/svg+xml")
      throw new IpbError("IPB-BRD-001", { detail: `the ${what} is an SVG` });
    const obj = await this.ownObject(ctx, ref);
    if (obj.meta.tags?.[SANITISED_TAG] !== "1")
      throw new IpbError("IPB-BRD-001", {
        detail: `the ${what} was not stored through the SVG sanitiser`,
      });
  }

  private async assertReencodedPng(ctx: KernelContext, ref: MediaRef): Promise<void> {
    await this.assertAsset(ctx, ref, ["image/png"]);
    if ((await this.ownObject(ctx, ref)).meta.tags?.[REENCODED_TAG] !== "1")
      throw new IpbError("IPB-BRD-001", { detail: "the PNG logo was not stored by uploadPng" });
  }

  private async assertAsset(
    ctx: KernelContext,
    ref: MediaRef,
    types: readonly string[],
  ): Promise<void> {
    if (!types.includes(ref.content_type))
      throw new IpbError("IPB-SEC-010", {
        detail: `${ref.content_type} is not one of ${types.join(", ")}`,
      });
    const obj = await this.ownObject(ctx, ref);
    if (obj.meta.contentType && obj.meta.contentType !== ref.content_type)
      throw new IpbError("IPB-SEC-010", { detail: "the stored type differs from the reference" });
  }

  /** The object under the tenant's own key with the referenced checksum (`IPB-STOR-001` otherwise). */
  private async ownObject(ctx: KernelContext, ref: MediaRef) {
    const notFound = () =>
      new IpbError("IPB-STOR-001", { detail: "the asset is not in this tenant's storage" });
    if (!ref.key.startsWith(`tenant/${ctx.tenantId}/`)) throw notFound();
    let obj;
    try {
      obj = await this.o.storage.get(ref.key);
    } catch {
      throw notFound();
    }
    if (sha256Hex(obj.body) !== ref.sha256) throw notFound();
    return obj;
  }

  /** The base pack: a published pack of the product (its default when none is named). */
  private async basePack(tx: Tx, packId?: string): Promise<PackRow> {
    const r = await tx.query<PackRow>(
      `select p.id, p.product, r.id as revision_id, r.body
         from brand.pack p join brand.pack_revision r on r.id = p.published_revision_id
        where p.status = 'published' and p.product = $1
          and (($2::text is null and p.is_default) or p.id = $2)`,
      [this.o.brandProduct, packId ?? null],
    );
    if (!r.rows[0]) throw new NotFoundError("published brand pack of this product");
    return { ...r.rows[0], body: BrandPackBody.parse(r.rows[0].body) };
  }

  private async activeRow(tx: Tx): Promise<VersionRow | null> {
    const r = await tx.query<VersionRow>(
      "select * from brand.tenant_layer_version where tenant_id = $1 and status = 'active'",
      [tx.ctx.tenantId],
    );
    return r.rows[0] ?? null;
  }

  private async loadRow(tx: Tx, version: number, lock: boolean): Promise<VersionRow> {
    const r = await tx.query<VersionRow>(
      `select * from brand.tenant_layer_version where tenant_id = $1 and version = $2${lock ? " for update" : ""}`,
      [tx.ctx.tenantId, version],
    );
    if (!r.rows[0]) throw new NotFoundError("tenant brand layer version");
    return r.rows[0];
  }
}
