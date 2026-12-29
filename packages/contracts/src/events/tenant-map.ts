// One entry of the tenant map (Ecosystem Spec §4.1, entity 36 of §5.2; Operations Hub PR-OH-50,
// R1-D-744): `GET /v1/tenant-map` of a product tells an authorised counterpart which organisation a
// tenant belongs to. The Spec gives the content but not every name: what it names is read here. The
// values of `status`, the names of the effective dates and of the white-label link are proposed as
// PR-092; until they are filed, other fields pass through untouched and nothing may depend on them.
import { z } from "zod";
import { PROVISIONING_ENVIRONMENTS } from "./provisioning.js";

export const TenantMapEntry = z
  .object({
    tenantid: z.string().regex(/^tnt_[0-9A-HJKMNP-TV-Z]{26}$/),
    org_id: z.string().min(1).max(128),
    environment: z.enum(PROVISIONING_ENVIRONMENTS),
    /** The product's own word for now. A value you do not know means: not active. */
    status: z.string().min(1).max(64),
    /** Spec v1.2: the brand under which the tenant is served. */
    brand_pack_id: z.string().min(1).max(128).nullable().optional(),
  })
  .loose();
export type TenantMapEntry = z.infer<typeof TenantMapEntry>;
