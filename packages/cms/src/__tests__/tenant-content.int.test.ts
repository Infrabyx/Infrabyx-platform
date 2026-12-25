// Content that belongs to one tenant, on PostgreSQL (PR-UDF-147; R1-D-642; cms/0007).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { KernelContext } from "@infrabyx/contracts/kernel";
import { localTenantKeyId, newId } from "@infrabyx/crypto";
import { ApprovalsEngine, FieldCrypto } from "@infrabyx/tenancy";
import {
  fakeKms,
  platformContext,
  startPostgres,
  withTenant,
  type TestDatabase,
} from "@infrabyx/testing";
import { textToPortableText } from "../editor.js";
import { plainText } from "../sanitise.js";
import {
  TENANT_CONTENT_ACTION,
  TenantContent,
  type TenantContentDraft,
  type TenantContentOptions,
} from "../tenant-content.js";

let db: TestDatabase;
let approvals: ApprovalsEngine;
let store: TenantContent;
let now = new Date("2026-12-25T06:00:00Z");

const ctx = (
  id: string,
  roles: string[],
  tenantId = "tnt_a",
  type = "user",
  more: object = {},
): KernelContext => withTenant(tenantId, roles, { principal: { id, type, ...more } } as never);
const writer = ctx("usr_writer", ["UDF_RE_GRO"]);
const both = ctx("usr_both", ["UDF_RE_GRO", "UDF_RE_COMPLIANCE"]);
const checker = ctx("usr_checker", ["UDF_RE_COMPLIANCE"]);
const customer = ctx("usr_customer", ["UDF_BORROWER"]);
const strangerCustomer = ctx("usr_other", ["UDF_BORROWER"], "tnt_b");
const strangerStaff = ctx("usr_bstaff", ["UDF_RE_GRO", "UDF_RE_COMPLIANCE"], "tnt_b");

const draft = (over: Partial<TenantContentDraft> = {}): TenantContentDraft => ({
  kind: "help_article",
  locale: "en-IN",
  title: "How to complain",
  body: textToPortableText(
    "Write to us **first**.\n\nThen ask the [ombudsman](https://cms.rbi.org.in).",
  ),
  owner: "Grievance desk",
  sources: [{ title: "Integrated Ombudsman Scheme", reference: "2021" }],
  reviewOn: "2027-06-01",
  ...over,
});
const why = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { reason?: string; code?: string; name?: string }) => e.reason ?? e.code ?? e.name,
  );
const read = (c: KernelContext, over: object = {}) =>
  store.published(c, { kind: "help_article", locale: "en-IN", ...over });
const publish = async (d = draft(), by = checker) => {
  const v = await store.write(writer, d);
  await approvals.decide(by, v.approvalId!, "approve");
  return v;
};
const row = async (id: string) =>
  (
    await db.admin.query<{ state: string; published_by: string | null }>(
      "select state, published_by from cms.tenant_content where id = $1",
      [id],
    )
  ).rows[0];
const engine = () =>
  new ApprovalsEngine({
    kernel: db.kernel,
    audit: db.audit,
    product: "UDF",
    fieldCrypto: new FieldCrypto({ kms: fakeKms(), keyIdFor: localTenantKeyId }),
  });
const make = (over: Partial<TenantContentOptions> = {}) =>
  new TenantContent({
    kernel: db.kernel,
    audit: db.audit,
    approvals,
    kinds: { help_article: { writerRoles: ["UDF_RE_GRO"], reviewMaxDays: 184 } },
    checkerRoles: ["UDF_RE_COMPLIANCE"],
    now: () => now,
    ...over,
  });

beforeAll(async () => {
  db = await startPostgres({ requirePlatform: true });
  await db.admin.query(
    "insert into tenancy.tenant (id, product, name) values ('tnt_a', 'UDF', 'A'), ('tnt_b', 'UDF', 'B') on conflict do nothing",
  );
  approvals = engine();
  store = make();
  approvals.register(TENANT_CONTENT_ACTION, store.approvalPolicy());
});
afterAll(async () => db?.end());

describe("content that belongs to one tenant (PR-UDF-147)", () => {
  it("is read by the tenant's own customers only, once another person has published it", async () => {
    const v = await store.write(writer, draft());
    expect(v).toMatchObject({
      seq: 1,
      state: "waiting",
      writtenBy: "usr_writer",
      publishedBy: null,
    });
    expect(await read(customer)).toEqual([]);
    expect(await why(approvals.decide(writer, v.approvalId!, "approve"))).toBeTruthy();
    expect(await why(approvals.decide(customer, v.approvalId!, "approve"))).toBeTruthy();
    expect(await read(customer)).toEqual([]);

    await approvals.decide(checker, v.approvalId!, "approve");
    const [seen] = await read(customer);
    expect(seen).toMatchObject({
      itemId: v.itemId,
      title: "How to complain",
      owner: "Grievance desk",
      sources: [{ title: "Integrated Ombudsman Scheme", reference: "2021" }],
      reviewOn: "2027-06-01",
      reviewDue: false,
    });
    expect(plainText(seen!.body)).toContain("ask the ombudsman");
    // Customers do not learn who wrote or published it.
    expect(JSON.stringify(seen)).not.toMatch(/usr_/);

    expect(await read(strangerCustomer)).toEqual([]);
    expect(await read(strangerCustomer, { itemId: v.itemId })).toEqual([]);
    expect(await why(store.versions(strangerStaff, v.itemId))).toBe("NotFoundError");
    expect(await why(store.write(strangerStaff, draft({ itemId: v.itemId })))).toBe(
      "NotFoundError",
    );
    expect(await why(store.retire(strangerStaff, { ...seen!, reason: "not ours" }))).toBe(
      "NotFoundError",
    );
    // The public pages read the platform's items; nothing of this is among them.
    const site = await db.admin.query("select 1 from cms.content_item where title = $1", [v.title]);
    expect(site.rowCount).toBe(0);
  });

  it("somebody who may do both still cannot publish what they wrote", async () => {
    const v = await store.write(both, draft({ title: "Alone" }));
    expect(await why(approvals.decide(both, v.approvalId!, "approve"))).toBe("IPB-SEC-007");
    // Nor can anybody who goes round the engine: the database refuses it.
    const direct = db.kernel.mutate(
      both,
      async (tx) => {
        await tx.query(
          `update cms.tenant_content set state = 'published', published_by = written_by, published_at = now()
            where id = $1`,
          [v.id],
        );
      },
      { action: "test" },
    );
    expect(await why(direct)).toBe("23514");
  });

  it("keeps the published text until the next one is approved, and every earlier one", async () => {
    const v1 = await publish(draft({ title: "Fees" }));
    const v2 = await store.write(writer, draft({ itemId: v1.itemId, title: "Fees, new" }));
    expect((await read(customer, { itemId: v1.itemId }))[0]?.title).toBe("Fees");
    expect(await why(store.write(writer, draft({ itemId: v1.itemId, title: "A third" })))).toBe(
      "ConflictError",
    );
    await approvals.decide(checker, v2.approvalId!, "reject", "Say what the fee is");
    expect(await store.refresh(writer, v2.id)).toMatchObject({ state: "returned" });
    const v3 = await publish(draft({ itemId: v1.itemId, title: "Fees explained" }));
    expect((await read(customer, { itemId: v1.itemId })).map((x) => x.title)).toEqual([
      "Fees explained",
    ]);
    const all = await store.versions(checker, v1.itemId);
    expect(all.map((x) => [x.seq, x.state]).sort()).toEqual([
      [1, "superseded"],
      [2, "returned"],
      [3, "published"],
    ]);
    // Another language is a text of its own.
    const hi = await publish(draft({ itemId: v1.itemId, locale: "hi-IN", title: "शुल्क" }));
    expect(hi.seq).toBe(1);
    expect((await read(customer, { itemId: v1.itemId, locale: "hi-IN" }))[0]?.title).toBe("शुल्क");
    expect((await read(customer, { itemId: v1.itemId }))[0]?.title).toBe("Fees explained");

    await store.retire(writer, { itemId: v1.itemId, locale: "en-IN", reason: "The fee has gone" });
    expect(await read(customer, { itemId: v1.itemId })).toEqual([]);
    const ledger = await db.admin.query<{ action: string }>(
      "select action from audit.ledger where resource_id = $1 order by seq",
      [v1.itemId],
    );
    expect(ledger.rows.map((r) => r.action.split(".").at(-1))).toEqual([
      "write",
      "publish",
      "write",
      "return",
      "write",
      "publish",
      "write",
      "publish",
      "retire",
    ]);
    expect(v3.seq).toBe(3);
  });

  it("is marked on its review day and then left out for an assistant", async () => {
    const v = await publish(draft({ title: "Review me", reviewOn: "2026-12-27" }));
    const q = { itemId: v.itemId, current: true };
    expect(await read(customer, q)).toHaveLength(1);
    const before = now;
    try {
      // 27 December in India, still the 26th in UTC.
      now = new Date("2026-12-26T19:00:00Z");
      expect(await read(customer, q)).toEqual([]);
      expect(await read(customer, { itemId: v.itemId })).toMatchObject([{ reviewDue: true }]);
    } finally {
      now = before;
    }
  });

  it("refuses what is not a tenant's own text, and saves nothing", async () => {
    const count = async () =>
      (await db.admin.query("select 1 from cms.tenant_content")).rowCount as number;
    const n = await count();
    const agent = ctx("agt_1", ["UDF_RE_GRO"], "tnt_a", "agent");
    const platform = platformContext(["PLT_CONTENT_EDITOR"], "tnt_platform", "usr_editor");
    for (const [c, d, reason] of [
      [customer, draft(), "not_allowed"],
      [checker, draft(), "not_allowed"],
      [agent, draft(), "not_allowed"],
      [platform, draft(), "not_allowed"],
      [writer, draft({ kind: "constructor" }), "unknown_kind"],
      [writer, draft({ sources: [] }), "invalid"],
      [writer, draft({ sources: [{ title: "Law", url: "javascript:alert(1)" }] }), "invalid"],
      [writer, draft({ sources: [{ title: "Law", url: "http://example.test" }] }), "invalid"],
      [writer, draft({ body: [] }), "invalid"],
      [writer, draft({ owner: " " }), "invalid"],
      [writer, draft({ reviewOn: "2026-12-25" }), "review_day"],
      [writer, draft({ reviewOn: "2027-06-28" }), "review_day"],
      [writer, draft({ body: [{ _type: "image", media_id: newId("med") }] }), "unsafe_body"],
      [
        writer,
        draft({
          body: [
            {
              _type: "block",
              style: "normal",
              children: [{ _type: "span", text: "here", marks: ["l"] }],
              markDefs: [{ _key: "l", _type: "link", href: "javascript:alert(1)" }],
            },
          ],
        }),
        "unsafe_body",
      ],
    ] as const)
      expect(await why(store.write(c, d)), reason).toBe(reason);
    expect(await count()).toBe(n);
    expect(await why(store.versions(customer, newId("tci")))).toBe("not_allowed");
    expect(await why(read(platform))).toBe("not_allowed");
    // The last day a kind allows is allowed.
    expect((await store.write(writer, draft({ reviewOn: "2027-06-27" }))).state).toBe("waiting");
  });

  it("the database keeps a text as it was written, and nobody deletes one", async () => {
    const v = await publish(draft({ title: "Fixed" }));
    const go = (sql: string, params: unknown[] = [v.id]) =>
      why(
        db.kernel.mutate(checker, async (tx) => void (await tx.query(sql, params)), {
          action: "t",
        }),
      );
    expect(await go("update cms.tenant_content set title = 'x' where id = $1")).toBe("42501");
    expect(await go("delete from cms.tenant_content where id = $1")).toBe("42501");
    expect(await go("update cms.tenant_content set state = 'waiting' where id = $1")).toBeTruthy();
    expect(await go("update cms.tenant_content set published_by = 'usr_x' where id = $1")).toBe(
      "42501",
    );
    const owner = await why(
      db.admin.query("update cms.tenant_content set body = '[1]' where id = $1", [v.id]),
    );
    expect(owner).toBe("42501");
    const platformRow = await why(
      db.admin.query(
        `insert into cms.tenant_content (id, tenant_id, item_id, seq, kind, locale, title, body, owner,
           sources, review_on, digest, written_by)
         select $1, 'tnt_platform', item_id, 9, kind, locale, title, body, owner, sources, review_on,
                digest, written_by from cms.tenant_content where id = $2`,
        [newId("tcv"), v.id],
      ),
    );
    expect(platformRow).toBe("23514");
  });

  it("an approval covers the text it was asked for and no other", async () => {
    const a = await store.write(writer, draft({ title: "Asked for" }));
    const b = await store.write(writer, draft({ title: "Swapped in" }));
    await db.admin.query("alter table cms.tenant_content disable trigger tenant_content_guard");
    await db.admin.query("update cms.tenant_content set digest = $2 where id = $1", [
      a.id,
      "0".repeat(64),
    ]);
    await db.admin.query("alter table cms.tenant_content enable trigger tenant_content_guard");
    expect(await why(approvals.decide(checker, a.approvalId!, "approve"))).toBe("ConflictError");
    expect(await read(customer, { itemId: b.itemId })).toEqual([]);
  });

  it("only a person approves it, and one person under two ids is one", async () => {
    const roles = ["UDF_RE_COMPLIANCE", "PLT_SUPER_ADMIN"];
    for (const [id, type] of [
      ["svc_1", "service"],
      ["bg_1", "breakglass"],
    ] as const) {
      const v = await store.write(writer, draft({ title: type }));
      const robot = ctx(id, ["UDF_RE_COMPLIANCE"], "tnt_a", type);
      expect(await why(approvals.decide(robot, v.approvalId!, "approve")), type).toBe("IPB-UX-011");
      expect((await approvals.listCheckable(robot)).items).toEqual([]);
      expect((await row(v.id))?.state).toBe("waiting");
    }
    const v = await store.write(writer, draft({ title: "Platform" }));
    const platform = platformContext(["PLT_SUPER_ADMIN"], "tnt_a", "usr_platform");
    expect(await why(approvals.decide(platform, v.approvalId!, "approve"))).toBe("IPB-UX-011");
    // Written under the id of the user table, approved under the subject of the sign-in, and round.
    const a = ctx("usr_a", ["UDF_RE_GRO", ...roles.slice(0, 1)], "tnt_a", "user", {
      subject: "kc-a",
    });
    const b = ctx("kc-a", ["UDF_RE_GRO", ...roles.slice(0, 1)], "tnt_a", "user", {
      subject: "kc-a",
    });
    const known = newId("usr");
    await db.admin.query(`insert into tenancy.user (id, idp_subject) values ($1, 'kc-known')`, [
      known,
    ]);
    await db.admin.query(
      `insert into tenancy.membership (tenant_id, user_id, roles) values ('tnt_a', $1, '{UDF_RE_GRO}')`,
      [known],
    );
    const c1 = ctx(known, ["UDF_RE_GRO", "UDF_RE_COMPLIANCE"]);
    const c2 = ctx("kc-known", ["UDF_RE_GRO", "UDF_RE_COMPLIANCE"]);
    for (const [w, c] of [
      [b, a],
      [c1, c2],
      [c2, c1],
    ] as const) {
      const x = await store.write(w, draft({ title: "One person" }));
      expect(await why(approvals.decide(c, x.approvalId!, "approve"))).toBe("IPB-SEC-007");
      expect((await row(x.id))?.state).toBe("waiting");
    }
  });

  it("after a delay it names the person who approved it, whoever runs it", async () => {
    const slow = engine();
    const texts = make({ approvals: slow });
    slow.register(TENANT_CONTENT_ACTION, texts.approvalPolicy({ delayMinutes: 5 }));
    const approved = async () => {
      const v = await texts.write(writer, draft({ title: "Later" }));
      await slow.decide(checker, v.approvalId!, "approve");
      expect((await row(v.id))?.state).toBe("waiting");
      await db.admin.query(
        "update tenancy.approval_request set delay_until = now() - interval '1 minute' where id = $1",
        [v.approvalId],
      );
      return v;
    };
    const timer = ctx("svc_wf", ["SVC_WORKFLOW"], "tnt_a", "service");
    const v = await approved();
    await slow.executeDue(timer, v.approvalId!, { kind: "timer", ref: "sca_1" });
    expect(await row(v.id)).toEqual({ state: "published", published_by: "usr_checker" });
    const own = await approved();
    await slow.execute(writer, own.approvalId!);
    expect(await row(own.id)).toEqual({ state: "published", published_by: "usr_checker" });
    // Run by a process that does not know these texts: the item is not stuck.
    const lost = await approved();
    await engine().executeDue(timer, lost.approvalId!, { kind: "timer", ref: "sca_2" });
    expect(await texts.refresh(writer, lost.id)).toMatchObject({ state: "returned" });
    expect((await texts.write(writer, draft({ itemId: lost.itemId }))).seq).toBe(2);
  });

  it("with two levels it names the person who gave the last approval, and an item keeps its kind", async () => {
    const two = make({
      kinds: {
        help_article: { writerRoles: ["UDF_RE_GRO"], reviewMaxDays: 184 },
        notice: { writerRoles: ["UDF_RE_GRO"] },
      },
    });
    const level = { checkerRoles: ["UDF_RE_COMPLIANCE"], checkers: 1 };
    const v = await two.write(writer, draft(), { riskClass: "R3", levels: [level, level] });
    await approvals.decide(checker, v.approvalId!, "approve");
    expect(await row(v.id)).toEqual({ state: "waiting", published_by: null });
    await approvals.decide(ctx("usr_head", ["UDF_RE_COMPLIANCE"]), v.approvalId!, "approve");
    expect(await row(v.id)).toEqual({ state: "published", published_by: "usr_head" });
    expect(await why(two.write(writer, draft({ kind: "notice", itemId: v.itemId })))).toBe(
      "ConflictError",
    );
  });

  it("a request that has expired frees the item", async () => {
    const v = await store.write(writer, draft({ title: "Forgotten" }));
    expect(await store.refresh(writer, v.id)).toMatchObject({ state: "waiting" });
    const before = now;
    try {
      now = new Date(Date.now() + 400 * 86_400_000);
      expect(await store.refresh(writer, v.id)).toMatchObject({ state: "returned" });
    } finally {
      now = before;
    }
    expect((await store.write(writer, draft({ itemId: v.itemId }))).seq).toBe(2);
  });

  it("is not published once its review day has come", async () => {
    const v = await store.write(writer, draft({ title: "Late", reviewOn: "2026-12-26" }));
    const before = now;
    try {
      now = new Date("2026-12-26T06:00:00Z");
      expect(await why(approvals.decide(checker, v.approvalId!, "approve"))).toBe("review_day");
    } finally {
      now = before;
    }
    expect((await approvals.get(checker, v.approvalId!)).state).toBe("pending");
    expect(await read(customer, { itemId: v.itemId })).toEqual([]);
  });

  it("a writer works on the kinds that their role writes, a checker on all", async () => {
    const two = make({
      kinds: {
        help_article: { writerRoles: ["UDF_RE_GRO"] },
        notice: { writerRoles: ["UDF_RE_OTHER"] },
      },
    });
    const other = ctx("usr_other_writer", ["UDF_RE_OTHER"]);
    const v = await publish(draft({ title: "Not theirs" }));
    const q = { itemId: v.itemId, locale: "en-IN", reason: "It is wrong" };
    expect(await why(two.versions(other, v.itemId))).toBe("not_allowed");
    expect(await why(two.refresh(other, v.id))).toBe("not_allowed");
    expect(await why(two.retire(other, q))).toBe("not_allowed");
    expect(await why(two.retire(checker, { ...q, versionId: newId("tcv") }))).toBe("ConflictError");
    expect((await row(v.id))?.state).toBe("published");
    expect(await two.retire(checker, { ...q, versionId: v.id })).toMatchObject({
      state: "retired",
    });
  });

  it("says what is too long or cannot be kept, and works in any time zone", async () => {
    const block = (text: string) => ({
      _type: "block" as const,
      style: "normal" as const,
      children: [{ _type: "span" as const, text, marks: [] }],
      markDefs: [],
    });
    for (const over of [
      { body: Array.from({ length: 501 }, () => block("x")) },
      { body: [block("x".repeat(140_000))] },
      { body: [block("a\0b")] },
      { body: [block("a\ud800b")] },
      { title: "a\0b" },
      { title: "a\nb" },
      { owner: "Desk\ud800" },
      {
        sources: Array.from({ length: 20 }, () => ({
          title: "Law",
          url: `https://a.example.test/${"x".repeat(2000)}`,
        })),
      },
      { sources: [{ title: "RBI", url: "https://rbi.org.in@evil.example.test/" }] },
    ])
      expect(
        await why(store.write(writer, draft(over as never))),
        JSON.stringify(over).slice(0, 80),
      ).toBe("invalid");
    // The most that the code allows is allowed by the database: many short pieces cost the most.
    const spans = Array.from({ length: 6 }, () => ({ _type: "span", text: "a", marks: [] }));
    const most = Array.from({ length: 420 }, () => ({ ...block("a"), children: spans }));
    expect((await store.write(writer, draft({ body: most as never }))).state).toBe("waiting");
    const before = now;
    try {
      now = new Date("2026-12-26T02:00:00Z");
      const west = make({ timeZone: "America/New_York" });
      expect((await west.write(writer, draft({ reviewOn: "2026-12-26" }))).state).toBe("waiting");
      const east = make({
        timeZone: "Pacific/Kiritimati",
        kinds: { help_article: { writerRoles: ["UDF_RE_GRO"] } },
      });
      now = new Date("2026-12-26T12:00:00Z");
      expect((await east.write(writer, draft({ reviewOn: "2027-12-28" }))).state).toBe("waiting");
    } finally {
      now = before;
    }
  });

  it("is set up with the tenant's own roles only", () => {
    expect(() => make({ checkerRoles: ["PLT_CONTENT_EDITOR"] })).toThrow(RangeError);
    expect(() => make({ checkerRoles: [] })).toThrow(RangeError);
    expect(() => make({ kinds: { a: { writerRoles: ["AGT_X"] } } })).toThrow(RangeError);
    expect(() => make({ kinds: {} })).toThrow(RangeError);
    expect(() =>
      make({ kinds: { help: { writerRoles: ["ORG_ADMIN"], reviewMaxDays: 400 } } }),
    ).toThrow(RangeError);
  });
});
