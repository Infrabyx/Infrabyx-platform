// Published texts carried from one environment to another as one file (Equator PR-EQ-1012; R1-D-824).
// The file holds what is published: pages and other items, the claims they rest on with their
// sources, and the policies in effect. Reading it in makes DRAFTS through the Studio's own steps, so
// every check, role and second person of the target counts as if the text had been typed there. It
// approves nothing, publishes nothing, and it is not a seed.
import { z } from "zod";
import { IpbError } from "@infrabyx/contracts/errors";
import type { AuditSink, KernelContext, MutationKernel, Tx } from "@infrabyx/contracts/kernel";
import { canonicalDigest } from "@infrabyx/crypto";
import { policyTemplates } from "./policy-template.js";
import type { PolicyStudio } from "./policies.js";
import type { ItemRow, RevisionRow } from "./repo.js";
import { EDITOR_ROLES, type CmsStudio } from "./studio.js";
import { CONTENT_TYPES, PUBLISH_DEFERRED, type ContentType } from "./types.js";

export const CARRY_FORMAT = "infrabyx-cms-carry";
/** The most items, claims or policies of one file. */
export const CARRY_MAX = 2000;

const sha = z.string().regex(/^[0-9a-f]{64}$/);
const ref = z.string().regex(/^[a-z]{2,5}_[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
const json = z.record(z.string(), z.unknown());

const CarriedItem = z
  .object({
    ref,
    type: z.enum(CONTENT_TYPES),
    locale: z.string().min(2).max(20),
    translation_group: ref,
    parent: ref.nullable(),
    slug: z.string().max(200).nullable(),
    title: z.string().min(1).max(500),
    body: json,
    seo: json,
    claims: z.array(ref).max(200),
    tags: z.array(z.string().max(100)).max(100),
    machine_translated: z.boolean(),
    sha256: sha,
  })
  .strict();
const CarriedClaim = z
  .object({
    ref,
    text: z.string().min(1).max(500),
    value: z.string().nullable(),
    unit: z.string().nullable(),
    as_of: z.iso.date(),
    kind: z.enum(["figure", "certification", "audit", "permission", "category"]),
    evidence_class: z.enum(["E0", "E1", "E2", "E3", "E4"]),
    source_url: z.string().startsWith("https://").max(2000).nullable(),
    review_due: z.iso.date(),
  })
  .strict();
const CarriedPicture = z
  .object({ ref, sha256: sha, mime: z.string().max(100), alt_text: z.string().nullable() })
  .strict();
const CarriedPolicy = z
  .object({
    key: z.string().min(1).max(100),
    version: z.string().max(20),
    title: z.string().max(500),
    body: z.string().min(1).max(500_000),
    hi_summary: z.string().max(100_000).nullable(),
    hi_machine_translated: z.boolean(),
    summary_of_changes: z.string().max(5000),
    sha256: sha,
  })
  .strict();
export const CarryFileSchema = z
  .object({
    format: z.literal(CARRY_FORMAT),
    version: z.literal(1),
    product: z.string().min(1).max(20),
    /** The name of the environment it was made in, such as `staging`. */
    from: z.string().regex(/^[a-z][a-z0-9-]{0,30}$/),
    made_at: z.iso.datetime(),
    items: z.array(CarriedItem).max(CARRY_MAX),
    claims: z.array(CarriedClaim).max(CARRY_MAX),
    /** The pictures and files that the items name: their hashes. The files are not in here. */
    pictures: z.array(CarriedPicture).max(CARRY_MAX),
    policies: z.array(CarriedPolicy).max(200),
    /** The policy parameters, only when they were asked for. */
    policy_params: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).nullable(),
    /** Over everything above (RFC 8785). */
    sha256: sha,
  })
  .strict();
export type CarryFile = z.infer<typeof CarryFileSchema>;

/** What became of one entry of the file. */
export interface CarryOutcome {
  ref: string;
  title: string;
  result:
    /** A new draft. */
    | "drafted"
    /** A new draft of something that is there already; what is published goes on serving. */
    | "changed"
    /** The same text is there already. */
    | "unchanged"
    /** Somebody is working on it in this environment: not touched. */
    | "busy"
    /** A policy that is there already: say whether the change is MAJOR or MINOR. */
    | "needs_change_class"
    | "refused";
  /** The id in this environment. */
  id: string | null;
  /** Why it was refused. */
  why?: string;
}
export interface CarryReport {
  sha256: string;
  items: CarryOutcome[];
  policies: CarryOutcome[];
  /** Claims proposed here; the legal reviewer gives each its class before the page can go out. */
  claimsProposed: number;
  /** Put these into the media library, then read the file in again. */
  missingPictures: { ref: string; sha256: string; mime: string }[];
  /** Ids inside a text that nothing in the file or in this environment answers to. */
  openLinks: { ref: string; names: string[] }[];
  paramsProposed: boolean;
}

/** Items that others point to come first; menus and footers point to everything. */
const LAST: readonly ContentType[] = ["nav_menu", "footer"];
const FIRST: readonly ContentType[] = ["form", "faq", "pricing_copy", "team_member", "office"];
const rank = (t: ContentType) => (FIRST.includes(t) ? 0 : LAST.includes(t) ? 2 : 1);

const ID = /\b[a-z]{2,5}_[0-7][0-9A-HJKMNP-TV-Z]{25}\b/g;
const contentOf = (i: Pick<CarryFile["items"][number], "title" | "body" | "seo">) => ({
  title: i.title,
  body: i.body,
  seo: i.seo,
});
const same = (a: unknown, b: unknown) => canonicalDigest(a) === canonicalDigest(b);
const mark = (r: string, digest: string) => `(${r}, sha256 ${digest})`;
const why = (e: unknown): string =>
  e instanceof IpbError ? `${e.code}: ${e.message}` : "unexpected error";
const known = (e: unknown): boolean => e instanceof IpbError || e instanceof RangeError;

function refuse(detail: string, reason: string): IpbError {
  return new IpbError("IPB-CMS-001", { detail, meta: { reason } });
}

/** Reads and checks a file: its shape, its own hash and the hash of every text in it. */
export function openCarryFile(bytes: string | Uint8Array): CarryFile {
  const text =
    typeof bytes === "string" ? bytes : new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  if (text.length > 50_000_000) throw refuse("the file is larger than 50 MB", "carry_size");
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw refuse("this is not a file of carried texts", "carry_format");
  }
  const p = CarryFileSchema.safeParse(raw);
  if (!p.success)
    throw refuse(
      `this is not a file of carried texts: ${p.error.issues[0]!.path.join(".")}`,
      "carry_format",
    );
  const { sha256, ...rest } = p.data;
  const wrong =
    canonicalDigest(rest) !== sha256 ||
    p.data.items.some((i) => canonicalDigest(contentOf(i)) !== i.sha256) ||
    p.data.policies.some((x) => canonicalDigest({ title: x.title, body: x.body }) !== x.sha256);
  if (wrong) throw refuse("the file was changed after it was made", "carry_hash");
  return p.data;
}

export interface ContentCarryOptions {
  kernel: MutationKernel;
  audit: AuditSink;
  product: string;
  studio: CmsStudio;
  /** Without it, policies are neither written into a file nor read from one. */
  policies?: PolicyStudio;
  now?: () => Date;
}

export class ContentCarry {
  constructor(private readonly o: ContentCarryOptions) {}

  private platform(ctx: KernelContext): void {
    if (ctx.scope !== "platform" || ctx.principal.type !== "user")
      throw new IpbError("IPB-UX-011", { detail: "a person of the platform carries the texts" });
  }

  /**
   * Writes the file: the published revision of every item of a pack (or of `itemIds`), the claims
   * and picture hashes they name, and the policies in effect. Drafts are never in it. The ledger
   * keeps its hash. Give that hash to whoever reads the file in, by another way than the file.
   */
  async write(
    ctx: KernelContext,
    q: {
      packId: string;
      from: string;
      itemIds?: readonly string[];
      policies?: boolean;
      /** Also the policy parameters: names of officers, addresses, law. Look at them first. */
      policyParams?: boolean;
    },
  ): Promise<{ file: CarryFile; text: string }> {
    this.platform(ctx);
    if (!ctx.principal.roles.some((r) => (EDITOR_ROLES as readonly string[]).includes(r)))
      throw new IpbError("IPB-UX-011", { detail: `needs one of ${EDITOR_ROLES.join(", ")}` });
    const made = (this.o.now?.() ?? new Date()).toISOString();
    const set = q.policies ? await this.o.policies?.setFor(ctx, q.packId) : null;
    if (q.policies && !set) throw refuse("this pack has no policies here", "carry_policies");
    return this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const rows = await tx.query<
          ItemRow & {
            r_title: string;
            r_slug: string | null;
            r_body: Record<string, unknown>;
            r_seo: Record<string, unknown>;
            r_source: string;
          }
        >(
          `select i.*, r.title as r_title, r.slug as r_slug, r.body as r_body, r.seo as r_seo, r.source as r_source
             from cms.content_item i join cms.revision r on r.id = i.published_revision_id
            where i.brand_pack_id = $1 and i.deleted_at is null
              and i.status <> 'archived' and ($2::text[] is null or i.id = any($2::text[]))
            order by i.created_at, i.id limit ${CARRY_MAX + 1}`,
          [q.packId, q.itemIds ? [...q.itemIds] : null],
        );
        if (rows.rows.length > CARRY_MAX)
          throw refuse(`more than ${CARRY_MAX} items: name them in parts`, "carry_size");
        const missing = (q.itemIds ?? []).filter((id) => !rows.rows.some((r) => r.id === id));
        if (missing.length)
          throw refuse(
            `not published in this pack: ${missing.slice(0, 5).join(", ")}`,
            "carry_items",
          );
        const items = rows.rows.map((r) => {
          const c = { title: r.r_title, body: r.r_body, seo: r.r_seo };
          return {
            ref: r.id,
            type: r.content_type,
            locale: r.locale,
            translation_group: r.translation_group_id,
            parent: r.parent_id,
            slug: r.r_slug,
            ...c,
            claims: r.claims_refs,
            tags: r.tags,
            machine_translated: r.machine_translated,
            sha256: canonicalDigest(c),
          };
        });
        const named = [
          ...new Set(
            items.flatMap((i) => [...(JSON.stringify(i.body).match(ID) ?? []), ...i.claims]),
          ),
        ];
        const claims = await tx.query<CarryFile["claims"][number]>(
          `select id as ref, text, value, unit, as_of::text as as_of, kind, evidence_class, source_url,
                  review_due::text as review_due
             from cms.claim where id = any($1::text[]) order by id`,
          [named],
        );
        const pictures = await tx.query<CarryFile["pictures"][number]>(
          "select id as ref, sha256, mime, alt_text from cms.media where id = any($1::text[]) and deleted_at is null order by id",
          [named],
        );
        const policies = set
          ? (
              await tx.query<Omit<CarryFile["policies"][number], "sha256">>(
                `select policy_key as key, version_label as version, title, body, hi_summary,
                        hi_machine_translated, summary_of_changes
                   from cms.policy_instance
                  where policy_set_id = $1 and state = 'effective' and not seeded_placeholder
                  order by policy_key`,
                [set.id],
              )
            ).rows.map((p) => ({ ...p, sha256: canonicalDigest({ title: p.title, body: p.body }) }))
          : [];
        const rest = {
          format: CARRY_FORMAT,
          version: 1,
          product: this.o.product,
          from: q.from,
          made_at: made,
          items,
          claims: claims.rows,
          pictures: pictures.rows,
          policies,
          policy_params: q.policyParams && set ? set.params : null,
        };
        const file = openCarryFile(JSON.stringify({ ...rest, sha256: canonicalDigest(rest) }));
        await this.o.audit.record(tx, {
          action: "cms.carry.write",
          resourceType: "cms_carry",
          resourceId: file.sha256,
          after: {
            pack: q.packId,
            from: q.from,
            items: items.length,
            claims: file.claims.length,
            policies: policies.length,
            params: file.policy_params !== null,
          },
        });
        return { file, text: `${JSON.stringify(file, null, 2)}\n` };
      },
      { action: "cms.carry.write" },
    );
  }

  /**
   * Reads a file in as drafts. `sha256` is the hash that was approved, given by another way than the
   * file. It can be read in again: what is the same stays, and what somebody works on is left alone.
   * One entry that is refused does not hold up the others. Items need an editor, policies the maker
   * of policies (`PLT_LEGAL_REVIEWER`); with `parts` each of them takes a part.
   */
  async read(
    ctx: KernelContext,
    bytes: string | Uint8Array,
    q: {
      sha256: string;
      packId: string;
      parts?: readonly ("items" | "policies")[];
      /** When the policies of the file are to take effect; needed for policies. */
      policiesEffectiveAt?: Date;
      /** For a policy that is there already. A MAJOR change asks for notice, and may ask for consent. */
      policyChange?: Readonly<Record<string, "MAJOR" | "MINOR">>;
    },
  ): Promise<CarryReport> {
    this.platform(ctx);
    const file = openCarryFile(bytes);
    if (file.sha256 !== q.sha256)
      throw refuse("this is not the file whose hash was approved", "carry_not_approved");
    if (file.product !== this.o.product)
      throw refuse(`the file is of ${file.product}`, "carry_product");
    const parts = q.parts ?? ["items", ...(file.policies.length ? (["policies"] as const) : [])];
    const report: CarryReport = {
      sha256: file.sha256,
      items: [],
      policies: [],
      claimsProposed: 0,
      missingPictures: [],
      openLinks: [],
      paramsProposed: false,
    };
    if (parts.includes("policies")) {
      if (!this.o.policies) throw refuse("policies are not set up here", "carry_policies");
      if (!q.policiesEffectiveAt)
        throw new RangeError("say when the policies are to take effect (policiesEffectiveAt)");
    }
    if (parts.includes("items")) await this.items(ctx, file, q.packId, report);
    if (parts.includes("policies"))
      await this.policies(ctx, file, q as typeof q & { policiesEffectiveAt: Date }, report);
    await this.o.kernel.mutate(
      ctx,
      async (tx) => {
        const n = (l: CarryOutcome[]) =>
          l.reduce<Record<string, number>>(
            (s, x) => ({ ...s, [x.result]: (s[x.result] ?? 0) + 1 }),
            {},
          );
        await this.o.audit.record(tx, {
          action: "cms.carry.read",
          resourceType: "cms_carry",
          resourceId: file.sha256,
          after: {
            pack: q.packId,
            from: file.from,
            items: n(report.items),
            policies: n(report.policies),
            claims_proposed: report.claimsProposed,
          },
        });
      },
      { action: "cms.carry.read" },
    );
    return report;
  }

  private async items(
    ctx: KernelContext,
    file: CarryFile,
    packId: string,
    report: CarryReport,
  ): Promise<void> {
    const ids = new Map<string, string>();
    const look = <T>(fn: (tx: Tx) => Promise<T>) => this.o.kernel.read(ctx, fn);
    // Pictures by their hash: the same bytes are the same picture.
    const media = await look(
      async (tx) =>
        (
          await tx.query<{ id: string; sha256: string }>(
            "select distinct on (sha256) id, sha256 from cms.media where sha256 = any($1::text[]) and deleted_at is null order by sha256, created_at",
            [file.pictures.map((p) => p.sha256)],
          )
        ).rows,
    );
    for (const p of file.pictures) {
      const m = media.find((x) => x.sha256 === p.sha256);
      if (m) ids.set(p.ref, m.id);
      else report.missingPictures.push({ ref: p.ref, sha256: p.sha256, mime: p.mime });
    }
    for (const c of file.claims) {
      const there = await look(
        async (tx) =>
          (
            await tx.query<{ id: string }>(
              `select id from cms.claim where text = $1 and value is not distinct from $2 and as_of = $3
                  and kind = $4 and source_url is not distinct from $5 and status in ('proposed', 'active')
                order by (status = 'active') desc, created_at limit 1`,
              [c.text, c.value, c.as_of, c.kind, c.source_url],
            )
          ).rows[0]?.id,
      );
      if (there) ids.set(c.ref, there);
      else {
        const made = await this.o.studio.proposeClaim(ctx, {
          text: c.text,
          ...(c.value !== null ? { value: c.value } : {}),
          ...(c.unit !== null ? { unit: c.unit } : {}),
          asOf: c.as_of,
          kind: c.kind,
          ...(c.source_url !== null ? { sourceUrl: c.source_url } : {}),
          reviewDue: c.review_due,
        });
        ids.set(c.ref, made.id);
        report.claimsProposed++;
      }
    }
    const waiting = [...file.items].sort((a, b) => rank(a.type) - rank(b.type));
    const inFile = new Set(waiting.map((i) => i.ref));
    while (waiting.length) {
      // A page under another one comes after it. A ring of parents ends with the first that is left.
      const at = Math.max(
        0,
        waiting.findIndex(
          (i) => !i.parent || !inFile.has(i.parent) || !waiting.some((w) => w.ref === i.parent),
        ),
      );
      const i = waiting.splice(at, 1)[0]!;
      const out = await this.item(ctx, file, i, packId, ids, report).catch((e: unknown) => {
        if (!known(e)) throw e;
        return { ref: i.ref, title: i.title, result: "refused", id: null, why: why(e) } as const;
      });
      if (out.id) ids.set(i.ref, out.id);
      report.items.push(out);
    }
  }

  private async item(
    ctx: KernelContext,
    file: CarryFile,
    i: CarryFile["items"][number],
    packId: string,
    ids: ReadonlyMap<string, string>,
    report: CarryReport,
  ): Promise<CarryOutcome> {
    if (PUBLISH_DEFERRED.has(i.type))
      throw refuse(`${i.type} cannot be published yet`, "deferred_type");
    const names = new Set<string>();
    const here = <T>(v: T): T =>
      JSON.parse(
        JSON.stringify(v).replace(ID, (id) => {
          const to = ids.get(id);
          if (!to) names.add(id);
          return to ?? id;
        }),
      ) as T;
    const body = here(i.body);
    const claims = here(i.claims);
    const parent = i.parent ? (ids.get(i.parent) ?? null) : null;
    if (i.parent && !parent) throw refuse("the page above it is not here", "carry_parent");
    if (names.size) report.openLinks.push({ ref: i.ref, names: [...names] });
    const found = await this.o.kernel.read(ctx, async (tx) => {
      const r = await tx.query<ItemRow>(
        `select i.* from cms.content_item i
          where i.brand_pack_id = $1 and i.content_type = $2 and i.locale = $3 and i.deleted_at is null
            and case when $4::text is not null then i.slug = $4 and i.parent_id is not distinct from $5
                     else exists (select 1 from cms.revision r where r.content_item_id = i.id
                                     and r.source = 'import' and strpos(r.summary_of_changes, $6) > 0) end
          order by i.created_at limit 1`,
        [packId, i.type, i.locale, i.slug, parent, `(${i.ref}, `],
      );
      const item = r.rows[0];
      if (!item) return null;
      const rev = await tx.query<RevisionRow>("select * from cms.revision where id = $1", [
        item.current_revision_id,
      ]);
      return { item, rev: rev.rows[0]! };
    });
    const draft = {
      title: i.title,
      slug: i.slug,
      body,
      seo: i.seo,
      claimsRefs: claims,
      tags: i.tags,
      machineTranslated: i.machine_translated,
      summary: `Carried from ${file.from} ${mark(i.ref, i.sha256)}`,
      source: "import" as const,
    };
    if (!found) {
      const r = await this.o.studio.createItem(ctx, {
        ...draft,
        type: i.type,
        packId,
        locale: i.locale,
        ...(i.translation_group !== i.ref && ids.has(i.translation_group)
          ? { translationGroupId: ids.get(i.translation_group)! }
          : {}),
        parentId: parent,
      });
      return { ref: i.ref, title: i.title, result: "drafted", id: r.item.id };
    }
    const { item, rev } = found;
    if (same(contentOf(rev), contentOf({ ...i, body })))
      return { ref: i.ref, title: i.title, result: "unchanged", id: item.id };
    // Work of a person here is never overwritten; an earlier draft of this same way is.
    const open = item.current_revision_id !== item.published_revision_id;
    if (open && !(item.status === "draft" && rev.source === "import"))
      return { ref: i.ref, title: i.title, result: "busy", id: item.id };
    await this.o.studio.saveDraft(ctx, item.id, draft);
    return { ref: i.ref, title: i.title, result: "changed", id: item.id };
  }

  private async policies(
    ctx: KernelContext,
    file: CarryFile,
    q: {
      packId: string;
      policiesEffectiveAt: Date;
      policyChange?: Readonly<Record<string, "MAJOR" | "MINOR">>;
    },
    report: CarryReport,
  ): Promise<void> {
    const studio = this.o.policies!;
    const set = await studio.setFor(ctx, q.packId);
    const setId = set?.id ?? (await studio.createSet(ctx, q.packId)).id;
    const there = await studio.instances(ctx, setId);
    for (const p of file.policies) {
      const out = (result: CarryOutcome["result"], id: string | null, reason?: string) =>
        report.policies.push({
          ref: p.key,
          title: p.title,
          result,
          id,
          ...(reason ? { why: reason } : {}),
        });
      const mine = there.filter((x) => x.key === p.key);
      const open = mine.find((x) => !["effective", "superseded"].includes(x.state));
      const now = mine.find((x) => x.state === "effective");
      const last = open ?? now;
      if (last && last.body === p.body && last.hiSummary === p.hi_summary) {
        out("unchanged", last.id);
        continue;
      }
      if (open) {
        out("busy", open.id);
        continue;
      }
      if (!policyTemplates().has(p.key)) {
        out("refused", null, "this version of the package does not know the policy");
        continue;
      }
      const change = q.policyChange?.[p.key];
      if (now && !change) {
        out("needs_change_class", now.id);
        continue;
      }
      try {
        const d = await studio.draft(ctx, {
          setId,
          key: p.key,
          ...(change ? { changeClass: change } : {}),
          body: p.body,
          summaryOfChanges: p.summary_of_changes,
          effectiveAt: q.policiesEffectiveAt,
          ...(p.hi_summary !== null ? { hiSummary: p.hi_summary } : {}),
          hiMachineTranslated: p.hi_machine_translated,
        });
        out(now ? "changed" : "drafted", d.id);
      } catch (e) {
        if (!known(e)) throw e;
        out("refused", null, why(e));
      }
    }
    const params = file.policy_params;
    if (params && !set?.pendingParams && !same(params, set?.params ?? {})) {
      await studio.proposeParams(ctx, setId, params);
      report.paramsProposed = true;
    }
  }
}
