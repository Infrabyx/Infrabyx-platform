// Published texts carried from one environment to another (PR-EQ-1012; R1-D-824): two databases.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { canonicalDigest } from "@infrabyx/crypto";
import {
  FakeLawRegister,
  MemoryStorage,
  platformContext,
  startPostgres,
  testPng,
  type TestDatabase,
} from "@infrabyx/testing";
import {
  CmsStudio,
  ContentCarry,
  MediaLibrary,
  openCarryFile,
  PolicyStudio,
  policyTemplate,
  type CarryReport,
} from "../index.js";

const FROM = "brd_01JB0000000000000000000001";
const TO = "brd_01JB0000000000000000000009";
const a = platformContext(["PLT_CONTENT_EDITOR"], "tnt_platform", "usr_editor_a");
const b = platformContext(["PLT_CONTENT_EDITOR"], "tnt_platform", "usr_editor_b");
const legal = platformContext(["PLT_LEGAL_REVIEWER"], "tnt_platform", "usr_legal");
const dpo = platformContext(["PLT_DPO"], "tnt_platform", "usr_dpo");
const admin = platformContext(["PLT_SUPER_ADMIN"], "tnt_platform", "usr_admin");

interface Env {
  db: TestDatabase;
  studio: CmsStudio;
  policies: PolicyStudio;
  media: MediaLibrary;
  carry: ContentCarry;
}
const env = async (): Promise<Env> => {
  const db = await startPostgres();
  const base = { kernel: db.kernel, audit: db.audit, product: "EQU" };
  const studio = new CmsStudio(base);
  const policies = new PolicyStudio({ ...base, lawRegister: new FakeLawRegister() });
  return {
    db,
    studio,
    policies,
    media: new MediaLibrary({ ...base, storage: new MemoryStorage() }),
    carry: new ContentCarry({ ...base, studio, policies }),
  };
};
let one: Env;
let two: Env;
const refusal = (p: Promise<unknown>) =>
  p.then(
    () => null,
    (e: { code?: string; meta?: { reason?: string } }) => e.meta?.reason ?? e.code ?? String(e),
  );
const reviewed = () =>
  policyTemplate("cookies")
    .body.replace(/\[COUNSEL\][^\n]*/g, "Reviewed wording.")
    .replace(/\{\{[^}]*\}\}/g, "a value");
/** The real way of a policy into effect: its maker, the privacy officer where asked, another person. */
const inEffect = async (e: Env, id: string) => {
  await e.policies.submit(legal, id);
  if ((await e.policies.get(legal, id)).privacyClass) await e.policies.dpoApprove(dpo, id);
  await e.policies.approve(admin, id);
  await e.policies.tick(new Date(Date.now() + 10 * 86_400_000));
};
const words = (text: string) => [
  { _type: "block", style: "normal", markDefs: [], children: [{ _type: "span", text, marks: [] }] },
];
const article = (text: string, more: unknown[] = []) => ({
  template: "article",
  blocks: [{ type: "rich_text", slot: "body", content: words(text) }, ...more],
});
const publish = async (e: Env, id: string) => {
  await e.studio.submit(a, id);
  await e.studio.approve(b, id);
  await e.studio.publishNow(b, id);
};
const results = (r: CarryReport) => Object.fromEntries(r.items.map((i) => [i.title, i.result]));
const idOf = (r: CarryReport, title: string) => r.items.find((i) => i.title === title)!.id!;
const PNG = testPng(8, 8);
const picture = (e: Env) =>
  e.media.upload(a, {
    fileName: "p.png",
    mime: "image/png",
    bytes: PNG,
    altText: "A plain square",
  });

let file: { text: string; sha256: string };
let ids: Record<string, string>;
beforeAll(async () => {
  [one, two] = await Promise.all([env(), env()]);
  const pic = await picture(one);
  const claim = await one.studio.proposeClaim(a, {
    text: "Twelve offices in India",
    value: "12",
    asOf: "2026-12-01",
    sourceUrl: "https://example.com/offices",
    reviewDue: "2027-12-01",
  });
  await one.studio.assignClaim(legal, claim.id, { evidenceClass: "E2" });
  const make = async (title: string, slug: string, body: unknown, parentId?: string) => {
    const r = await one.studio.createItem(a, {
      type: "page",
      packId: FROM,
      title,
      slug,
      body,
      claimsRefs: title === "About us" ? [claim.id] : [],
      ...(parentId ? { parentId } : {}),
    });
    await publish(one, r.item.id);
    return r.item.id;
  };
  const about = await make(
    "About us",
    "about-us",
    article("Who we are.", [{ type: "media", slot: "body", media_id: pic.id }]),
  );
  const child = await make("Our offices", "our-offices", article("Where we are."), about);
  const draft = await one.studio.createItem(a, {
    type: "page",
    packId: FROM,
    title: "Not yet",
    slug: "not-yet",
    body: article("A secret plan."),
  });
  await one.studio.saveDraft(a, child, {
    title: "Our offices",
    body: article("An open change that nobody approved."),
  });
  ids = { about, child, draft: draft.item.id, claim: claim.id, pic: pic.id };
  const set = await one.policies.createSet(legal, FROM);
  const body = reviewed();
  const at = new Date(Date.now() + 1000);
  const p = await one.policies.draft(legal, {
    setId: set.id,
    key: "cookies",
    body,
    summaryOfChanges: "First text",
    effectiveAt: at,
  });
  await inEffect(one, p.id);
  const w = await one.carry.write(a, { packId: FROM, from: "staging", policies: true });
  file = { text: w.text, sha256: w.file.sha256 };
});
afterAll(async () => {
  await Promise.all([one?.db.end(), two?.db.end()]);
});
const read = (over: Partial<Parameters<ContentCarry["read"]>[2]> = {}, text = file.text) =>
  two.carry.read(a, text, { sha256: file.sha256, packId: TO, parts: ["items"], ...over });

describe("texts carried to another environment (PR-EQ-1012)", () => {
  it("writes only what is published, with its sources, and the ledger keeps the hash", async () => {
    const f = openCarryFile(file.text);
    expect(f.items.map((i) => i.title)).toEqual(["About us", "Our offices"]);
    expect(file.text).not.toMatch(/secret plan|nobody approved/);
    expect(file.text).not.toMatch(/usr_/);
    expect(f.claims).toMatchObject([
      { ref: ids.claim, source_url: "https://example.com/offices", evidence_class: "E2" },
    ]);
    expect(f.pictures).toMatchObject([{ ref: ids.pic, mime: "image/png" }]);
    expect(f.policies.map((p) => p.key)).toEqual(["cookies"]);
    expect(f.policy_params).toBeNull();
    const l = await one.db.admin.query(
      "select resource_id, actor_id from audit.ledger where action = 'cms.carry.write'",
    );
    expect(l.rows).toEqual([{ resource_id: file.sha256, actor_id: "usr_editor_a" }]);
    expect(
      await refusal(one.carry.write(a, { packId: FROM, from: "staging", itemIds: [ids.draft!] })),
    ).toBe("carry_items");
    expect(await refusal(one.carry.write(legal, { packId: FROM, from: "staging" }))).toBe(
      "IPB-UX-011",
    );
  });

  it("refuses a file that was changed, is not the approved one, or is of another product", async () => {
    const changed = file.text.replace("Who we are.", "Who we were.");
    expect(await refusal(read({}, changed))).toBe("carry_hash");
    // Whoever changes the hashes as well has another file than the approved one.
    const f = JSON.parse(changed) as { items: Record<string, unknown>[]; sha256?: string };
    f.items[0]!.sha256 = canonicalDigest({
      title: f.items[0]!.title,
      body: f.items[0]!.body,
      seo: f.items[0]!.seo,
    });
    delete f.sha256;
    f.sha256 = canonicalDigest(f);
    expect(await refusal(read({}, JSON.stringify(f)))).toBe("carry_not_approved");
    expect(await refusal(read({}, "{}"))).toBe("carry_format");
    expect(await refusal(read({}, "no json"))).toBe("carry_format");
    const other = new ContentCarry({
      kernel: two.db.kernel,
      audit: two.db.audit,
      product: "FBX",
      studio: two.studio,
    });
    expect(
      await refusal(
        other.read(a, file.text, { sha256: file.sha256, packId: TO, parts: ["items"] }),
      ),
    ).toBe("carry_product");
    expect((await two.studio.list(a)).length).toBe(0);
  });

  it("makes drafts that two people of this environment approve, and says what is missing", async () => {
    const r = await read();
    expect(results(r)).toEqual({ "About us": "drafted", "Our offices": "drafted" });
    expect(r).toMatchObject({ claimsProposed: 1, missingPictures: [{ ref: ids.pic }] });
    expect(r.openLinks).toEqual([{ ref: ids.about, names: [ids.pic] }]);
    const about = await two.studio.get(a, idOf(r, "About us"));
    expect(about).toMatchObject({ status: "draft", publishedRevisionId: null, packId: TO });
    expect(about.claimsRefs).not.toContain(ids.claim);
    expect((await two.studio.get(a, idOf(r, "Our offices"))).parentId).toBe(about.id);
    // The picture is missing: the page cannot go out.
    expect(await refusal(two.studio.submit(a, about.id))).toBe("IPB-CMS-007");

    const pic = await picture(two);
    const again = await read();
    expect(results(again)).toEqual({ "About us": "changed", "Our offices": "unchanged" });
    expect(again).toMatchObject({ claimsProposed: 0, missingPictures: [], openLinks: [] });
    const rev = await two.studio.revisions(a, about.id);
    expect(JSON.stringify(rev.at(-1)!.body)).toContain(pic.id);
    expect(rev.at(-1)!.source).toBe("import");

    // The claim has no class here until this environment's legal reviewer gives it one.
    await two.studio.assignClaim(legal, about.claimsRefs[0]!, { evidenceClass: "E2" });
    await two.studio.submit(a, about.id);
    expect(await refusal(two.studio.approve(a, about.id))).toBe("IPB-CMS-004");
    await two.studio.approve(b, about.id);
    await two.studio.publishNow(b, about.id);
    expect(results(await read())).toEqual({ "About us": "unchanged", "Our offices": "unchanged" });
  });

  it("leaves alone what a person works on here", async () => {
    const page = (await two.studio.list(a)).find((i) => i.title === "Our offices")!;
    await two.studio.saveDraft(a, page.id, {
      title: "Our offices",
      body: article("My own words."),
    });
    expect(results(await read())["Our offices"]).toBe("busy");
    const about = (await two.studio.list(a)).find((i) => i.title === "About us")!;
    await two.studio.saveDraft(a, about.id, { title: "About us", body: article("Newer here.") });
    await publish(two, about.id);
    // Published here since: a draft beside it, and the page goes on serving.
    expect(results(await read())["About us"]).toBe("changed");
    const now = await two.studio.get(a, about.id);
    expect(now.status).toBe("draft");
    expect(now.publishedRevisionId).not.toBe(now.currentRevisionId);
  });

  it("drafts the policies by their maker, and asks for the kind of a change", async () => {
    const on = new Date(Date.now() + 5 * 86_400_000);
    const q = { sha256: file.sha256, packId: TO, parts: ["policies"] as const };
    await expect(two.carry.read(legal, file.text, q)).rejects.toThrow(/take effect/);
    expect(await refusal(two.carry.read(a, file.text, { ...q, policiesEffectiveAt: on }))).toBe(
      "IPB-UX-011",
    );
    const go = (policyChange?: Record<string, "MAJOR" | "MINOR">) =>
      two.carry.read(legal, file.text, {
        ...q,
        policiesEffectiveAt: on,
        ...(policyChange ? { policyChange } : {}),
      });
    const r = await go();
    expect(r.policies).toMatchObject([{ ref: "cookies", result: "drafted" }]);
    expect(await two.policies.get(legal, r.policies[0]!.id!)).toMatchObject({
      state: "draft",
      makerId: "usr_legal",
      versionLabel: "1.0",
    });
    expect((await go()).policies[0]!.result).toBe("unchanged");
    await two.policies.editDraft(legal, r.policies[0]!.id!, {
      body: `${reviewed()}\n\nOther words of this place.`,
    });
    expect((await go()).policies[0]!.result).toBe("busy");
    await inEffect(two, r.policies[0]!.id!);
    expect((await go()).policies[0]!.result).toBe("needs_change_class");
    const next = await go({ cookies: "MINOR" });
    expect(next.policies[0]!.result).toBe("changed");
    expect((await two.policies.get(legal, next.policies[0]!.id!)).versionLabel).toBe("1.1");
  });

  it("the parameters go only when they were asked for, as a proposal", async () => {
    const set = (await one.policies.setFor(admin, FROM))!;
    await one.policies.proposeParams(legal, set.id, { court_city: "Mumbai" });
    await one.policies.approveParams(admin, set.id);
    const w = await one.carry.write(a, {
      packId: FROM,
      from: "staging",
      policies: true,
      policyParams: true,
    });
    const r = await two.carry.read(legal, w.text, {
      sha256: w.file.sha256,
      packId: TO,
      parts: ["policies"],
      policiesEffectiveAt: new Date(Date.now() + 86_400_000),
    });
    expect(r.paramsProposed).toBe(true);
    expect(await two.policies.setFor(admin, TO)).toMatchObject({
      params: {},
      pendingParams: { court_city: "Mumbai" },
      pendingMakerId: "usr_legal",
    });
  });
});
