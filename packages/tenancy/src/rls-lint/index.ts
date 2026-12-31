// RLS lint (IPB-02-12, IPB-09 §09.4.2, PL1 plan §7.3): catalog checks against a database with
// every migration applied. Also used at boot to validate module manifests (IPB-01-10, IPB-MOD-001).
import { IpbError } from "@infrabyx/contracts/errors";
import type { ModuleManifest } from "@infrabyx/contracts/modules";

export interface Queryable {
  query<R = Record<string, unknown>>(
    text: string,
    params?: readonly unknown[],
  ): Promise<{ rows: R[] }>;
}

export interface RlsFinding {
  rule:
    | "rls-enabled"
    | "rls-forced"
    | "tenant-policy"
    | "security-invoker-view"
    | "no-auth-schema"
    | "no-bypassrls"
    | "definer-function"
    | "external-read"
    | "sealed-store";
  object: string;
  message: string;
}

export interface RlsLintOptions {
  /** Schemas to check; default every non-system schema. */
  schemas?: readonly string[];
  /** Extra tables required to have RLS (module manifests' rlsTables). */
  rlsTables?: readonly string[];
  /** SECURITY DEFINER functions app_rw/app_ro may execute ("schema.name"). */
  allowDefiners?: readonly string[];
  /** Roles allowed to hold SUPERUSER/BYPASSRLS (the bootstrap owner). */
  allowPrivilegedRoles?: readonly string[];
}

export const DEFAULT_ALLOWED_DEFINERS = [
  "tenancy.breakglass_active",
  // Break-glass visible to the tenant (tenancy/0009, R1-D-28): they write only the tenant's own row.
  "tenancy.breakglass_touch",
  "tenancy.breakglass_claim_notices",
  // A scoped break-glass (tenancy/0016, R1-D-75): an active grant's own scope, nothing else.
  "tenancy.breakglass_scope",
  // Support access (tenancy/0017, R1-D-76): records a read only under the principal's own grant.
  "tenancy.support_read_record",
  // Sandbox tenants (tenancy/0018, R1-D-87): the transaction's own tenant's flag, nothing else.
  "tenancy.tenant_sandbox",
  // Tenant entitlements (tenancy/0020, R1-D-107): the transaction's own tenant's status of a SKU;
  // and the lapse sweep's list, which returns nothing outside a platform context.
  "tenancy.entitlement_status",
  "tenancy.entitlement_lapses_due",
  // Licences of the Operations Hub and the trial (tenancy/0062, R1-D-772): the ceiling of a meter and
  // whether a module is licensed, for the transaction's own tenant; and the sweep's list, which
  // returns nothing outside a platform context.
  "tenancy.entitlement_limit",
  // Yes or no: whether the grant lists every legal entity (tenancy/0069, R1-D-823).
  "tenancy.external_covers_every_entity",
  // The same, with 0 for a meter that a newer licence leaves out (tenancy/0067, R1-D-819).
  "tenancy.entitlement_limit_kept",
  "tenancy.entitlement_module",
  "tenancy.entitlement_lapses_open",
  "tenancy.licence_notices_due",
  // The same list, and also grants that ended before the day of their withdrawal (tenancy/0064, R1-D-778).
  "tenancy.entitlement_lapses_now",
  // An inbox's JWS readers (tenancy/0028, R1-D-280): whether the transaction's roles may read it,
  // and one event's JWS of the transaction's own tenant to a reader role, 42501 to anyone else.
  "tenancy.eco_inbox_jws_readable",
  "tenancy.eco_inbox_jws",
  // A partner's original signed body (tenancy/0029, R1-D-281): one event's original of the
  // transaction's own tenant to the same reader roles as its JWS, 42501 to anyone else.
  "tenancy.eco_inbox_original",
  // The tenant's own decision on a scoped break-glass grant (tenancy/0031, R1-D-284): the scoped
  // grants of the transaction's own tenant that are requested or active, nothing outside a tenant.
  "tenancy.breakglass_tenant_pending",
  // The scoped grants the transaction's own tenant has decided on (tenancy/0034, R1-D-355): joined
  // to that tenant's own decision rows, nothing outside a tenant context or for the platform side.
  "tenancy.breakglass_tenant_decided",
  // The grants scoped to or used in the transaction's own tenant (tenancy/0044, R1-D-565): nothing
  // outside a tenant context or for the platform side.
  "tenancy.breakglass_tenant_log",
  // Staff elevation (tenancy/0043, R1-D-560): the modules and access of an open grant, only to its own
  // actor in its own tenant.
  "tenancy.elevation_scope",
  // For the triggers of an erasure (tenancy/0052; R1-D-667): the entry of the register for an erasure
  // of the transaction's own tenant; whether a restore is marked; whether the caller holds a role.
  "tenancy.erasure_register_entry",
  "tenancy.erasure_restoring",
  "tenancy.erasure_role_held",
  // One row's captured changes (audit/0014, R1-D-650): the transaction's own tenant's, as the
  // table's own policy lets both roles read them; nothing without a tenant.
  "audit.row_changes",
  // Erasing a workspace (tenancy/0054; R1-D-674): whether the transaction's own workspace is closed;
  // how many of its rows a table has, and their removal, only in a batch of its own erasure.
  "tenancy.workspace_closed",
  "tenancy.erasure_count",
  "tenancy.erasure_rows",
  // The end of the ledger's oldest part (audit/0018; R1-D-826): lines that are older than eight years, only
  // of the transaction's own tenant, in a cut that two people decided and that has begun.
  "audit.ledger_cut_rows",
];
const SYSTEM = "('pg_catalog', 'information_schema', 'pg_toast')";

export async function lintRls(db: Queryable, o: RlsLintOptions = {}): Promise<RlsFinding[]> {
  const findings: RlsFinding[] = [];
  const schemaFilter = o.schemas
    ? "n.nspname = any($1::text[])"
    : `n.nspname not in ${SYSTEM} and n.nspname not like 'pg_temp%'`;
  const params = o.schemas ? [o.schemas] : [];

  const tables = await db.query<{
    name: string;
    rls: boolean;
    force: boolean;
    has_tenant: boolean;
    tenant_policy: boolean;
  }>(
    `select n.nspname || '.' || c.relname as name, c.relrowsecurity as rls, c.relforcerowsecurity as force,
            exists (select 1 from pg_attribute a where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped) as has_tenant,
            exists (select 1 from pg_policy p where p.polrelid = c.oid
                     and (coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')) like '%app.tenant_id%') as tenant_policy
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p') and ${schemaFilter}`,
    params,
  );
  const required = new Set(o.rlsTables ?? []);
  for (const t of tables.rows) {
    if (!t.has_tenant && !required.has(t.name)) continue;
    if (!t.rls)
      findings.push({
        rule: "rls-enabled",
        object: t.name,
        message: "row level security is not enabled",
      });
    if (!t.force)
      findings.push({
        rule: "rls-forced",
        object: t.name,
        message: "row level security is not forced",
      });
    if (!t.tenant_policy)
      findings.push({
        rule: "tenant-policy",
        object: t.name,
        message: "no policy references app.tenant_id",
      });
  }
  for (const name of required) {
    if (!tables.rows.some((t) => t.name === name))
      findings.push({ rule: "rls-enabled", object: name, message: "listed table does not exist" });
  }

  const views = await db.query<{ name: string; invoker: boolean }>(
    `select n.nspname || '.' || c.relname as name,
            coalesce('security_invoker=true' = any(c.reloptions) or 'security_invoker=on' = any(c.reloptions), false) as invoker
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind = 'v' and ${schemaFilter}
        and exists (select 1 from pg_depend d join pg_rewrite rw on rw.oid = d.objid
                      join pg_class src on src.oid = d.refobjid
                     where rw.ev_class = c.oid and src.relrowsecurity)`,
    params,
  );
  for (const v of views.rows) {
    if (!v.invoker)
      findings.push({
        rule: "security-invoker-view",
        object: v.name,
        message: "view over an RLS table must be security_invoker",
      });
  }

  const auth = await db.query<{ name: string }>(
    `select n.nspname || '.' || c.relname || ':' || p.polname as name
       from pg_policy p join pg_class c on c.oid = p.polrelid join pg_namespace n on n.oid = c.relnamespace
      where (coalesce(pg_get_expr(p.polqual, p.polrelid), '') || coalesce(pg_get_expr(p.polwithcheck, p.polrelid), '')) ~ '\\mauth\\.'`,
  );
  for (const a of auth.rows)
    findings.push({
      rule: "no-auth-schema",
      object: a.name,
      message: "policy references the auth schema (Supabase, IPB-01 §01.4.11)",
    });

  const allowRoles = new Set(o.allowPrivilegedRoles ?? []);
  const roles = await db.query<{ rolname: string; super: boolean; bypass: boolean }>(
    `select rolname, rolsuper as super, rolbypassrls as bypass from pg_roles
      where (rolsuper or rolbypassrls) and rolname not like 'pg\\_%' and rolname <> current_user`,
  );
  for (const r of roles.rows) {
    if (!allowRoles.has(r.rolname))
      findings.push({
        rule: "no-bypassrls",
        object: r.rolname,
        message: `role has ${r.super ? "SUPERUSER" : "BYPASSRLS"}`,
      });
  }
  const appRoles = await db.query<{ rolname: string }>(
    "select rolname from pg_roles where rolname in ('app_rw', 'app_ro', 'app_migrate') and (rolsuper or rolbypassrls)",
  );
  for (const r of appRoles.rows)
    findings.push({
      rule: "no-bypassrls",
      object: r.rolname,
      message: "application roles never bypass RLS (IPB-02-12)",
    });

  // `svc_access_reader` (tenancy/0051) reads past the tenant's policy; only its own functions may be it.
  const readers = await db.query<{ rolname: string }>(
    `select r.rolname from pg_roles r, pg_roles s
      where s.rolname = 'svc_access_reader' and r.oid <> s.oid
        and (r.rolname in ('app_rw', 'app_ro', 'app_external', 'app_migrate') or r.rolname like 'svc\\_%')
        and pg_has_role(r.oid, s.oid, 'MEMBER')`,
  );
  for (const r of readers.rows)
    findings.push({
      rule: "no-bypassrls",
      object: r.rolname,
      message: "is a member of svc_access_reader, which reads past the tenant's policy",
    });

  const external = (
    await db.query<{ ok: boolean }>(
      "select exists (select 1 from pg_roles where rolname = 'app_external') as ok",
    )
  ).rows[0]?.ok;
  const allowDef = new Set(o.allowDefiners ?? DEFAULT_ALLOWED_DEFINERS);
  const definers = await db.query<{ name: string }>(
    `select n.nspname || '.' || p.proname as name
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where p.prosecdef and ${schemaFilter}
        and (has_function_privilege('app_rw', p.oid, 'execute') or has_function_privilege('app_ro', p.oid, 'execute')
             ${external ? "or has_function_privilege('app_external', p.oid, 'execute')" : ""})`,
    params,
  );
  for (const d of definers.rows) {
    if (!allowDef.has(d.name))
      findings.push({
        rule: "definer-function",
        object: d.name,
        message: "SECURITY DEFINER function executable by app_rw/app_ro is not allow-listed",
      });
  }
  if (external) findings.push(...(await lintExternal(db, schemaFilter, params)));
  findings.push(...(await lintSealed(db)));
  return findings;
}

/**
 * Sealed stores (tenancy/0042, PR-EQ-027), whatever `schemas` names: `register_sealed_store` checks a
 * schema once, and a later grant, role membership, capture, view or function could open it again.
 */
async function lintSealed(db: Queryable): Promise<RlsFinding[]> {
  const there = await db.query<{ ok: boolean; capture: boolean }>(
    `select to_regclass('tenancy.sealed_store') is not null as ok,
            to_regclass('audit.capture_table') is not null as capture`,
  );
  if (!there.rows[0]?.ok) return [];
  const findings: RlsFinding[] = [];
  const add = (object: string, message: string) =>
    findings.push({ rule: "sealed-store", object, message });
  const APP = `(r.rolname in ('app_rw', 'app_ro', 'app_external', 'capture_writer') or r.rolname like 'svc\\_%')`;

  const roles = await db.query<{ rolname: string }>(
    `select rolname from pg_roles r
      where rolname like 'sealed\\_%'
        and (rolcanlogin or rolsuper or rolbypassrls or rolcreaterole or rolcreatedb or rolreplication
             or exists (select 1 from pg_auth_members m where m.member = r.oid))`,
  );
  for (const r of roles.rows)
    add(r.rolname, "a sealed store's role logs in, has an elevated right or belongs to a role");
  const members = await db.query<{ member: string; role: string }>(
    `select r.rolname as member, s.rolname as role from pg_roles r, pg_roles s
      where s.rolname like 'sealed\\_%' and ${APP} and pg_has_role(r.oid, s.oid, 'MEMBER')`,
  );
  for (const m of members.rows) add(m.member, `is a member of ${m.role}`);

  const rights = await db.query<{ role: string; object: string }>(
    `select r.rolname as role, n.nspname as object
       from tenancy.sealed_store s join pg_namespace n on n.nspname = s.schema_name
       join pg_roles r on ${APP} or (r.rolname like 'sealed\\_%' and r.rolname <> 'sealed_' || s.store)
      where has_schema_privilege(r.oid, n.oid, 'USAGE') or has_schema_privilege(r.oid, n.oid, 'CREATE')
     union
     select r.rolname, n.nspname || '.' || c.relname
       from tenancy.sealed_store s join pg_namespace n on n.nspname = s.schema_name
       join pg_class c on c.relnamespace = n.oid and c.relkind in ('r', 'p', 'v', 'm', 'f')
       join pg_roles r on ${APP} or (r.rolname like 'sealed\\_%' and r.rolname <> 'sealed_' || s.store)
      where has_table_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE, DELETE, TRUNCATE')
         or has_any_column_privilege(r.oid, c.oid, 'SELECT, INSERT, UPDATE')`,
  );
  for (const x of rights.rows) add(x.object, `${x.role} has a right in a sealed store`);

  const tables = await db.query<{ name: string }>(
    `select n.nspname || '.' || c.relname as name
       from tenancy.sealed_store s join pg_namespace n on n.nspname = s.schema_name
       join pg_class c on c.relnamespace = n.oid
      where c.relkind in ('v', 'm', 'f')
         or (c.relkind in ('r', 'p')
             and (not c.relrowsecurity or not c.relforcerowsecurity
                  or not exists (select 1 from pg_attribute a
                                  where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)))`,
  );
  for (const t of tables.rows)
    add(t.name, "a sealed store holds only tables with tenant_id and forced row level security");
  const views = await db.query<{ name: string }>(
    `select distinct vn.nspname || '.' || v.relname as name
       from tenancy.sealed_store s join pg_namespace n on n.nspname = s.schema_name
       join pg_class c on c.relnamespace = n.oid
       join pg_depend d on d.refobjid = c.oid and d.classid = 'pg_rewrite'::regclass
       join pg_rewrite w on w.oid = d.objid
       join pg_class v on v.oid = w.ev_class and v.oid <> c.oid
       join pg_namespace vn on vn.oid = v.relnamespace
      where vn.nspname <> n.nspname`,
  );
  for (const v of views.rows) add(v.name, "a view outside a sealed store reads it");
  const definers = await db.query<{ name: string }>(
    `select pn.nspname || '.' || p.proname as name
       from tenancy.sealed_store s cross join pg_proc p
       join pg_namespace pn on pn.oid = p.pronamespace
      where case when p.prosecdef and p.prokind in ('f', 'p')
                 then pg_get_functiondef(p.oid) ~ ('\\m' || s.schema_name || '\\M') else false end`,
  );
  for (const f of definers.rows) add(f.name, "a SECURITY DEFINER function names a sealed store");
  if (there.rows[0].capture) {
    const captured = await db.query<{ name: string }>(
      `select t.rel_name as name from audit.capture_table t
         join tenancy.sealed_store s on split_part(t.rel_name, '.', 1) = s.schema_name`,
    );
    for (const c of captured.rows)
      add(c.name, "capture copies a sealed store's rows where app_rw reads them");
  }
  return findings;
}

/**
 * The external read role (tenancy/0010, R1-D-29): app_external only SELECTs, belongs to no role,
 * reads no view, and every table it may read has forced RLS and a RESTRICTIVE select policy for it
 * calling `tenancy.external_allows(...)` or `tenancy.external_grant_active()`, so the grant's scope
 * holds whatever permissive policies the table has.
 */
async function lintExternal(
  db: Queryable,
  schemaFilter: string,
  params: unknown[],
): Promise<RlsFinding[]> {
  const findings: RlsFinding[] = [];
  const add = (object: string, message: string) =>
    findings.push({ rule: "external-read", object, message });
  const writes = await db.query<{ name: string }>(
    `select n.nspname || '.' || c.relname as name
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p', 'v', 'm', 'f') and ${schemaFilter}
        and (has_table_privilege('app_external', c.oid, 'INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER')
             or has_any_column_privilege('app_external', c.oid, 'INSERT, UPDATE, REFERENCES'))`,
    params,
  );
  for (const w of writes.rows) add(w.name, "app_external may only SELECT");
  const reads = await db.query<{
    name: string;
    kind: string;
    rls: boolean;
    force: boolean;
    restrictive: boolean;
  }>(
    `select n.nspname || '.' || c.relname as name, c.relkind::text as kind,
            c.relrowsecurity as rls, c.relforcerowsecurity as force,
            exists (select 1 from pg_policy p
                     where p.polrelid = c.oid and not p.polpermissive and p.polcmd in ('r', '*')
                       and ((select oid from pg_roles where rolname = 'app_external') = any (p.polroles)
                            or 0::oid = any (p.polroles))
                       and coalesce(pg_get_expr(p.polqual, p.polrelid), '') ~ 'external_(allows|grant_active)\\(') as restrictive
       from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p', 'v', 'm', 'f') and ${schemaFilter}
        and has_any_column_privilege('app_external', c.oid, 'SELECT')
        and not (n.nspname = 'tenancy' and c.relname = 'external_grant')`,
    params,
  );
  for (const r of reads.rows) {
    if (r.kind !== "r" && r.kind !== "p") {
      add(r.name, "app_external reads tables under their restrictive policies, never a view");
      continue;
    }
    if (!r.rls || !r.force) add(r.name, "a table app_external reads needs forced RLS");
    if (!r.restrictive)
      add(
        r.name,
        "a table app_external reads needs a RESTRICTIVE select policy calling tenancy.external_allows()",
      );
  }
  const member = await db.query<{ rolname: string }>(
    `select r.rolname from pg_auth_members a join pg_roles r on r.oid = a.roleid
      where a.member = (select oid from pg_roles where rolname = 'app_external')`,
  );
  for (const m of member.rows) add("app_external", `app_external is a member of ${m.rolname}`);
  return findings;
}

/** Boot check (@IPB-01-AT-16): every manifest rlsTables entry has RLS enabled, forced and a tenant policy. */
export async function assertManifestsRls(
  db: Queryable,
  manifests: readonly ModuleManifest[],
): Promise<void> {
  const rlsTables = manifests.flatMap((m) => m.rlsTables);
  if (rlsTables.length === 0) return;
  const schemas = [...new Set(rlsTables.map((t) => t.split(".")[0] as string))];
  const findings = (await lintRls(db, { schemas, rlsTables })).filter(
    (f) =>
      rlsTables.includes(f.object) &&
      (f.rule === "rls-enabled" || f.rule === "rls-forced" || f.rule === "tenant-policy"),
  );
  if (findings.length) {
    throw new IpbError("IPB-MOD-001", {
      detail: findings.map((f) => `${f.object}: ${f.message}`).join("; "),
      meta: { tables: [...new Set(findings.map((f) => f.object))] },
    });
  }
}
