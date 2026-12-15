// @IPB-02-AT-.. delivery of an archived document through NOTIFY by deep link (Finbyx PR-FBX-69;
// batch 5 plan (c); owner answer #280, option (i); R1-D-452, R1-D-453), on PostgreSQL with every
// platform migration applied. The message carries the product's signed-in route, never a link to
// the file; at the click the issuer checks access and presigns for at most 300 seconds
// (IPB-02-15) as an attachment with no-cache (IPB-02-44); the records keep channel, message id,
// SHA-256 and each presign's expiry, never the URL. Synthetic data only.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import type { NotificationRequest, NotifyPort, SendResult } from "@infrabyx/contracts/ports";
import {
  FakeDocgen,
  MemoryStorage,
  agentContext,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import {
  DELIVERY_MAX_TTL_SECONDS,
  DocumentIssuer,
  type DeliverDocumentInput,
  type DocumentIssue,
} from "../documents.js";

let db: TestDatabase;
let storage: MemoryStorage;
let docgen: FakeDocgen;

const ctx = (id: string, roles: string[], tenantId = "tnt_a"): KernelContext =>
  withTenant(tenantId, roles, { principal: { id } });
const maker = ctx("usr_maker", ["ORG_ADMIN"]);
const reviewer = ctx("usr_reviewer", ["ORG_MEMBER"]);
const borrower = ctx("usr_borrower", ["ORG_MEMBER"]);
const stranger = ctx("usr_stranger", ["ORG_MEMBER"]);
const auditor = ctx("usr_auditor", ["ORG_AUDITOR"]);
const otherTenant = ctx("usr_borrower", ["ORG_MEMBER"], "tnt_b");
const agent = agentContext("tnt_a");
const later = () => new Date(Date.now() + 8 * 365 * 24 * 3_600_000);
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { reason?: string; code?: string; name?: string }) => e.reason ?? e.code ?? e.name,
  );

/** A NOTIFY stand-in: records each request and dedupes by idempotency key, as NOTIFY does. */
class RecordingNotify {
  readonly sent: NotificationRequest[] = [];
  private readonly byKey = new Map<string, SendResult>();
  failNext = false;
  async send(_ctx: KernelContext, n: NotificationRequest): Promise<SendResult> {
    if (this.failNext) {
      this.failNext = false;
      throw new Error("NOTIFY unavailable");
    }
    const prior = this.byKey.get(n.idempotencyKey);
    if (prior) return prior;
    this.sent.push(n);
    const r: SendResult = {
      notificationId: `ntf_${String(this.sent.length).padStart(4, "0")}`,
      deliveries: n.to.flatMap((t, i) => [
        {
          recipient: t.ref,
          channel: "email" as const,
          state: "queued" as const,
          deliveryId: `d${i}e`,
        },
        {
          recipient: t.ref,
          channel: "inapp" as const,
          state: "queued" as const,
          deliveryId: `d${i}i`,
        },
      ]),
    };
    this.byKey.set(n.idempotencyKey, r);
    return r;
  }
}
let notify: RecordingNotify;

const issuerWith = (
  o: Partial<ConstructorParameters<typeof DocumentIssuer>[0]> = {},
  withNotify = true,
) =>
  new DocumentIssuer({
    kernel: db.kernel,
    audit: db.audit,
    docgen,
    storage,
    ...(withNotify ? { notify: notify as unknown as NotifyPort } : {}),
    ...o,
  })
    .registerTemplate("sanction_letter", { signing: "none" })
    .registerTemplate("short_notice", { signing: "none", deliveryTtlSeconds: 60 });

async function archived(
  issuer: DocumentIssuer,
  templateId = "sanction_letter",
): Promise<DocumentIssue> {
  const issued = await issuer.issue(maker, {
    templateId,
    data: { borrower: "Synthetic Borrower 4R7T", amount: "₹5,00,000" },
    format: "pdf",
    outputPrefix: "tenant/tnt_a/letters",
    retainUntil: later(),
  });
  await issuer.review(reviewer, issued.id);
  return issuer.archive(maker, issued.id);
}
const input = (o: Partial<DeliverDocumentInput> = {}): DeliverDocumentInput => ({
  classId: "loan.document_issued",
  to: ["usr_borrower"],
  deepLink: "/documents/deliveries/:deliveryId",
  vars: { document_type: "SANCTION_LETTER" },
  idempotencyKey: `sanction:${Math.random().toString(36).slice(2, 12)}`,
  ...o,
});

beforeAll(async () => {
  db = await startPostgres();
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'LD', 'A'), ('tnt_b', 'LD', 'B') on conflict do nothing",
  );
  storage = new MemoryStorage();
  const pdf = (doc: unknown) =>
    new TextEncoder().encode(`%PDF-1.4\n% synthetic\n${JSON.stringify(doc)}\n%%EOF\n`);
  docgen = new FakeDocgen(
    [
      { templateId: "sanction_letter", version: "4", formats: ["pdf"] },
      { templateId: "short_notice", version: "1", formats: ["pdf"] },
    ],
    { storage, renderers: { pdf } },
  );
  notify = new RecordingNotify();
});
afterAll(async () => db?.end());

describe("@IPB-02-AT-.. delivery after the archive by deep link (PR-FBX-69, option (i))", () => {
  it("sends the product's signed-in route, never a file link, and records channel, message id and SHA-256", async () => {
    const issuer = issuerWith();
    const doc = await archived(issuer);
    const before = notify.sent.length;
    const d = await issuer.deliver(maker, doc.id, input());
    expect(d).toMatchObject({
      issueId: doc.id,
      classId: "loan.document_issued",
      recipients: ["usr_borrower"],
      documentSha256: doc.archivedSha256,
      state: "sent",
      notifyMessageId: expect.stringMatching(/^ntf_/),
      channels: ["email", "inapp"],
      presigns: [],
    });
    const msg = notify.sent[before]!;
    expect(msg.deepLink).toBe(`/documents/deliveries/${d.id}`);
    expect(msg.idempotencyKey).toBe(`workflow.delivery:${d.id}`);
    // Nothing in the message points at the file or the store.
    const text = JSON.stringify(msg);
    expect(text).not.toContain(doc.archivedKey!);
    expect(text).not.toMatch(/memory:\/\/|X-Amz|https?:/);
    // The ledger: delivery and sent, in their own transactions with the rows.
    const { rows } = await db.admin.query<{ action: string }>(
      "select action from audit.ledger where resource_id = $1 order by seq",
      [d.id],
    );
    expect(rows.map((r) => r.action)).toEqual([
      "workflow.document_delivery.deliver",
      "workflow.document_delivery.sent",
    ]);
  });

  it("presigns at the click for a recipient, at most 300 s, an attachment with no-cache; records the expiry, never the URL", async () => {
    const issuer = issuerWith();
    const doc = await archived(issuer);
    const d = await issuer.deliver(maker, doc.id, input());
    const t0 = Date.now();
    const link = await issuer.openDelivery(borrower, d.id);
    expect(link).toMatchObject({ deliveryId: d.id, issueId: doc.id, sha256: doc.archivedSha256 });
    const exp = Number(new URL(link.url).searchParams.get("exp"));
    expect(exp * 1000).toBeLessThanOrEqual(t0 + DELIVERY_MAX_TTL_SECONDS * 1000 + 1000);
    expect(link.expiresAt.getTime()).toBeLessThanOrEqual(
      t0 + DELIVERY_MAX_TTL_SECONDS * 1000 + 1000,
    );
    // A REGULATED archive is presigned with the no-cache overrides (PR-UDF-060).
    expect(link.url).toContain("response-cache-control");
    const [again] = await issuer.deliveries(maker, doc.id);
    expect(again!.presigns).toHaveLength(1);
    expect(again!.presigns[0]).toMatchObject({ ttlSeconds: 300, presignedBy: "usr_borrower" });
    // No column of either table holds the URL.
    const dump = await db.admin.query(
      `select row_to_json(d)::text as d from workflow.document_delivery d
       union all select row_to_json(p)::text from workflow.document_delivery_presign p`,
    );
    for (const r of dump.rows as { d: string }[]) {
      expect(r.d).not.toContain("memory://");
      expect(r.d).not.toContain(doc.archivedKey!);
    }
    const ledger = await db.admin.query<{ action: string }>(
      "select action from audit.ledger where resource_id = $1 order by seq",
      [d.id],
    );
    expect(ledger.rows.map((r) => r.action)).toContain("workflow.document_delivery.presign");
  });

  it("uses a template's shorter TTL, and refuses a TTL above 300 s at registration", async () => {
    const issuer = issuerWith();
    const doc = await archived(issuer, "short_notice");
    const d = await issuer.deliver(maker, doc.id, input());
    const link = await issuer.openDelivery(borrower, d.id);
    expect(link.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(60_000);
    expect(() =>
      issuer.registerTemplate("x", { signing: "none", deliveryTtlSeconds: 301 }),
    ).toThrow(/1 to 300/);
    expect(() =>
      issuer.registerTemplate("x", { signing: "none", deliveryTtlSeconds: 900 }),
    ).toThrow(RangeError);
  });

  it("answers a person the delivery does not name as not found, unless the product admits them; never an agent", async () => {
    const seen: string[] = [];
    const issuer = issuerWith({
      deliveryAccess: async (c, delivery) => {
        seen.push(`${c.principal.id}:${delivery.id}`);
        return c.principal.roles.includes("ORG_AUDITOR");
      },
    });
    const doc = await archived(issuer);
    const d = await issuer.deliver(maker, doc.id, input());
    expect(await refusal(issuer.openDelivery(stranger, d.id))).toBe("NotFoundError");
    expect(await refusal(issuer.openDelivery(maker, d.id))).toBe("NotFoundError");
    expect((await issuer.openDelivery(auditor, d.id)).deliveryId).toBe(d.id);
    expect(seen).toContain(`usr_auditor:${d.id}`);
    expect(await refusal(issuer.openDelivery(agent, d.id))).toBe("delivery_person_only");
    // Another tenant does not see it at all (row-level security).
    expect(await refusal(issuer.openDelivery(otherTenant, d.id))).toBe("NotFoundError");
    // Without a product rule, only the named recipients.
    const plain = issuerWith();
    expect(await refusal(plain.openDelivery(auditor, d.id))).toBe("NotFoundError");
    const [rec] = (await issuer.deliveries(maker, doc.id)).filter((x) => x.id === d.id);
    expect(rec!.presigns.map((p) => p.presignedBy)).toEqual(["usr_auditor"]);
  });

  it("a retry with the same key completes the same delivery and never sends twice; another message under it is refused", async () => {
    const issuer = issuerWith();
    const doc = await archived(issuer);
    const i = input();
    notify.failNext = true;
    await expect(issuer.deliver(maker, doc.id, i)).rejects.toThrow(/NOTIFY unavailable/);
    const [pending] = await issuer.deliveries(maker, doc.id);
    expect(pending!.state).toBe("pending");
    const before = notify.sent.length;
    const d1 = await issuer.deliver(maker, doc.id, i);
    const d2 = await issuer.deliver(maker, doc.id, i);
    expect(d1.id).toBe(pending!.id);
    expect(d2).toMatchObject({ id: d1.id, state: "sent", notifyMessageId: d1.notifyMessageId });
    expect(notify.sent.length).toBe(before + 1);
    expect(await refusal(issuer.deliver(maker, doc.id, { ...i, to: ["usr_other"] }))).toBe(
      "delivery_key_reused",
    );
    // A new key is a new delivery.
    const d3 = await issuer.deliver(maker, doc.id, input());
    expect(d3.id).not.toBe(d1.id);
    expect(await issuer.deliveries(maker, doc.id)).toHaveLength(2);
  });

  it("refuses a document not archived, an issuer without NOTIFY, and bad input", async () => {
    const issuer = issuerWith();
    const issued = await issuer.issue(maker, {
      templateId: "sanction_letter",
      data: { borrower: "Synthetic Borrower 8N2P" },
      format: "pdf",
      outputPrefix: "tenant/tnt_a/letters",
      retainUntil: later(),
    });
    expect(await refusal(issuer.deliver(maker, issued.id, input()))).toBe("not_deliverable");
    const doc = await archived(issuer);
    const noNotify = issuerWith({}, false);
    expect(await refusal(noNotify.deliver(maker, doc.id, input()))).toBe("notify_unavailable");
    for (const bad of [
      { deepLink: "/documents/deliveries" },
      { deepLink: "/d/:deliveryId/:deliveryId" },
      { deepLink: "https://files.example.test/:deliveryId" },
      { to: [] },
      { to: ["borrower@example.test"] },
      { to: ["+919800000000"] },
      { to: ["x"] },
      { to: Array.from({ length: 51 }, (_, n) => `usr_${n}xx`) },
      { classId: "Loan" },
      { idempotencyKey: "short" },
      { vars: { note: "x".repeat(501) } },
    ] as Partial<DeliverDocumentInput>[])
      expect(await refusal(issuer.deliver(maker, doc.id, input(bad))), JSON.stringify(bad)).toBe(
        "delivery_invalid",
      );
    expect(await issuer.deliveries(maker, doc.id)).toHaveLength(0);
  });

  it("the tables are append-only: a delivery moves once to sent, and nothing is deleted", async () => {
    const issuer = issuerWith();
    const doc = await archived(issuer);
    const d = await issuer.deliver(maker, doc.id, input());
    await issuer.openDelivery(borrower, d.id);
    const fail = (sql: string) =>
      db.admin.query(sql, [d.id]).then(
        () => "ok",
        (e: { message: string }) => e.message,
      );
    expect(
      await fail("update workflow.document_delivery set class_id = 'x.y' where id = $1"),
    ).toMatch(/only moves once/);
    expect(await fail("delete from workflow.document_delivery where id = $1")).toMatch(
      /never deleted/,
    );
    expect(
      await fail(
        "update workflow.document_delivery_presign set ttl_seconds = 1 where delivery_id = $1",
      ),
    ).toMatch(/append-only/);
    expect(
      await fail("delete from workflow.document_delivery_presign where delivery_id = $1"),
    ).toMatch(/append-only/);
  });
});
