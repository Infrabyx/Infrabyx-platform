// Evidence on a purpose record and itemised notice sets on PostgreSQL (Equator PR-EQ-008; R1-D-553).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { sha256Hex as sha } from "@infrabyx/crypto";
import { startPostgres, withTenant, type TestDatabase } from "@infrabyx/testing";
import {
  PgConsentLedger,
  PurposeConsents,
  type NoticeSetGeneral,
  type NoticeSetItemInput,
  type PurposeEvidence,
} from "../index.js";

let db: TestDatabase;
const T = "tnt_a";
const as = (id: string, ...roles: string[]) => withTenant(T, roles, { principal: { id } });
const maker = as("usr_maker", "ORG_MAKER");
const checker = as("usr_checker", "ORG_CHECKER");
const dpo = as("usr_dpo", "ORG_DPO");
const legal = as("usr_legal", "ORG_LEGAL");
const staff = as("usr_staff", "ORG_MEMBER");
const other = withTenant("tnt_b", ["ORG_CHECKER"], { principal: { id: "usr_b" } });
/** What the service hands the ledger, which itself keeps only digests of it. */
const ledgered: unknown[] = [];
const code = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; message?: string }) => e.code ?? String(e.message ?? e),
  );
const service = (
  legalApproval?: { dpoRoles: string[]; legalRoles: string[] },
  noticeMakerRoles?: string[],
) =>
  new PurposeConsents({
    kernel: db.kernel,
    audit: {
      record: (tx, e) => {
        ledgered.push(e);
        return db.audit.record(tx, e);
      },
    },
    product: "EQR",
    purposes: [
      { code: "eqr.case.run", description: "Run the case", basis: "consent", requiredFor: "case" },
      { code: "eqr.case.health", description: "Health papers", basis: "consent", sealed: true },
      { code: "eqr.news.send", description: "Send news" },
      { code: "eqr.law.keep", description: "Keep records", basis: "legal_obligation" },
    ],
    ...(legalApproval ? { legalApproval } : {}),
    ...(noticeMakerRoles ? { noticeMakerRoles } : {}),
  });
let one: PurposeConsents;
let two: PurposeConsents;
const notice: Record<string, string> = {};

const general: NoticeSetGeneral = {
  controller: "Example Private Limited",
  dpoContact: "The data protection officer, dpo@example.test",
  grievanceContact: "The grievance officer, grievance@example.test",
  rights: "Ask for a copy, a correction or erasure on the privacy page.",
  withdrawal: "Withdraw on the privacy page at any time.",
  boardComplaint: "You may complain to the Data Protection Board of India.",
};
const item = (purpose: string, more: Partial<NoticeSetItemInput> = {}): NoticeSetItemInput => ({
  noticeId: notice[purpose]!,
  dataCategories: ["name", "address"],
  retention: "Three years after the case ends.",
  recipients: ["The neutral"],
  transfer: null,
  ...more,
});
const all = () => [item("eqr.case.run"), item("eqr.case.health"), item("eqr.law.keep")];

beforeAll(async () => {
  db = await startPostgres();
  one = service();
  two = service({ dpoRoles: ["ORG_DPO"], legalRoles: ["ORG_LEGAL"] });
  for (const p of ["eqr.case.run", "eqr.case.health", "eqr.news.send", "eqr.law.keep"]) {
    const n = await one.draftNotice(maker, {
      purpose: p,
      language: "en-IN",
      body: `Notice for ${p}`,
    });
    notice[p] = (await one.approveNotice(checker, n.id)).id;
  }
});
afterAll(async () => {
  await db?.end();
});

describe("itemised notice sets (PR-EQ-008)", () => {
  it("each set says what an item is required for, whatever the purpose says (PR-EQ-053)", async () => {
    const draft = (items: NoticeSetItemInput[]) =>
      one.draftNoticeSet(maker, { code: "required", language: "en-IN", items, general });
    const required = async (items: NoticeSetItemInput[]) =>
      (await draft(items)).items.map((i) => i.requiredFor);
    // The purpose asks for "case": optional in this set; and an optional purpose required in it.
    expect(
      await required([
        item("eqr.case.run", { requiredFor: null }),
        item("eqr.news.send", { requiredFor: "updates" }),
      ]),
    ).toEqual([null, "updates"]);
    expect(await required([item("eqr.case.run"), item("eqr.news.send")])).toEqual(["case", null]);
    // It is part of what the approver sees and the hash covers.
    const a = await draft([item("eqr.case.run")]);
    const b = await draft([item("eqr.case.run", { requiredFor: null })]);
    expect(a.sha256).not.toBe(b.sha256);
    expect(b.sha256).toBe(sha(b.content));
    for (const requiredFor of ["", " ", "x".repeat(61)])
      expect(await code(draft([item("eqr.case.run", { requiredFor })]))).toMatch(/requiredFor/);
  });

  it("a data protection officer the product names drafts a set, and another person approves it (PR-EQ-053)", async () => {
    const officer = as("usr_dpo_one", "ORG_DPO");
    const input = { code: "drafted", language: "en-IN", items: all(), general };
    expect(await code(two.draftNoticeSet(officer, input))).toBe("IPB-UX-011");
    const svc = service({ dpoRoles: ["ORG_DPO"], legalRoles: ["ORG_LEGAL"] }, ["ORG_DPO"]);
    const s = await svc.draftNoticeSet(officer, input);
    expect(await code(svc.approveNoticeSet(officer, s.id, { as: "dpo" }))).toBe("IPB-SEC-006");
    await svc.approveNoticeSet(as("usr_dpo_two", "ORG_DPO"), s.id, { as: "dpo" });
    const done = await svc.approveNoticeSet(as("usr_lawyer", "ORG_LEGAL"), s.id, { as: "legal" });
    expect(done).toMatchObject({ state: "published", makerId: "usr_dpo_one" });
  });

  it("one hash covers every word shown; one approval publishes, and the version before retires", async () => {
    const d = await one.draftNoticeSet(maker, {
      code: "party",
      language: "en-IN",
      items: all(),
      general,
    });
    expect(d).toMatchObject({ version: 1, state: "draft", legalRequired: false, general });
    expect(d.items.map((i) => [i.purpose, i.basis, i.requiredFor, i.sealed])).toEqual([
      ["eqr.case.run", "consent", "case", false],
      ["eqr.case.health", "consent", null, true],
      ["eqr.law.keep", "legal_obligation", null, false],
    ]);
    expect(d.items[0]!.body).toBe("Notice for eqr.case.run");
    expect(d.sha256).toBe(sha(d.content));
    expect(await one.currentNoticeSet(staff, "party", "en-IN")).toBeNull();
    expect(await code(one.approveNoticeSet(staff, d.id))).toBe("IPB-UX-011");
    expect(await code(one.approveNoticeSet(as("usr_maker", "ORG_ADMIN"), d.id))).toBe(
      "IPB-SEC-006",
    );
    expect(await code(one.approveNoticeSet(other, d.id))).toBe("IPB-WEB-002");
    expect(await one.approveNoticeSet(checker, d.id)).toMatchObject({
      state: "published",
      approvedBy: "usr_checker",
    });
    expect(await one.noticeSet(other, d.id)).toBeNull();

    const d2 = await one.draftNoticeSet(maker, {
      code: "party",
      language: "en-IN",
      items: [item("eqr.case.run")],
      general,
    });
    expect(d2.version).toBe(2);
    await one.approveNoticeSet(checker, d2.id);
    expect((await one.noticeSet(staff, d.id))?.state).toBe("retired");
    expect((await one.currentNoticeSet(staff, "party", "en-IN"))?.id).toBe(d2.id);
    for (const sql of [
      "update consent.notice_set set content = '{}' where id = $1",
      "update consent.notice_set set state = 'draft' where id = $1",
      "update consent.notice_set set approved_by = 'usr_x' where id = $1",
      "delete from consent.notice_set where id = $1",
    ])
      expect(await code(db.admin.query(sql, [d2.id]))).toBe("42501");
  });

  it("refuses a purpose twice, another language, a draft notice and an empty text", async () => {
    const draft = (items: NoticeSetItemInput[], g = general) =>
      code(one.draftNoticeSet(maker, { code: "bad", language: "en-IN", items, general: g }));
    expect(await draft([])).toMatch(/1 to 40 items/);
    expect(await draft([item("eqr.case.run"), item("eqr.case.run")])).toMatch(/twice/);
    expect(await draft([item("eqr.case.run", { retention: " " })])).toMatch(/retention/);
    expect(await draft([item("eqr.case.run")], { ...general, rights: "" })).toMatch(/rights/);
    const n = await one.draftNotice(maker, {
      purpose: "eqr.case.run",
      language: "hi-IN",
      body: "सूचना",
    });
    expect(await draft([item("eqr.case.run", { noticeId: n.id })])).toBe("IPB-WEB-002");
    await one.approveNotice(checker, n.id);
    expect(await draft([item("eqr.case.run", { noticeId: n.id })])).toMatch(/is in hi-IN/);
  });

  it("an older draft never replaces a newer version, and two approvals at once do not clash", async () => {
    const draft = () =>
      one.draftNoticeSet(maker, { code: "race", language: "en-IN", items: all(), general });
    const [v1, v2, v3] = [await draft(), await draft(), await draft()];
    await one.approveNoticeSet(checker, v2.id);
    expect(await code(one.approveNoticeSet(checker, v1.id))).toBe("IPB-WEB-002");
    const v4 = await draft();
    const both = await Promise.all([v3, v4].map((s) => code(one.approveNoticeSet(checker, s.id))));
    expect(both[1]).toBeNull();
    expect([null, "IPB-WEB-002"]).toContain(both[0]);
    expect((await one.currentNoticeSet(staff, "race", "en-IN"))?.id).toBe(v4.id);
  });

  it("with the legal approval: two people, neither the maker, in either order", async () => {
    const draft = (c = "staff") =>
      two.draftNoticeSet(maker, { code: c, language: "en-IN", items: all(), general });
    const d = await draft();
    expect(d.legalRequired).toBe(true);
    expect(await code(two.approveNoticeSet(dpo, d.id))).toMatch(/say which one/);
    expect(await code(two.approveNoticeSet(checker, d.id, { as: "dpo" }))).toBe("IPB-UX-011");
    const both = (id: string) => as(id, "ORG_DPO", "ORG_LEGAL");
    expect(await code(two.approveNoticeSet(both("usr_maker"), d.id, { as: "legal" }))).toBe(
      "IPB-SEC-006",
    );
    expect(await two.approveNoticeSet(both("usr_legal"), d.id, { as: "legal" })).toMatchObject({
      state: "draft",
      legalApprovedBy: "usr_legal",
    });
    expect(await code(two.approveNoticeSet(both("usr_legal"), d.id, { as: "dpo" }))).toBe(
      "IPB-SEC-006",
    );
    expect(await code(two.approveNoticeSet(legal, d.id, { as: "legal" }))).toBe("IPB-WEB-002");
    expect(await two.approveNoticeSet(dpo, d.id, { as: "dpo" })).toMatchObject({
      state: "published",
      approvedBy: "usr_dpo",
    });
    // Turning the option off later does not loosen a set that was drafted under it.
    const e = await draft("later");
    expect(await code(one.approveNoticeSet(checker, e.id))).toMatch(/draft it again/);
    // And a set drafted before the option was on is not published by one person under it.
    const early = await one.draftNoticeSet(maker, {
      code: "staff",
      language: "en-IN",
      items: all(),
      general,
    });
    expect(await code(two.approveNoticeSet(dpo, early.id))).toMatch(/draft it again/);
    expect(await code(two.approveNoticeSet(dpo, early.id, { as: "dpo" }))).toMatch(/again/);
    expect((await two.currentNoticeSet(staff, "staff", "en-IN"))?.id).toBe(d.id);
    // The database holds to it as well.
    expect(
      await code(
        db.admin.query(
          "update consent.notice_set set state = 'published', published_at = now(), approved_by = 'usr_x', approved_at = now() where id = $1",
          [e.id],
        ),
      ),
    ).toBe("23514");
  });
});

describe("evidence on a purpose record (PR-EQ-008)", () => {
  const grant = (
    svc: PurposeConsents,
    more: {
      purpose?: string;
      noticeSetId?: string;
      evidence?: PurposeEvidence;
      method?: "ASSISTED";
    },
    subjectRef = "pty_1",
  ) =>
    svc.grant(staff, {
      subjectRef,
      purpose: more.purpose ?? "eqr.case.run",
      noticeId: notice[more.purpose ?? "eqr.case.run"]!,
      method: more.method ?? "SELF_SERVICE",
      ...(more.noticeSetId ? { noticeSetId: more.noticeSetId } : {}),
      ...(more.evidence ? { evidence: more.evidence } : {}),
    });
  const guardian = (more = {}): PurposeEvidence => ({
    actor: {
      type: "guardian",
      ref: "pty_parent",
      linkId: "lnk_1",
      verification: { method: "digilocker_age_token", at: new Date(), ref: "chk_9" },
      ...more,
    },
  });

  it("a grant without evidence is what it was", async () => {
    const g = await grant(one, {}, "pty_plain");
    expect(Object.keys(g).sort()).toEqual([
      "granted",
      "language",
      "noticeId",
      "noticeSha256",
      "noticeVersion",
      "receiptId",
      "recordedAt",
    ]);
    expect(await one.record(staff, g.receiptId)).toMatchObject({
      basis: "consent",
      actor: null,
      copy: null,
      details: null,
      noticeSetSha256: null,
    });
  });

  it("keeps the set, the words shown, the guardian and the details; the ledger keeps no names", async () => {
    const set = (await one.currentNoticeSet(staff, "party", "en-IN"))!;
    const g = await grant(one, {
      noticeSetId: set.id,
      evidence: {
        ...guardian(),
        channel: "web",
        surface: { id: "case.start", copy: " I agree " },
        details: { otp_ref: "otp_secret_7" },
        consentManagerRef: "cm_42",
      },
    });
    expect(g).toMatchObject({ granted: true, noticeSetId: set.id });
    expect(await one.record(staff, g.receiptId)).toMatchObject({
      subjectRef: "pty_1",
      action: "granted",
      noticeSetSha256: set.sha256,
      channel: "web",
      surfaceId: "case.start",
      copy: " I agree ",
      copySha256: sha(" I agree "),
      details: { otp_ref: "otp_secret_7" },
      consentManagerRef: "cm_42",
      actor: {
        type: "guardian",
        ref: "pty_parent",
        linkId: "lnk_1",
        verification: { method: "digilocker_age_token", ref: "chk_9" },
      },
    });
    expect(await one.record(other, g.receiptId)).toBeNull();
    const entry = JSON.stringify(
      ledgered.filter((x) => (x as { resourceId: string }).resourceId === g.receiptId),
    );
    expect(entry).toContain("digilocker_age_token");
    expect(entry).not.toMatch(/pty_parent|chk_9|otp_secret_7|cm_42/);
    // The same words again are kept once.
    await grant(one, { evidence: { surface: { id: "case.start", copy: " I agree " } } });
    expect((await db.admin.query("select 1 from consent.surface_copy")).rowCount).toBe(1);
  });

  it("refuses an unverified guardian, the person as their own guardian and a late check", async () => {
    const refused = (e: PurposeEvidence) => code(grant(one, { evidence: e }));
    expect(await refused({ actor: { type: "guardian", ref: "pty_parent" } })).toMatch(/verified/);
    expect(await refused(guardian({ ref: "pty_1" }))).toMatch(/another person/);
    expect(
      await refused(
        guardian({ verification: { method: "m", at: new Date(Date.now() + 3_600_000) } }),
      ),
    ).toMatch(/before the consent/);
    expect(await refused(guardian({ ref: "pty_1 " }))).toMatch(/another person/);
    expect(await refused({ details: { a: "x\0y" } })).toMatch(/NUL/);
    expect(await refused({ surface: { id: "s", copy: "x\0y" } })).toMatch(/NUL/);
    // As many short values as the limit allows still fit the database's own form of the JSON.
    expect(await refused({ details: { a: Array.from({ length: 3990 }, () => 1) } })).toBeNull();
    expect(await refused({ actor: { type: "assisted" } })).toMatch(/ASSISTED/);
    // A guardian may withdraw without a new check.
    expect(
      await one.withdraw(staff, {
        subjectRef: "pty_1",
        purpose: "eqr.case.run",
        method: "SELF_SERVICE",
        evidence: { actor: { type: "guardian", ref: "pty_parent" } },
      }),
    ).toMatchObject({ granted: false });
    // The database refuses it too, whatever writes the row.
    expect(
      await code(
        db.admin.query(
          `insert into consent.purpose_record (id, tenant_id, subject_ref, purpose, action, notice_id, notice_version,
             language, notice_sha256, method, actor_id, actor_type, guardian_ref)
           select 'cpr_01J00000000000000000000000', tenant_id, subject_ref, purpose, action, notice_id, notice_version,
             language, notice_sha256, method, actor_id, 'guardian', 'pty_parent'
             from consent.purpose_record where action = 'granted' limit 1`,
        ),
      ),
    ).toBe("23514");
  });

  it("asks consent only where consent is the basis", async () => {
    expect(await code(grant(one, { purpose: "eqr.law.keep" }))).toMatch(/legal_obligation/);
    const d = await one.draftNoticeSet(maker, {
      code: "claims",
      language: "en-IN",
      items: [item("eqr.case.run", { basis: "legal_claim_s17_1_a" }), item("eqr.case.health")],
      general,
    });
    expect(await code(grant(one, { noticeSetId: d.id }))).toBe("IPB-WEB-002"); // a draft
    await one.approveNoticeSet(checker, d.id);
    expect(await code(grant(one, { noticeSetId: d.id }))).toMatch(/legal_claim_s17_1_a/);
    expect(await code(grant(one, { noticeSetId: d.id, purpose: "eqr.news.send" }))).toBe(
      "IPB-WEB-002",
    );
  });

  it("an expired grant is not a consent", async () => {
    const expiresAt = new Date(Date.now() + 1500);
    const g = await grant(one, { evidence: { expiresAt } }, "pty_exp");
    expect(g).toMatchObject({ granted: true, expiresAt: expiresAt.toISOString() });
    expect(
      await code(grant(one, { evidence: { expiresAt: new Date(Date.now() - 1) } }, "pty_exp")),
    ).toMatch(/future/);
    await new Promise((ok) => setTimeout(ok, 1700));
    expect(await one.consentState(staff, "pty_exp", "eqr.case.run")).toMatchObject({
      granted: false,
      receiptId: g.receiptId,
    });
    // The CONSENT port reads the same record the same way.
    const port = new PgConsentLedger({
      kernel: db.kernel,
      audit: db.audit,
      product: "EQR",
      texts: {} as never,
    });
    const read = await port.latestByPrincipal("pty_exp", { tenantId: T });
    expect(read).toMatchObject([{ purpose: "eqr.case.run", granted: false }]);
  });

  it("with the legal approval, a grant names a set that had it", async () => {
    expect(await code(grant(two, {}))).toMatch(/names the notice set/);
    const oldSet = (await one.currentNoticeSet(staff, "party", "en-IN"))!;
    expect(await code(grant(two, { noticeSetId: oldSet.id }))).toBe("IPB-WEB-002");
    const set = (await two.currentNoticeSet(staff, "staff", "en-IN"))!;
    expect(await grant(two, { noticeSetId: set.id })).toMatchObject({ noticeSetId: set.id });
  });
});
