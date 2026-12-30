// Format packs: the schema, the load with its SHA-256 check, and the choice of the pack in force.
// A format version is a pack, never a code branch (ADR-0018; plan §1). The packs ship in
// @infrabyx/returns-packs; a product may also check a pack of its own with `checkFormatPack`.
import { PACK_MANIFEST, shippedFormatPacks } from "@infrabyx/returns-packs";
import { z } from "zod";
import { ReturnsKernelError } from "./errors.js";

/** The four credit information companies a CIC file is made for. */
export const CICS = ["cibil", "crif", "equifax", "experian"] as const;
export type Cic = (typeof CICS)[number];

const sha256 = z.string().regex(/^[0-9a-f]{64}$/);
const isoDate = z.iso.date();
const window = z
  .strictObject({ from: isoDate.nullable(), until: isoDate.nullable() })
  .refine((w) => w.from === null || w.until === null || w.from <= w.until, {
    message: "an effective window ends before it starts",
  });
const citation = z.strictObject({
  guide: z.string().min(1),
  guideFile: z.string().min(1).nullable(),
  guideDate: isoDate.nullable(),
  guideSha256: sha256.nullable(),
  basis: z.string().min(1),
  sources: z.array(z.strictObject({ file: z.string().min(1), sha256 })).min(1),
});
const effective = z.strictObject({
  cics: z.strictObject({ cibil: window, crif: window, equifax: window, experian: window }),
  verify: z.string().min(1).optional(),
});
const common = {
  schema: z.literal("infrabyx.returns-packs.format/1"),
  id: z.string().regex(/^[a-z0-9.-]+$/),
  packVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  formatVersion: z.string().regex(/^\d+\.\d+(\.\d+)?$/),
  title: z.string().min(1),
  citation,
  effective,
  cycles: z.array(z.string().regex(/^[A-Z0-9]{2}$/)).min(1),
};

const commercialField = z.strictObject({
  no: z.number().int().positive(),
  name: z.string().min(1),
  option: z.string().min(1),
  required: z.boolean(),
  type: z.enum(["text", "numeric", "date"]),
  max: z.number().int().positive(),
  workbookLabel: z.string().min(1).optional(),
});
const commercialSegment = z.strictObject({
  fields: z.array(commercialField).min(1),
  flag: z.number().int().min(1).max(7).optional(),
});
const COMMERCIAL_SEGMENTS = ["HD", "BS", "AS", "RS", "CR", "GS", "SS", "CD", "TS"] as const;
export type CommercialSegmentId = (typeof COMMERCIAL_SEGMENTS)[number];

// A commercial code list (PR-FBX-101, R1-D-522): the guide's catalogue (section 8, or a field's own values such as GS
// field 3), the fields that take it as "SEG.no", its values, and the codes accepted besides them (`alsoAccepted`) or
// as a range of codes (`ranges`, such as asset classification's 1000 to 1999 days past due).
const commercialCode = z.string().regex(/^[0-9A-Z]{1,4}$/);
const commercialCodeList = z.strictObject({
  section: z.string().regex(/^(8\.\d+|[A-Z]{2}\.\d+)$/),
  title: z.string().min(1),
  fields: z.array(z.string().regex(/^(BS|AS|RS|CR|GS|SS|CD)\.\d+$/)).min(1),
  values: z.record(commercialCode, z.string().min(1)),
  alsoAccepted: z.record(commercialCode, z.string().min(1)).optional(),
  ranges: z
    .array(z.strictObject({ from: commercialCode, to: commercialCode, label: z.string().min(1) }))
    .optional(),
  notes: z.array(z.string().min(1)),
});
export type CommercialCodeList = z.infer<typeof commercialCodeList>;

const CommercialPack = z
  .strictObject({
    ...common,
    kind: z.literal("commercial"),
    delimiter: z.literal("|"),
    lineEnd: z.literal("\r\n"),
    segmentOrder: z.tuple(COMMERCIAL_SEGMENTS.map((s) => z.literal(s)) as never),
    segments: z.strictObject(
      Object.fromEntries(COMMERCIAL_SEGMENTS.map((s) => [s, commercialSegment])) as Record<
        CommercialSegmentId,
        typeof commercialSegment
      >,
    ),
    codes: z.record(z.string().regex(/^[a-z_]+$/), commercialCodeList).optional(),
    fileExtensions: z.strictObject({
      cibil: z.enum(["tap", "txt"]),
      crif: z.enum(["tap", "txt"]),
      equifax: z.enum(["tap", "txt"]),
      experian: z.enum(["tap", "txt"]),
    }),
  })
  .superRefine((p, ctx) => {
    for (const [id, seg] of Object.entries(p.segments)) {
      seg.fields.forEach((f, i) => {
        if (f.no !== i + 1)
          ctx.addIssue({ code: "custom", message: `${id} field ${i + 1} is numbered ${f.no}` });
      });
      if (seg.fields[0]?.name.toLowerCase() !== "segment identifier")
        ctx.addIssue({ code: "custom", message: `${id} field 1 is not the segment identifier` });
    }
    for (const [name, list] of Object.entries(p.codes ?? {})) {
      const codes = [...Object.keys(list.values), ...Object.keys(list.alsoAccepted ?? {})];
      const longest = Math.max(...codes.map((c) => c.length));
      if (codes.length === 0)
        ctx.addIssue({ code: "custom", message: `code list ${name} has no values` });
      for (const ref of list.fields) {
        const [seg, no] = ref.split(".") as [CommercialSegmentId, string];
        const f = p.segments[seg]?.fields[Number(no) - 1];
        if (!f || f.max < longest)
          ctx.addIssue({
            code: "custom",
            message: `code list ${name} names ${ref}, which cannot hold it`,
          });
      }
    }
    const flags = { BS: 1, AS: 2, RS: 3, CR: 4, GS: 5, SS: 6, CD: 7 } as const;
    for (const [id, flag] of Object.entries(flags))
      if (p.segments[id as CommercialSegmentId].flag !== flag)
        ctx.addIssue({ code: "custom", message: `${id} must carry flag ${flag}` });
  });

const consumerField = z.strictObject({
  tag: z.string().regex(/^\d{2}$/),
  key: z.string().regex(/^[a-z0-9_]+$/),
  max: z.number().int().positive(),
  fixed: z.boolean(),
});
const codeList = z.record(z.string().regex(/^\d{1,2}$/), z.string().min(1));
const ConsumerPack = z.strictObject({
  ...common,
  kind: z.literal("consumer"),
  headerLength: z.number().int().positive(),
  segmentOrder: z.tuple(
    (["PN", "ID", "PT", "EC", "PA", "TL"] as const).map((s) => z.literal(s)) as never,
  ),
  segments: z.strictObject({
    PN: z.array(consumerField).min(1),
    ID: z.array(consumerField).min(1),
    PT: z.array(consumerField).min(1),
    EC: z.array(consumerField).min(1),
    PA: z.array(consumerField).min(1),
    TL: z.array(consumerField).min(1),
  }),
  codes: z.strictObject({
    account_types: codeList,
    address_category: codeList,
    asset_class: codeList,
    facility_status: codeList,
    id_types: codeList,
    ownership: codeList,
    phone_types: codeList,
    states: codeList,
    suit_filed: codeList,
  }),
  pinPrefix: z.record(
    z.string().regex(/^\d{2}$/),
    z.tuple([z.number().int().min(10).max(99), z.number().int().min(10).max(99)]),
  ),
});

// The WD/LD monthly files of RBI's direction RBI/DOR/2025-26/358 (Annex I large defaulters, Annex II
// wilful defaulters): fields as the annexes print them, and the platform's reading of a file layout
// RBI does not give (R1-D-469; `unproven` until a CIC accepts a test file).
export const WDLD_ANNEXES = ["I", "II"] as const;
export type WdldAnnex = (typeof WDLD_ANNEXES)[number];
export const WDLD_RULES = [
  "mmmyy",
  "member_id",
  "borrower_name",
  "pan",
  "lakh",
  "suit_status",
  "asset_class",
  "person_name",
  "din",
  "cin",
] as const;
export type WdldRule = (typeof WDLD_RULES)[number];
const wdldField = z.strictObject({
  no: z.number().int().positive(),
  name: z.string().min(1),
  key: z.string().regex(/^[a-z0-9_]+$/),
  type: z.enum(["alphanumeric", "character", "numeric"]),
  max: z.number().int().positive(),
  required: z.boolean(),
  rule: z.enum(WDLD_RULES).optional(),
});
const wdldAnnex = z
  .strictObject({
    title: z.string().min(1),
    list: z.enum(["large_defaulters", "wilful_defaulters"]),
    paragraph: z.string().min(1),
    thresholdPaise: z
      .string()
      .regex(/^[1-9]\d*$/)
      .optional(),
    wholeTimeDirectorsOnly: z.boolean(),
    governmentUndertakingLegend: z.boolean(),
    fields: z.array(wdldField).min(1),
    notes: z.array(z.string().min(1)),
  })
  .superRefine((a, ctx) => {
    const keys = a.fields.map((f) => f.key);
    if (new Set(keys).size !== keys.length)
      ctx.addIssue({ code: "custom", message: "a field key appears twice" });
    a.fields.forEach((f, i) => {
      if (i > 0 && f.no <= (a.fields[i - 1]?.no ?? 0))
        ctx.addIssue({ code: "custom", message: `field ${f.no} is out of order` });
    });
  });
/** The fields the WD/LD writer fills; a pack without one of them is refused. */
const WDLD_KEYS: Readonly<Record<WdldAnnex, readonly string[]>> = {
  I: [
    "reporting_cycle",
    "member_id",
    "member_name",
    "member_branch",
    "state",
    "borrower_name",
    "borrower_pan",
    "borrower_address",
    "outstanding_lakh",
    "suit_status",
    "asset_class",
    "asset_class_date",
    "other_members",
    "director_name",
    "director_din",
    "director_pan",
    "guarantor_name",
    "guarantor_cin",
    "guarantor_pan",
  ],
  II: [
    "reporting_cycle",
    "member_id",
    "member_name",
    "member_branch",
    "state",
    "borrower_name",
    "borrower_pan",
    "borrower_address",
    "outstanding_lakh",
    "suit_status",
    "other_members",
    "director_name",
    "director_din",
    "director_pan",
    "guarantor_name",
    "guarantor_cin",
    "guarantor_pan",
  ],
};
const WdldPack = z
  .strictObject({
    ...common,
    kind: z.literal("wdld"),
    layout: z.strictObject({
      encoding: z.literal("utf-8"),
      delimiter: z.literal(","),
      quote: z.literal('"'),
      header: z.literal(true),
      lineEnd: z.literal("\r\n"),
      fileExtension: z.literal("csv"),
      verify: z.string().min(1).optional(),
    }),
    codes: z.strictObject({
      suit_status: z.strictObject({ "01": z.string().min(1), "02": z.string().min(1) }),
      asset_class: z.strictObject({
        suit_filed: z.array(z.string().regex(/^[A-Z]{1,5}$/)).min(1),
        non_suit_filed: z.array(z.string().regex(/^[A-Z]{1,5}$/)).min(1),
      }),
      verify: z.string().min(1).optional(),
    }),
    annexes: z.strictObject({ I: wdldAnnex, II: wdldAnnex }),
  })
  .superRefine((p, ctx) => {
    for (const annex of WDLD_ANNEXES) {
      const keys = p.annexes[annex].fields.map((f) => f.key);
      if (keys.join() !== WDLD_KEYS[annex].join())
        ctx.addIssue({
          code: "custom",
          message: `Annex ${annex} must carry the fields ${WDLD_KEYS[annex].join(", ")} in that order`,
          path: ["annexes", annex, "fields"],
        });
    }
    if (p.annexes.I.thresholdPaise === undefined)
      ctx.addIssue({
        code: "custom",
        message: "Annex I needs its threshold",
        path: ["annexes", "I", "thresholdPaise"],
      });
  });

const FormatPackSchema = z.discriminatedUnion("kind", [CommercialPack, ConsumerPack, WdldPack]);

export type CommercialFormatPack = z.infer<typeof CommercialPack> & { readonly sha256: string };
export type ConsumerFormatPack = z.infer<typeof ConsumerPack> & { readonly sha256: string };
export type WdldFormatPack = z.infer<typeof WdldPack> & { readonly sha256: string };
export type FormatPack = CommercialFormatPack | ConsumerFormatPack | WdldFormatPack;

/**
 * The SHA-256 of a value's RFC 8785 canonical JSON, as lowercase hex: pass `canonicalDigest` from
 * `@infrabyx/crypto`, the platform's only hash call-site (IPB-12-05). The kernel holds no
 * cryptography of its own, so the digest is the caller's to give.
 */
export type CanonicalDigest = (value: unknown) => string;

// SHA-256 of "{}", the canonical JSON of the empty object: a self-test of the digest given.
const EMPTY_OBJECT_SHA256 = "44136fa355b3678a1146ad16f7e8649e94fb4fc21fe77e8310c060f61caaff8a";

export function selfTest(digest: CanonicalDigest): void {
  let got: unknown;
  try {
    got = digest({});
  } catch {
    got = undefined;
  }
  if (got !== EMPTY_OBJECT_SHA256)
    throw new ReturnsKernelError(
      "pack_invalid",
      "the digest function is not SHA-256 of RFC 8785 canonical JSON (pass canonicalDigest from @infrabyx/crypto)",
      "digest",
    );
}

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object") {
    for (const v of Object.values(value)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

/**
 * Checks one pack: its schema, then the SHA-256 of its canonical JSON against `sha256` (the manifest's
 * entry, or the hash a tenant pinned). Returns the parsed pack, frozen, with its hash. Refuses
 * `pack_invalid`, naming the first problem.
 */
export function checkFormatPack(
  data: unknown,
  sha256: string,
  digest: CanonicalDigest,
): FormatPack {
  selfTest(digest);
  const parsed = FormatPackSchema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ReturnsKernelError(
      "pack_invalid",
      `the pack does not match the format pack schema: ${issue?.message ?? "invalid"}`,
      issue?.path.join(".") || "pack",
    );
  }
  const got = digest(data);
  if (got !== sha256)
    throw new ReturnsKernelError(
      "pack_invalid",
      `the pack ${parsed.data.id} has SHA-256 ${got}, not ${sha256}`,
      "sha256",
    );
  return deepFreeze({ ...parsed.data, sha256: got }) as FormatPack;
}

/**
 * Every pack shipped in @infrabyx/returns-packs, each checked against its schema and the manifest's
 * SHA-256. A pack missing from the manifest, or a manifest entry without its pack, is refused.
 */
export function loadFormatPacks(digest: CanonicalDigest): FormatPack[] {
  selfTest(digest);
  const shipped = shippedFormatPacks();
  const entries = PACK_MANIFEST.packs;
  if (
    entries.length !== shipped.length ||
    new Set(entries.map((e) => e.file)).size !== entries.length
  )
    throw new ReturnsKernelError(
      "pack_invalid",
      "the manifest does not list each shipped pack once",
      "manifest",
    );
  const ids = new Set<string>();
  return shipped.map((p) => {
    const entry = entries.find((e) => e.file === p.file);
    if (!entry)
      throw new ReturnsKernelError("pack_invalid", `${p.file} is not in the manifest`, "manifest");
    const pack = checkFormatPack(p.data, entry.sha256, digest);
    if (pack.id !== entry.id || pack.packVersion !== entry.packVersion || ids.has(pack.id))
      throw new ReturnsKernelError(
        "pack_invalid",
        `${p.file} does not match its manifest entry`,
        "manifest",
      );
    ids.add(pack.id);
    return pack;
  });
}

const DATE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** A calendar date as YYYY-MM-DD, or a refusal (`input_invalid`). */
export function calendarDate(value: string, field: string): string {
  const m = DATE.exec(value);
  const d = m ? new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]))) : null;
  if (!m || !d || d.toISOString().slice(0, 10) !== value)
    throw new ReturnsKernelError("input_invalid", "must be a calendar date as YYYY-MM-DD", field);
  return value;
}

export function inForce(w: { from: string | null; until: string | null }, date: string): boolean {
  return (w.from === null || w.from <= date) && (w.until === null || date <= w.until);
}

/**
 * The pack in force for a file: its kind, its reference date (YYYY-MM-DD) and the CIC it is made for.
 * Without a CIC, the pack must be in force at all four (a file fanned out to every CIC). Exactly one
 * pack must answer; none, or more than one, is refused (`pack_not_in_force`), never a guess.
 */
export function selectFormatPack<K extends FormatPack["kind"]>(
  packs: readonly FormatPack[],
  kind: K,
  referenceDate: string,
  cic?: Cic,
): Extract<FormatPack, { kind: K }> {
  calendarDate(referenceDate, "referenceDate");
  if (cic !== undefined && !CICS.includes(cic))
    throw new ReturnsKernelError("input_invalid", `unknown CIC ${String(cic)}`, "cic");
  const at = cic === undefined ? CICS : [cic];
  const found = packs.filter(
    (p) => p.kind === kind && at.every((c) => inForce(p.effective.cics[c], referenceDate)),
  );
  if (found.length !== 1)
    throw new ReturnsKernelError(
      "pack_not_in_force",
      found.length === 0
        ? `no ${kind} pack is in force on ${referenceDate}${cic ? ` at ${cic}` : " at every CIC"}`
        : `${found.length} ${kind} packs are in force on ${referenceDate}: ${found.map((p) => p.id).join(", ")}`,
      "referenceDate",
    );
  return found[0] as Extract<FormatPack, { kind: K }>;
}
