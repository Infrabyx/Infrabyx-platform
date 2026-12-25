// A client secret handed straight into SECRETS (connectors/0018; PR-EQ-025 (3), R1-D-556), and a
// contact point proved on the same tables as customer sign-in (PR-EQ-012).
import { PLATFORM_TENANT_ID } from "@infrabyx/contracts/ids";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { MemorySecrets, startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import { parseBrokerSpec } from "../identity/common.js";
import { ContactVerification } from "../identity/contact-verification.js";
import { PgCustomerAuthStore } from "../identity/customer.js";
import { SecretHandover } from "../identity/secret-handover.js";

let db: TestDatabase;
beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'EQ', 'A'), ('tnt_b', 'EQ', 'B')",
  );
});
afterAll(async () => db?.end());

const VALUE = "s3cr3t-value-of-the-tenant";
const make = (secrets: Pick<MemorySecrets, "put" | "descriptor"> = new MemorySecrets()) =>
  new SecretHandover({
    kernel: db.kernel,
    audit: db.audit,
    secrets,
    pathPrefix: "secrets/test/identity/keycloak",
    context: (t) => withTenant(t),
  });
const a = () => withTenant("tnt_a");
const reason = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; meta?: { reason?: string } }) => e.meta?.reason ?? e.code ?? String(e),
  );

describe("SecretHandover (connectors/0018)", () => {
  it("stores the value once, at a path of its own, and shows it to nobody", async () => {
    const secrets = new MemorySecrets();
    const h = make(secrets);
    const inv = await h.invite(a(), { alias: "acme-sso" });
    expect(inv.clientSecretRef).toMatch(
      /\/idp-handover\/tnt_a\/acme-sso\/[\w-]{22}#client_secret$/,
    );
    expect(await h.state(a(), inv.id)).toBe("waiting");
    expect(await h.state(withTenant("tnt_b"), inv.id)).toBeUndefined();
    expect(await h.accept(inv.ticket, VALUE)).toEqual({ clientSecretRef: inv.clientSecretRef });
    expect(await h.state(a(), inv.id)).toBe("stored");
    const path = inv.clientSecretRef
      .split("://")[1]!
      .split("#")[0]!
      .replace(/^[^/]+\//, "");
    expect((await secrets.get(path)).value).toBe(VALUE);
    // Used once, and the next ticket has another path.
    expect(await reason(h.accept(inv.ticket, "another-value"))).toBe("ticket");
    expect((await secrets.get(path)).value).toBe(VALUE);
    expect((await h.invite(a(), { alias: "acme-sso" })).clientSecretRef).not.toBe(
      inv.clientSecretRef,
    );
    const rows = await db.admin.query<{ j: string }>(
      "select row_to_json(t)::text as j from connectors.secret_handover t",
    );
    const kept = rows.rows.map((r) => r.j).join();
    expect(kept).not.toContain(VALUE);
    expect(kept).not.toContain(inv.ticket.split(".")[2]);
  });

  it("two at once: one wins", async () => {
    const h = make();
    const inv = await h.invite(a(), { alias: "race" });
    const r = await Promise.all([
      reason(h.accept(inv.ticket, "one")),
      reason(h.accept(inv.ticket, "two")),
    ]);
    expect(r.sort()).toEqual([null, "ticket"].sort());
  });

  it("refuses a changed, unknown and expired ticket the same way", async () => {
    const h = make();
    const inv = await h.invite(a(), { alias: "acme" });
    const [id, , random] = inv.ticket.split(".");
    for (const t of [`${id}.tnt_b.${random}`, `${id}.tnt_a.${"A".repeat(43)}`, "x", ""])
      expect(await reason(h.accept(t, VALUE))).toBe("ticket");
    await db.admin.query(
      "update connectors.secret_handover set created_at = now() - interval '20 minutes', expires_at = now() - interval '5 minutes' where id = $1",
      [inv.id],
    );
    expect(await reason(h.accept(inv.ticket, VALUE))).toBe("ticket");
    expect(await h.state(a(), inv.id)).toBe("expired");
    for (const v of ["", " x", "x\n", "é", "x".repeat(4097)])
      expect(await reason(h.accept(inv.ticket, v))).toBe("value");
  });

  it("a SECRETS failure spends the ticket and does not repeat the value", async () => {
    const inner = new MemorySecrets();
    const h = make({
      descriptor: inner.descriptor,
      put: async (_p: string, v: string) => Promise.reject(new Error(`cannot write ${v}`)),
    });
    const inv = await h.invite(a(), { alias: "acme" });
    const e = (await h.accept(inv.ticket, VALUE).catch((x: unknown) => x)) as Error;
    expect(e).toMatchObject({ code: "IPB-PORT-002", meta: { reason: "not_stored" } });
    expect(`${e.message}${e.stack}${JSON.stringify(e)}`).not.toContain(VALUE);
    expect(e.cause).toBeUndefined();
    expect(await reason(h.accept(inv.ticket, VALUE))).toBe("ticket");
  });

  it("the database lets a ticket be used once and never deleted", async () => {
    const h = make();
    const inv = await h.invite(a(), { alias: "acme" });
    await h.accept(inv.ticket, VALUE);
    const sql = (q: string) =>
      reason(db.kernel.mutate(a(), (tx) => tx.query(q, [inv.id]), { action: "test" }));
    expect(
      await sql(
        "update connectors.secret_handover set claimed_at = null, stored_at = null where id = $1",
      ),
    ).toBe("42501");
    expect(
      await sql(
        "update connectors.secret_handover set ticket_hash = repeat('0', 64) where id = $1",
      ),
    ).toBe("42501");
    expect(await sql("delete from connectors.secret_handover where id = $1")).toBe("42501");
  });

  it("a handed-over secret serves only its own tenant and provider", async () => {
    const { clientSecretRef } = await make().invite(a(), { alias: "acme-sso" });
    const spec = (over: object) => ({
      tenantId: "tnt_a",
      alias: "acme-sso",
      displayName: "Acme",
      protocol: "oidc",
      discoveryUrl: "https://idp.example.test/.well-known/openid-configuration",
      clientId: "x",
      clientSecretRef,
      ...over,
    });
    expect(parseBrokerSpec(spec({}), "keycloak")).toMatchObject({ clientSecretRef });
    for (const over of [
      { tenantId: "tnt_b" },
      { alias: "other" },
      { clientSecretRef: clientSecretRef.replace("idp-handover", "IDP-handover") },
      { clientSecretRef: clientSecretRef.replace("#", "/more#") },
    ])
      expect(() => parseBrokerSpec(spec(over), "keycloak")).toThrow(
        expect.objectContaining({ meta: expect.objectContaining({ reason: "secret_ref" }) }),
      );
    // A reference the product keeps elsewhere is judged by the product, as before.
    expect(() =>
      parseBrokerSpec(
        spec({ clientSecretRef: "secret://vault/idp/acme#client_secret" }),
        "keycloak",
      ),
    ).not.toThrow();
  });
});

describe("ContactVerification on PostgreSQL (PR-EQ-012)", () => {
  it("proves an address for a member of staff", async () => {
    const sent: Array<{ code: string }> = [];
    const v = new ContactVerification({
      store: new PgCustomerAuthStore({
        kernel: db.kernel,
        audit: db.audit,
        context: (t) => withTenant(t),
      }),
      sender: { send: async (m) => void sent.push(m) },
    });
    const me = {
      tenantId: "tnt_a",
      principalId: "usr_1",
      session: "s-1",
      channel: "sms" as const,
      address: "+919800000001",
    };
    const c = await v.start(me);
    const done = { ...me, challengeId: c.challengeId, code: sent[0]!.code };
    expect(await reason(v.confirm({ ...done, session: "s-2" }))).toBe("challenge");
    expect(await v.confirm(done)).toMatchObject({ address: "+919800000001" });
    expect(await reason(v.confirm(done))).toBe("challenge");
    const rows = await db.admin.query<{ j: string }>(
      "select row_to_json(t)::text as j from connectors.customer_otp_challenge t",
    );
    expect(rows.rows[0]!.j).not.toMatch(/9800000001|usr_1/);
  });

  it("PR-LD-30: counts an address over all workspaces, and does not keep who asked", async () => {
    const v = new ContactVerification({
      store: new PgCustomerAuthStore({
        kernel: db.kernel,
        audit: db.audit,
        context: (t) => withTenant(t),
      }),
      sender: { send: async () => undefined },
    });
    const at = (tenantId: string) => ({
      tenantId,
      principalId: `usr_${tenantId}`,
      session: "s-1",
      channel: "sms" as const,
      address: "+919800000077",
    });
    // At the same moment, from fourteen workspaces: ten codes go out.
    const tenants = Array.from({ length: 14 }, (_, i) => `tnt_lots${i}`);
    for (const t of tenants)
      await db.admin.query(
        "insert into tenancy.tenant (id, product, name) values ($1, 'EQ', 'Lots') on conflict do nothing",
        [t],
      );
    const all = await Promise.all(tenants.map((t) => reason(v.start(at(t)))));
    expect(all.filter((r) => r === null)).toHaveLength(10);
    expect(all.filter((r) => r === "max_sends")).toHaveLength(4);
    const rows = await db.admin.query<{ j: string }>(
      "select row_to_json(t)::text as j from connectors.customer_otp_guard t where tenant_id = $1",
      [PLATFORM_TENANT_ID],
    );
    expect(rows.rows.length).toBeGreaterThan(0);
    for (const r of rows.rows) expect(r.j).not.toMatch(/9800000077|tnt_lots/);
  });
});
