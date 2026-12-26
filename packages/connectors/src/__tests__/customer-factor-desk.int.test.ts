// Two people of the platform stand in for a colleague when somebody alone in an organisation lost
// every factor (owner answer #362; R1-D-661), on PostgreSQL: the whole way with the in-memory IdP and
// the real store, who may do what, and what the database holds by itself (`connectors/0026`).
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import type { CustomerFactorNotice, CustomerOtpMessage, KernelContext } from "@infrabyx/contracts";
import { MemoryReplayStore } from "@infrabyx/crypto";
import { platformContext, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { CustomerFactorDesk } from "../identity/customer-factor-desk.js";
import { MemoryRevocationStore } from "../identity/common.js";
import { PgCustomerAuthStore } from "../identity/customer.js";
import { FakeCustomerIdentity } from "../identity/fake-customer.js";
import { testDevice } from "../identity/__tests__/dpop-device.js";
import { hashMode } from "../identity/__tests__/hash-mode.js";
import { PasskeyDevice } from "../identity/__tests__/passkey-device.js";

const T = "tnt_a";
const HOUR = 3_600_000;
const URL_ = "https://api.example.test/v1/me";
let db: TestDatabase;
let desk: CustomerFactorDesk;
let idp: FakeCustomerIdentity;
let ahead = 0;
let alone = true;
let deaf = false;
let n = 0;
const sent: CustomerOtpMessage[] = [];
const notices: CustomerFactorNotice[] = [];
const now = () => Date.now() + ahead;
const admin = platformContext(["PLT_SUPER_ADMIN"], "tnt_platform", "usr_one");
const officer = platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", "usr_two");
const code = (p: Promise<unknown>) =>
  p.then(
    () => "ok",
    (e: { code?: string; name: string; meta?: { reason?: string } }) =>
      e.meta?.reason ?? e.code ?? e.name,
  );

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B'), ('tnt_platform', 'PLATFORM', 'P') on conflict do nothing",
  );
  await db.admin.query(
    `insert into tenancy."user" (id, idp_subject) values ('usr_01JB0000000000000000000001', 'sub_both')`,
  );
  idp = new FakeCustomerIdentity({
    appEnv: "dev",
    store: new PgCustomerAuthStore({
      kernel: db.kernel,
      audit: db.audit,
      context: (t) => withTenant(t),
      now,
    }),
    replay: new MemoryReplayStore(),
    revocations: new MemoryRevocationStore(),
    sender: {
      send: async (m) => void sent.push(m),
      factorNotice: async (m) => {
        if (deaf) throw new Error("not reached");
        notices.push(m);
      },
    },
    factors: true,
    tokenTtlSeconds: 3_600,
    emailCapture: true,
    factorSite: { rpId: "example.test", name: "Example" },
    factorResetByPlatform: async () => alone,
    now,
    ...hashMode,
  });
  desk = new CustomerFactorDesk({ kernel: db.kernel, audit: db.audit, accounts: idp });
});
afterAll(async () => db?.end());
beforeEach(() => {
  ahead = 0;
  alone = true;
  deaf = false;
  notices.length = 0;
});

/** Somebody with a passkey they lost, on one device. */
async function person() {
  const d = testDevice();
  const login = `+9198000001${String(++n).padStart(2, "0")}`;
  const t = idp.signInProofTarget;
  const proof = () => d.proof(t.htm, t.htu, { iat: Math.floor(now() / 1000) });
  let token = "";
  const me = async () => ({
    claims: await idp.verifyRequest({
      authorization: `DPoP ${token}`,
      dpopProof: d.proof("GET", URL_, { accessToken: token, iat: Math.floor(now() / 1000) }),
      method: "GET",
      url: URL_,
      fresh: true,
    }),
    dpopProof: proof(),
  });
  const signIn = async () => {
    ahead += 61_000;
    const c = await idp.startChallenge({
      tenantId: T,
      channel: "sms",
      login,
      dpopProof: proof(),
    });
    token = (
      await idp.verifyChallenge({
        tenantId: T,
        challengeId: c.challengeId,
        code: sent.findLast((m) => m.to === login)!.code,
        dpopProof: proof(),
      })
    ).accessToken;
  };
  await signIn();
  const key = new PasskeyDevice("https://example.test");
  const c = await idp.startAddFactor({ ...(await me()), kind: "passkey", name: "Asha" });
  if (c.kind !== "passkey") throw new Error("another kind");
  await idp.addFactor({
    ...(await me()),
    challengeId: c.challengeId,
    answer: key.create(c.publicKey),
  });
  const ask = async () => {
    const r = await idp.requestFactorReset(await me());
    codes.set(r.id, r.code!);
    return { tenantId: T, resetId: r.id };
  };
  return { me, signIn, ask, login };
}
/** What each person reads from their own screen. */
const codes = new Map<string, string>();
const how = { method: "video_call" as const, reference: "case 4711" };

const said = (r: { resetId: string }) => ({ code: codes.get(r.resetId)! });

describe("a reset for somebody alone in an organisation (#362)", () => {
  it("two people of the platform, 72 hours and the notices, and the person finishes it", async () => {
    const p = await person();
    const r = await p.ask();
    expect(await desk.requests(admin, T)).toMatchObject([{ resetId: r.resetId }]);
    const checked = await desk.check(admin, { ...r, ...said(r), ...how });
    expect(checked.check).toMatchObject({ by: "usr_one", ...how });
    expect(checked.confirmed).toBeUndefined();
    expect(await code(idp.finishFactorReset({ ...(await p.me()), resetId: r.resetId }))).toBe(
      "reset_unconfirmed",
    );
    notices.length = 0;
    const done = await desk.confirm(officer, r);
    expect(done).toMatchObject({ noticed: true, confirmed: { byPlatform: true } });
    const wait = Date.parse(done.confirmed!.opensAt) - Date.parse(done.confirmed!.at);
    expect(wait).toBe(72 * HOUR);
    expect(notices).toMatchObject([
      {
        event: "factor_reset_confirmed",
        to: p.login,
        byPlatform: true,
        opensAt: new Date(done.confirmed!.opensAt),
      },
    ]);
    ahead += 71 * HOUR;
    await p.signIn();
    expect(await code(idp.finishFactorReset({ ...(await p.me()), resetId: r.resetId }))).toBe(
      "reset_wait",
    );
    ahead += HOUR;
    await p.signIn();
    expect(await idp.finishFactorReset({ ...(await p.me()), resetId: r.resetId })).toMatchObject({
      removed: 1,
    });
    // Who did it, under their own names, and no account in clear.
    const ledger = await db.admin.query<{ action: string; actor_id: string; j: string }>(
      `select action, actor_id, row_to_json(l)::text as j from audit.ledger l where resource_id = $1 order by seq`,
      [r.resetId],
    );
    expect(ledger.rows.map((x) => [x.action.split(".").at(-1), x.actor_id]).slice(1, 3)).toEqual([
      ["check", "usr_one"],
      ["confirm", "usr_two"],
    ]);
    for (const { j } of ledger.rows) expect(j).not.toContain(checked.userId);
  });

  it("needs two different people, each with their role, in person, from the platform", async () => {
    const r = await (await person()).ask();
    const both = ["PLT_SUPER_ADMIN", "PLT_SECURITY_OFFICER"];
    const inside = withTenant(T, both, { principal: { id: "usr_x" } });
    for (const c of [
      officer,
      inside,
      { ...admin, elevationGrantId: "elv_1" },
      { ...admin, principal: { ...admin.principal, type: "agent" as const } },
    ] as KernelContext[])
      expect(await code(desk.check(c, { ...r, ...said(r), ...how }))).toBe("IPB-SEC-005");
    expect(await code(desk.confirm(officer, r))).toBe("ConflictError");
    // One person under the subject of the sign-in and under the user's id.
    await desk.check(platformContext(both, "tnt_platform", "sub_both"), {
      ...r,
      ...said(r),
      ...how,
    });
    for (const id of ["sub_both", "usr_01JB0000000000000000000001"])
      expect(await code(desk.confirm(platformContext(both, "tnt_platform", id), r))).toBe(
        "IPB-SEC-007",
      );
    expect(await code(desk.confirm(admin, r))).toBe("IPB-SEC-005");
    expect(await code(desk.requests(inside, T))).toBe("IPB-SEC-005");
    // Checked once, confirmed once, however many try at the same moment.
    expect(await code(desk.check(admin, { ...r, ...said(r), ...how }))).toBe("ConflictError");
    const three = platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", "usr_three");
    const at = await Promise.all([code(desk.confirm(officer, r)), code(desk.confirm(three, r))]);
    expect(at.sort()).toEqual(["ConflictError", "ok"]);
  });

  it("is refused while somebody in the organisation could confirm, at every step", async () => {
    const p = await person();
    alone = false;
    expect(await code(p.ask())).toBe("unsupported");
    alone = true;
    const r = await p.ask();
    alone = false;
    expect(await code(desk.check(admin, { ...r, ...said(r), ...how }))).toBe("ConflictError");
    alone = true;
    await desk.check(admin, { ...r, ...said(r), ...how });
    alone = false;
    expect(await code(desk.confirm(officer, r))).toBe("ConflictError");
  });

  it("one of them stops it, and the person does too; another tenant's request is not found", async () => {
    const p = await person();
    const r = await p.ask();
    expect(await code(desk.check(admin, { ...r, ...said(r), tenantId: "tnt_b", ...how }))).toBe(
      "NotFoundError",
    );
    await desk.check(admin, { ...r, ...said(r), ...how });
    await desk.confirm(officer, r);
    await desk.stop(admin, r);
    expect(await idp.factorReset((await p.me()).claims)).toBeUndefined();
    const again = await p.ask();
    await desk.check(admin, { ...again, ...said(again), ...how });
    await idp.cancelFactorReset({ ...(await p.me()), resetId: again.resetId });
    expect(await code(desk.confirm(officer, again))).toBe("NotFoundError");
  });

  it("a request that a stranger put in the place of the person's own is not confirmed", async () => {
    const p = await person();
    const own = await p.ask();
    await idp.cancelFactorReset({ ...(await p.me()), resetId: own.resetId });
    const other = await p.ask();
    expect(codes.get(own.resetId)).toMatch(/^[B-DF-HJ-NP-TV-XZ]{4}-[B-DF-HJ-NP-TV-XZ]{4}$/);
    expect((await idp.factorReset((await p.me()).claims))!.code).toBe(codes.get(other.resetId));
    // The person reads out the code of their own request, which is no longer there.
    expect(await code(desk.check(admin, { ...other, ...said(own), ...how }))).toBe("ConflictError");
    expect(await code(desk.check(admin, { ...other, ...how, code: "" }))).toBe("ConflictError");
    // One person stops it, although nobody checked anything.
    await desk.stop(officer, other);
    expect(await idp.factorReset((await p.me()).claims)).toBeUndefined();
    const last = await p.ask();
    const spoken = said(last).code.toLowerCase().replace("-", " ");
    expect(await desk.check(admin, { ...last, ...how, code: spoken })).toHaveProperty("check");
  });

  it("says when the person was not reached, and tells them once more", async () => {
    const r = await (await person()).ask();
    await desk.check(admin, { ...r, ...said(r), ...how });
    expect(await code(desk.tell(admin, r))).toBe("ConflictError");
    deaf = true;
    expect(await desk.confirm(officer, r)).toMatchObject({
      noticed: false,
      confirmed: { noticed: false },
    });
    // Whoever looks later sees it too.
    const seen = async () =>
      (await desk.requests(admin, T)).find((x) => x.resetId === r.resetId)!.confirmed!.noticed;
    expect(await seen()).toBe(false);
    expect(await desk.tell(admin, r)).toEqual({ noticed: false });
    deaf = false;
    expect(await desk.tell(admin, r)).toEqual({ noticed: true });
    expect(await seen()).toBe(true);
    const once = notices.length;
    expect(await desk.tell(officer, r)).toEqual({ noticed: true });
    expect(notices).toHaveLength(once);
  });

  it("refuses a check without a way or a reference", async () => {
    const r = await (await person()).ask();
    for (const bad of [
      { ...how, method: "phone_call" as never },
      { ...how, reference: " " },
      { ...how, reference: "a\nb c" },
    ])
      expect(await code(desk.check(admin, { ...r, ...said(r), ...bad }))).toBe("RangeError");
  });

  it("PostgreSQL holds the two people, their roles and the 72 hours, whatever the code says", async () => {
    const r = await (await person()).ask();
    const P = "identity.customer.factor.reset.";
    const as = (c: KernelContext, action: string, set: string) =>
      code(
        db.kernel.mutate(
          { ...c, tenantId: T },
          async (tx) => {
            await tx.query(`update connectors.customer_factor_reset set ${set} where id = $1`, [
              r.resetId,
            ]);
            await db.audit.record(tx, {
              action: P + action,
              resourceType: "identity.customer_factor_reset",
              resourceId: r.resetId,
            });
          },
          { action: P + action },
        ),
      );
    const check = (by: string) =>
      `checked_by = '${by}', checked_at = now(), check_method = 'in_person', check_ref = 'case 1'`;
    const confirm = (by: string, hours: number) =>
      `confirmed_by = '${by}', confirmed_via = 'platform', confirmed_at = now(), opens_at = now() + interval '${hours} hours', expires_at = now() + interval '9 days'`;
    const tenant = withTenant(T, ["PLT_SUPER_ADMIN", "PLT_SECURITY_OFFICER"], {
      principal: { id: "usr_x" },
    });
    expect(await as(tenant, "check", check("usr_x"))).toBe("42501");
    expect(await as(officer, "check", check("usr_two"))).toBe("42501");
    expect(await as(admin, "check", check("usr_other"))).toBe("42501");
    expect(await as(officer, "confirm", confirm("usr_two", 80))).toBe("23514"); // unchecked
    expect(await as(admin, "check", check("usr_one"))).toBe("ok");
    expect(await as(admin, "check", check("usr_one"))).toBe("42501");
    expect(await as(officer, "confirm", confirm("usr_two", 71))).toBe("23514");
    expect(await as(officer, "confirm", confirm("usr_other", 80))).toBe("42501");
    expect(await as(admin, "confirm", confirm("usr_one", 80))).toBe("42501");
    const one = platformContext(["PLT_SECURITY_OFFICER"], "tnt_platform", "usr_one");
    expect(await as(one, "confirm", confirm("usr_one", 80))).toBe("23514");
    expect(await as(officer, "confirm", `${confirm("usr_two", 80)}, checked_by = 'usr_z'`)).toBe(
      "42501",
    );
    expect(await as(officer, "notice", "noticed_at = now()")).toBe("42501"); // not confirmed
    expect(await as(officer, "confirm", `${confirm("usr_two", 80)}, noticed_at = now()`)).toBe(
      "42501",
    );
    expect(await as(officer, "confirm", confirm("usr_two", 80))).toBe("ok");
    expect(await as(tenant, "notice", "noticed_at = now()")).toBe("42501");
    expect(await as(officer, "notice", "noticed_at = now(), opens_at = now()")).toBe("42501");
    expect(await as(officer, "notice", "noticed_at = now()")).toBe("ok");
  });
});
