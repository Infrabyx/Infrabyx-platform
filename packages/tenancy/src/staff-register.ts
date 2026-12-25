// The platform's list of its own staff, kept from the staff realm (LawDocsComply PR-LDC-83; R1-D-640).
// `StaffKeys`, `staffAccessReadiness` and the notices to officers read `tenancy.membership` of the
// platform tenant. A product whose people and platform roles live only in the identity provider had
// nobody there. This job reads them from the realm and enters who came, changes whose roles changed,
// and takes out who left or was switched off, each with its own ledger entry.
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import type { IdentityPort, IdentityStaffMember } from "@infrabyx/contracts/ports";
import { isPlatformRole } from "@infrabyx/contracts/roles";
import { newId } from "@infrabyx/crypto";
import { PLATFORM_TENANT_ID } from "./context.js";

/** The job's own context: a service principal, which can neither ask for access nor approve it. */
export const staffRegisterContext = (principalId = "svc_staff_register"): KernelContext => ({
  tenantId: PLATFORM_TENANT_ID,
  scope: "platform",
  principal: { id: principalId, type: "service", roles: ["PLT_SECURITY_OFFICER"] },
});

export interface StaffRegisterOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  /** The staff realm's IDENTITY adapter. */
  identity: Pick<IdentityPort, "staffMembers">;
}

export interface StaffRegisterResult {
  /** People with a platform role and an account that is switched on. */
  people: number;
  /** User ids. */
  entered: string[];
  changed: string[];
  left: string[];
  /** Users the platform itself has disabled or deleted: never entered again by this job. */
  inactive: string[];
  /** Accounts of the realm whose subject belongs to a service here: left as they are. Look at each. */
  conflicts: string[];
  /** Among `left`: who still holds a named function of the platform. End it (`TenantFunctions`). */
  functionsToEnd: string[];
}

interface Member {
  id: string;
  idp_subject: string;
  type: string;
  status: string;
  roles: string[] | null;
  functions: number;
  active_functions: number;
}

const sorted = (r: readonly string[]) => [...new Set(r)].sort();
const same = (a: readonly string[], b: readonly string[]) => sorted(a).join() === sorted(b).join();

/**
 * Use it only where the staff realm decides who the platform's people are, as it does when a
 * product takes platform roles from the token: whoever administers the realm then decides who is on
 * this list, and with it who may approve emergency access. Where platform roles are given in
 * `tenancy.membership`, leave it out; it would replace them.
 */
export class StaffRegister {
  constructor(private readonly o: StaffRegisterOptions) {}

  /**
   * Run it in the hourly staff job, before `StaffKeys.sync`. It changes nothing and throws when the
   * realm cannot be read in full, or lists no platform administrator who can sign in: that is a
   * wrong realm or tenant far sooner than a platform without one. For the same reason it refuses
   * (`many_leave`) when no present administrator would stay one, or when more than two people and more
   * than half of the list would leave; once somebody has looked, `acceptManyLeaving` lets that run.
   */
  async sync(
    ctx: KernelContext = staffRegisterContext(),
    o: { acceptManyLeaving?: boolean } = {},
  ): Promise<StaffRegisterResult> {
    if (ctx.scope !== "platform" || ctx.tenantId !== PLATFORM_TENANT_ID)
      throw new IpbError("IPB-SEC-005", { detail: "staff are read in the platform context" });
    if (!this.o.identity.staffMembers)
      throw new IpbError("IPB-PORT-001", {
        detail: "the IDENTITY adapter cannot list staff",
        meta: { reason: "unsupported" },
      });
    const action = "security.staff_register.read";
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        // One run at a time, and the realm is read inside it: a run that read it before another one
        // would otherwise bring back who has left since.
        await tx.query("select pg_advisory_xact_lock(hashtext('tenancy.staff_register'))");
        return this.keep(tx, await this.staff(), action, o.acceptManyLeaving === true);
      },
      { action },
    );
  }

  private async staff(): Promise<IdentityStaffMember[]> {
    const listed = await this.o.identity.staffMembers!(PLATFORM_TENANT_ID);
    const staff = listed.filter((p) => p.enabled && p.roles.length > 0);
    if (!staff.some((p) => p.roles.includes("PLT_SUPER_ADMIN")))
      throw new IpbError("IPB-IDN-001", {
        detail: "the realm lists no platform administrator: nothing was changed",
        meta: { reason: "no_administrator" },
      });
    return staff;
  }

  private async keep(
    tx: Tx,
    staff: readonly IdentityStaffMember[],
    action: string,
    acceptManyLeaving: boolean,
  ): Promise<StaffRegisterResult> {
    const { rows } = await tx.query<Member>(
      `select u.id, u.idp_subject, u.type, u.status, m.roles,
              (select count(*)::int from tenancy.function_assignment f
                where f.tenant_id = $1 and f.user_id = u.id) as functions,
              (select count(*)::int from tenancy.function_assignment f
                where f.tenant_id = $1 and f.user_id = u.id and f.revoked_at is null) as active_functions
         from tenancy."user" u
         left join tenancy.membership m on m.user_id = u.id and m.tenant_id = $1
        where (u.type = 'user' and m.user_id is not null) or u.idp_subject = any($2)
        order by u.id`,
      [PLATFORM_TENANT_ID, staff.map((p) => p.sub)],
    );
    const bySub = new Map(rows.map((r) => [r.idp_subject, r]));
    const out: StaffRegisterResult = {
      people: staff.length,
      entered: [],
      changed: [],
      left: [],
      inactive: [],
      conflicts: [],
      functionsToEnd: [],
    };
    const subs = new Set(staff.map((p) => p.sub));
    // A member without a platform role is somebody the platform entered for another reason.
    const present = rows.filter((r) => r.type === "user" && r.roles?.some(isPlatformRole));
    const leaving = present.filter((r) => !subs.has(r.idp_subject));
    const admin = (roles: readonly string[] | null | undefined) =>
      roles?.includes("PLT_SUPER_ADMIN") === true;
    const rolesIn = new Map(staff.map((p) => [p.sub, p.roles]));
    const admins = present.filter((r) => admin(r.roles) && r.status === "active");
    const noneStays = admins.length > 0 && !admins.some((r) => admin(rolesIn.get(r.idp_subject)));
    if (!acceptManyLeaving && (noneStays || leaving.length > Math.max(2, present.length / 2)))
      throw new IpbError("IPB-IDN-001", {
        detail: "too many of the platform's people would leave the list: nothing was changed",
        meta: { reason: "many_leave", present: present.length, leaving: leaving.length },
      });
    const record = (what: string, id: string, before: string[] | null, after: string[]) =>
      this.o.audit.record(tx, {
        action: `security.staff_register.${what}`,
        resourceType: "staff_member",
        resourceId: id,
        ...(before ? { before: { roles: before } } : {}),
        after: { roles: after },
      });
    for (const p of staff) {
      const known = bySub.get(p.sub);
      const had = known?.roles ?? null;
      if (known && known.type !== "user") {
        out.conflicts.push(known.id);
        continue;
      }
      if (known && known.status !== "active") {
        out.inactive.push(known.id);
        continue;
      }
      // Other roles of a member are not the realm's to give or take.
      const roles = sorted([...(had ?? []).filter((r) => !isPlatformRole(r)), ...p.roles]);
      if (had && same(had, roles)) continue;
      const id = known?.id ?? newId("usr");
      if (!known)
        await tx.query('insert into tenancy."user" (id, idp_subject) values ($1, $2)', [id, p.sub]);
      await tx.query(
        `insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, $3)
           on conflict (tenant_id, user_id) do update set roles = excluded.roles`,
        [PLATFORM_TENANT_ID, id, roles],
      );
      (had ? out.changed : out.entered).push(id);
      await record(had ? "changed" : "entered", id, had, roles);
    }
    for (const r of leaving) {
      const others = r.roles!.filter((x) => !isPlatformRole(x));
      // The person's row and the history of their keys stay, and where the history of a named function
      // refers to the membership, so does that, without a role.
      const stays = others.length > 0 || r.functions > 0;
      await tx.query(
        stays
          ? "update tenancy.membership set roles = $3 where tenant_id = $1 and user_id = $2"
          : "delete from tenancy.membership where tenant_id = $1 and user_id = $2",
        [PLATFORM_TENANT_ID, r.id, ...(stays ? [others] : [])],
      );
      out.left.push(r.id);
      if (r.active_functions > 0) out.functionsToEnd.push(r.id);
      await record("left", r.id, r.roles, others);
    }
    await this.o.audit.record(tx, {
      action,
      resourceType: "staff_register",
      resourceId: PLATFORM_TENANT_ID,
      after: {
        people: out.people,
        entered: out.entered.length,
        changed: out.changed.length,
        left: out.left.length,
        inactive: out.inactive.length,
        conflicts: out.conflicts.length,
        functions_to_end: out.functionsToEnd.length,
      },
    });
    return out;
  }
}
