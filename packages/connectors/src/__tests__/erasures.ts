// An `Erasures` of @infrabyx/tenancy on a test database, with the people and the passing of time that
// an erasure needs (PR-LD-17, PR-LD-24). For the tests of the handlers in this package.
import type { ErasureHandler, ErasureKind, SignedErasureReport } from "@infrabyx/contracts";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { VerifiedClaims } from "@infrabyx/contracts/ports";
import { LOCAL_KMS_KEYS, LocalKms, newId } from "@infrabyx/crypto";
import { ErasureRegister, ErasureRestore, Erasures } from "@infrabyx/tenancy";
import {
  MemoryStorage,
  platformContext,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";

const DECISION = "R1-D-900";
const PRODUCT = "lawdocs";
export interface ErasureRef {
  id: string;
  tenantId: string;
}

export async function erasureBench() {
  const db: TestDatabase = await startPostgres();
  const kms = new LocalKms();
  const [A, B] = [newId("tnt"), newId("tnt")];
  const [ADMIN, CHECK, OFFICER] = [newId("usr"), newId("usr"), newId("usr")];
  const [OWNER, CHECK2] = [newId("usr"), newId("usr")];
  const role = (id: string) =>
    id === ADMIN ? "ORG_ADMIN" : id === OWNER ? "ORG_OWNER" : "ORG_CHECKER";
  const at = (id: string): KernelContext =>
    id === OFFICER
      ? platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", id)
      : withTenant(A, [role(id)], { principal: { id, subject: `sub-${id}` } });
  const claims = (id: string): VerifiedClaims => ({
    sub: `sub-${id}`,
    uid: id,
    tid: A,
    typ: "user",
    roles: [role(id)] as never,
    acr: "aal3",
    amr: ["pwd", "hwk"],
    auth_time: Math.floor(Date.now() / 1000),
    iat: 1,
    exp: 9_999_999_999,
  });
  const service = (tenantId: string, id = "svc_erasure_job"): KernelContext => ({
    tenantId,
    principal: { id, type: "service", roles: [] },
  });
  await db.admin.query(
    `insert into tenancy.tenant (id, product, name) values
       ($1, 'LD', 'A'), ($2, 'LD', 'B'), ('tnt_platform', 'PLATFORM', 'P')`,
    [A, B],
  );
  for (const [id, tenant, r] of [
    [ADMIN, A, "ORG_ADMIN"],
    [CHECK, A, "ORG_CHECKER"],
    [OWNER, A, "ORG_OWNER"],
    [CHECK2, A, "ORG_CHECKER"],
    [OFFICER, "tnt_platform", "PLT_SECURITY_OFFICER"],
  ]) {
    await db.admin.query('insert into tenancy."user" (id, idp_subject) values ($1, $2)', [
      id,
      `sub-${id}`,
    ]);
    await db.admin.query(
      "insert into tenancy.membership (tenant_id, user_id, roles) values ($1, $2, array[$3])",
      [tenant, id, r],
    );
  }
  await db.admin.query(`alter table tenancy.membership disable trigger membership_roles_since;
    update tenancy.membership set roles_since = '{}';
    alter table tenancy.membership enable trigger membership_roles_since`);
  const register = new ErasureRegister({
    kernel: db.kernel,
    audit: db.audit,
    storage: new MemoryStorage(),
    kms,
    signingKeyId: LOCAL_KMS_KEYS.anchorSigning,
    retainDays: 125,
  });
  await register.open(at(OFFICER));

  let erasures!: Erasures;
  let restore!: ErasureRestore;
  const bench = {
    db,
    A,
    B,
    ADMIN,
    CHECK,
    at,
    claims,
    service,
    /** Which handlers the next steps use. */
    use(handlers: Partial<Record<ErasureKind, ErasureHandler>>): void {
      const kinds = Object.keys(handlers) as ErasureKind[];
      erasures = new Erasures({
        kernel: db.kernel,
        audit: db.audit,
        product: PRODUCT,
        enabled: Object.fromEntries(kinds.map((k) => [k, DECISION])),
        switch: {
          decisions: async () => kinds.map((k) => `${PRODUCT}:${k}:${DECISION}`),
          authors: async () => [],
        },
        handlers,
        checks: {
          hold: async () => "clear",
          openRequest: async () => "clear",
          retention: async () => "clear",
        },
        register,
        kms,
        signingKeyId: LOCAL_KMS_KEYS.anchorSigning,
        backupDays: 35,
        notify: async () => true,
      });
    },
    request: (kind: ErasureKind, targets: string[]) =>
      erasures.request(at(ADMIN), claims(ADMIN), { kind, tenantId: A, targets }),
    cancel: (x: ErasureRef) => erasures.cancel(at(ADMIN), x, claims(ADMIN)),
    run: () => erasures.run(service(A)),
    state: (x: ErasureRef) => erasures.get(at(CHECK), x.tenantId, x.id),
    /** Move an erasure into the past, round its triggers, as the passing of time would. */
    age: (id: string, hours: number) =>
      db.admin.query(`
        alter table tenancy.erasure disable trigger erasure_rules;
        update tenancy.erasure set ${[
          "requested_at",
          "opens_at",
          "told_request_at",
          "told_close_at",
          "told_purge_at",
          "closed_at",
          "purge_at",
        ]
          .map((c) => `${c} = ${c} - make_interval(hours => ${hours})`)
          .join(", ")} where id = '${id}';
        alter table tenancy.erasure enable trigger erasure_rules;
        alter table tenancy.erasure_approval disable trigger erasure_approval_rules;
        update tenancy.erasure_approval set approved_at = approved_at - make_interval(hours => ${hours})
          where erasure_id = '${id}';
        alter table tenancy.erasure_approval enable trigger erasure_approval_rules;`),
    /** Asked, approved, and closed after the wait. */
    async closed(kind: ErasureKind, targets: string[]): Promise<ErasureRef> {
      const x = { id: (await bench.request(kind, targets)).id, tenantId: A };
      await erasures.approve(at(CHECK), claims(CHECK), x);
      await bench.run();
      await bench.age(x.id, 72);
      await erasures.close(at(CHECK), claims(CHECK), x);
      return x;
    },
    /** The whole of workspace A: two people approve, and it closes after seven days. */
    async closedWorkspace(): Promise<ErasureRef> {
      const { id } = await bench.requestWorkspace();
      const x = { id, tenantId: A };
      for (const c of [CHECK, CHECK2]) await erasures.approve(at(c), claims(c), x);
      await bench.age(id, 120);
      await bench.run();
      await bench.age(id, 48);
      await erasures.close(at(CHECK), claims(CHECK), x);
      return x;
    },
    requestWorkspace: () =>
      erasures.request(at(OWNER), claims(OWNER), { kind: "workspace", tenantId: A, targets: [A] }),
    /** 30 days later, started by a person. */
    async started(x: ErasureRef): Promise<ErasureRef> {
      await bench.age(x.id, 28 * 24);
      await bench.run();
      await bench.age(x.id, 2 * 24);
      await bench.start(x);
      return x;
    },
    approve: (x: ErasureRef) => erasures.approve(at(CHECK), claims(CHECK), x),
    close: (x: ErasureRef) => erasures.close(at(CHECK), claims(CHECK), x),
    /** The database is restored to before the request, and the register is worked off again. */
    async restored(x: ErasureRef) {
      const tables: [string, string][] = [
        ["connectors.object_erasure", "erasure_id"],
        ["connectors.workspace_erasure_part", "erasure_id"],
        ["connectors.workspace_erasure_kept", "erasure_id"],
        ["connectors.customer_account_erasure", "erasure_id"],
        ["tenancy.workspace_closure", "erasure_id"],
        ["tenancy.erasure_step", "erasure_id"],
        ["tenancy.erasure_approval", "erasure_id"],
        ["tenancy.erasure", "id"],
      ];
      for (const [table, id] of tables)
        await db.admin.query(`
          alter table ${table} disable trigger user;
          delete from ${table} where ${id} = '${x.id}';
          alter table ${table} enable trigger user;`);
      const officers = [OFFICER, "usr_other"] as const;
      restore = new ErasureRestore({
        kernel: db.kernel,
        audit: db.audit,
        register,
        erasures,
        officers,
      });
      await restore.mark();
      const roles = ["PLT_SECURITY_OFFICER"];
      return restore.repeat(at(OFFICER), {
        ...claims(OFFICER),
        tid: "tnt_platform",
        roles,
      } as VerifiedClaims);
    },
    /** The repeated ones have ended, so the others go on. */
    settled: () => restore.settle(service),
    start: (x: ErasureRef) => erasures.start(at(CHECK), claims(CHECK), x),
    /** `[erased, left]` of each place of the report. */
    places: (r: SignedErasureReport | null): Record<string, [number, number | null]> =>
      Object.fromEntries((r?.report.places ?? []).map((p) => [p.place, [p.erased, p.left]])),
  };
  return bench;
}
