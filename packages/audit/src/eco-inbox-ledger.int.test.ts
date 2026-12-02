// PR-UDF-131 (R1-D-394): the Ecosystem inbox's gap sweep and repositioning against the real audit
// ledger, whose `resource_id` CHECK (`^[A-Za-z0-9_.:@/+=-]{1,255}$`) refused the old
// `${source}#${subject}` id, so `sweep` threw in the transaction that marks a break and no gap ever
// became a reconciliation break (Ecosystem Spec v1.2 §3.5).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext, Tx } from "@infrabyx/contracts/kernel";
import { LOCAL_KMS_KEYS, localDevKey, randomBytes, toHex } from "@infrabyx/crypto";
import {
  EcosystemInbox,
  PgKernel,
  inboxSubjectResourceId,
  type ReconciliationBreak,
} from "@infrabyx/tenancy";
import { PgAuditSink } from "./sink.js";
import { freshDb } from "./__tests__/db.js";

let db: Awaited<ReturnType<typeof freshDb>>;
let kernel: PgKernel;
const sink = new PgAuditSink({ pseudonymKey: localDevKey(LOCAL_KMS_KEYS.auditPseudonym) });
let clock = new Date("2026-12-02T06:30:00Z");
const ctx: KernelContext = {
  tenantId: "tnt_inbox",
  principal: { id: "svc_consumer", type: "service", roles: ["SVC_ECO_CONSUMER"] },
};
const SOURCE = "urn:infrabyx:finbyx:tnt_producer";
// A subject with characters the ledger's CHECK refuses: `#`, `|` and a space.
const SUBJECT = "loan#7|branch 2";

function uuidv7(ms = Date.now()): string {
  const b = randomBytes(16);
  const t = BigInt(ms);
  for (let i = 0; i < 6; i++) b[i] = Number((t >> BigInt(8 * (5 - i))) & 0xffn);
  b[6] = (b[6]! & 0x0f) | 0x70;
  b[8] = (b[8]! & 0x3f) | 0x80;
  const h = toHex(b);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
const event = (seq: number) => ({
  specversion: "1.0",
  id: uuidv7(),
  source: SOURCE,
  type: "in.infrabyx.servicing.LoanStatusChanged.v1",
  subject: SUBJECT,
  time: "2026-12-02T12:00:00+05:30",
  datacontenttype: "application/json",
  dataschema: "https://registry.infrabyx.example/schemas/servicing/LoanStatusChanged/1.0.0.json",
  tenantid: "tnt_producer",
  reid: "re_01J8Y2M0PQ",
  productfamily: "PL",
  dataclass: "INTERNAL",
  schemaver: "1.0.0",
  seq,
  data: { status: `S${seq}` },
});

beforeAll(async () => {
  db = await freshDb();
  await db.admin.query(
    `create schema consumer; grant usage on schema consumer to app_rw, app_ro;
     select tenancy.create_ecosystem_inbox('consumer');
     insert into tenancy.tenant (id, product, name) values ('tnt_inbox', 'UDF', 'Inbox')`,
  );
  kernel = new PgKernel({ pool: db.pool });
});
afterAll(async () => db?.end());

describe("PR-UDF-131 the inbox's break and position entries meet the ledger's CHECK", () => {
  it("the resource id is sha256: and 64 hex digits for any source and subject", () => {
    const id = inboxSubjectResourceId(SOURCE, SUBJECT);
    expect(id).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(id).toMatch(/^[A-Za-z0-9_.:@/+=-]{1,255}$/);
    expect(inboxSubjectResourceId(SOURCE, SUBJECT)).toBe(id);
    expect(inboxSubjectResourceId(SOURCE, "loan#7")).not.toBe(id);
    expect(inboxSubjectResourceId(`${SOURCE}\nx`, "y")).not.toBe(
      inboxSubjectResourceId(SOURCE, "x\ny"),
    );
  });

  it("sweep marks a stale gap a break, ledgered; setPosition reopens it, ledgered", async () => {
    const inbox = new EcosystemInbox({
      kernel,
      audit: sink,
      schema: "consumer",
      environment: "live",
      now: () => clock,
    });
    const handle = async () => {};
    for (const s of [1, 3]) await inbox.receive(ctx, event(s));
    await inbox.drain(ctx, handle);
    const breaks: ReconciliationBreak[] = [];
    const ops = {
      handle,
      replay: async () => {},
      raiseBreak: async (_tx: Tx, b: ReconciliationBreak) => void breaks.push(b),
    };
    clock = new Date(clock.getTime() + 16 * 60_000);
    expect(await inbox.sweep(ctx, ops)).toEqual({ replayed: 1, breaks: 1 });
    expect(breaks[0]).toMatchObject({ source: SOURCE, subject: SUBJECT, expectedSeq: 2 });
    expect((await inbox.list(ctx, SOURCE, SUBJECT)).map((e) => e.state)).toEqual([
      "processed",
      "break",
    ]);
    await inbox.setPosition(ctx, SOURCE, SUBJECT, 3);
    expect(await inbox.drain(ctx, handle)).toMatchObject({ skipped: 1 });

    const led = await db.admin.query<{ action: string; after_digest: string | null }>(
      `select action, after_digest from audit.ledger
        where tenant_id = 'tnt_inbox' and resource_id = $1 order by seq`,
      [inboxSubjectResourceId(SOURCE, SUBJECT)],
    );
    expect(led.rows.map((r) => r.action)).toEqual([
      "consumer.eco_inbox.break",
      "consumer.eco_inbox.reposition",
    ]);
    expect(led.rows.every((r) => /^[0-9a-f]{64}$/.test(r.after_digest ?? ""))).toBe(true);
  });
});
