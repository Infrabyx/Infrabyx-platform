// A tenant's legal entities (EquatorCl PR-EQ-049; IPB-02): the one writer of `tenancy.legal_entity`.
// An ORG_OWNER or ORG_ADMIN, as a named user in the tenant, adds an entity and changes its name;
// each writes its ledger entry in the same transaction. `createIn` and `renameIn` run in the
// caller's transaction, for a product that adds the entity together with a record of its own.
// An entity is never deleted here: approvals, ecosystem ids and records refer to it.
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { newId } from "@infrabyx/crypto";
import { ConflictError, NotFoundError } from "./errors.js";

/** Who may add a legal entity or change its name. */
export const LEGAL_ENTITY_ROLES: readonly string[] = ["ORG_OWNER", "ORG_ADMIN"];

export interface LegalEntity {
  id: string;
  name: string;
  createdAt: string;
}

const ENTITY_ID = /^ent_[0-9A-HJKMNP-TV-Z]{26}$/;

/** The name as stored: one line of 2 to 200 characters, with no control or direction characters. */
export function legalEntityName(value: string): string {
  const name = value.normalize("NFC").trim();
  if (/[\p{Cc}\p{Zl}\p{Zp}\u061c\u200e\u200f\u202a-\u202e\u2066-\u2069]/u.test(name))
    throw new RangeError("a legal entity's name is one line of plain text");
  const length = [...name].length;
  if (length < 2 || length > 200)
    throw new RangeError("a legal entity's name is 2 to 200 characters");
  return name;
}

function assertManager(ctx: KernelContext): string {
  if (ctx.scope === "platform" || !ctx.tenantId || ctx.principal.type !== "user")
    throw new IpbError("IPB-SEC-005", {
      detail: "a legal entity is changed in its tenant by a named user",
    });
  if (!ctx.principal.roles.some((r) => LEGAL_ENTITY_ROLES.includes(r)))
    throw new IpbError("IPB-UX-011", { detail: `needs one of ${LEGAL_ENTITY_ROLES.join(", ")}` });
  return ctx.tenantId;
}

interface Row {
  id: string;
  name: string;
  created_at: Date;
}
const toEntity = (r: Row): LegalEntity => ({
  id: r.id,
  name: r.name,
  createdAt: r.created_at.toISOString(),
});

export class LegalEntities {
  constructor(private readonly o: { kernel: MutationKernel; audit: AuditSink }) {}

  /** Add a legal entity to the tenant. */
  async create(ctx: KernelContext, d: { name: string }): Promise<LegalEntity> {
    assertManager(ctx);
    return this.o.kernel.mutate(ctx, (tx) => this.createIn(tx, d), {
      action: "tenancy.legal_entity.create",
    });
  }

  /** `create` in the caller's transaction. */
  async createIn(tx: Tx, d: { name: string }): Promise<LegalEntity> {
    const tenantId = assertManager(tx.ctx);
    const name = legalEntityName(d.name);
    const r = await tx.query<Row>(
      `insert into tenancy.legal_entity (id, tenant_id, name) values ($1, $2, $3)
       returning id, name, created_at`,
      [newId("ent"), tenantId, name],
    );
    const entity = toEntity(r.rows[0]!);
    await this.o.audit.record(tx, {
      action: "tenancy.legal_entity.create",
      resourceType: "legal_entity",
      resourceId: entity.id,
      before: null,
      after: { name },
    });
    return entity;
  }

  /** Change an entity's name; the ledger keeps the old one. Refused when nothing would change. */
  async rename(ctx: KernelContext, id: string, d: { name: string }): Promise<LegalEntity> {
    assertManager(ctx);
    return this.o.kernel.mutate(ctx, (tx) => this.renameIn(tx, id, d), {
      action: "tenancy.legal_entity.rename",
    });
  }

  /** `rename` in the caller's transaction. */
  async renameIn(tx: Tx, id: string, d: { name: string }): Promise<LegalEntity> {
    const tenantId = assertManager(tx.ctx);
    const name = legalEntityName(d.name);
    if (!ENTITY_ID.test(id)) throw new NotFoundError("legal entity");
    const current = await tx.query<Row>(
      `select id, name, created_at from tenancy.legal_entity
        where tenant_id = $1 and id = $2 and deleted_at is null for update`,
      [tenantId, id],
    );
    const before = current.rows[0];
    if (!before) throw new NotFoundError("legal entity");
    if (before.name === name) throw new ConflictError("the legal entity already has that name");
    await tx.query("update tenancy.legal_entity set name = $3 where tenant_id = $1 and id = $2", [
      tenantId,
      id,
      name,
    ]);
    await this.o.audit.record(tx, {
      action: "tenancy.legal_entity.rename",
      resourceType: "legal_entity",
      resourceId: id,
      before: { name: before.name },
      after: { name },
    });
    return toEntity({ ...before, name });
  }

  /** The tenant's entities, oldest first, for any principal of the tenant. */
  async list(ctx: KernelContext): Promise<LegalEntity[]> {
    return this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<Row>(
        `select id, name, created_at from tenancy.legal_entity
          where tenant_id = $1 and deleted_at is null order by created_at, id`,
        [ctx.tenantId],
      );
      return r.rows.map(toEntity);
    });
  }
}
