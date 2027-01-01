// The catalogue of fees that the Operations Hub signs and a product reads (Ecosystem Specification
// §6.27, `GET /v1/catalogue/versions/{v}`; Udofin PR-UDF-1010; R1-D-837). The form is the one that
// the Hub signs already; §6.27 names no field of it, so the names are proposed (PR-135, #434).
//
// The signature comes first: check the detached JWS over the canonical form of the document with the
// Hub's pinned key (`verifyDetachedJws` of `@infrabyx/crypto`), then ask `feeCatalogueRefusal`. A
// price here is what the list says. What a client pays is in its own signed agreement.
import { z } from "zod";

/** `GET`, product to Hub, scope `billing.catalogue:read`. `{v}` is a number, or `current`. */
export const FEE_CATALOGUE_PATH = "/v1/catalogue/versions/{v}";
/** The `typ` in the header of the detached JWS. */
export const FEE_CATALOGUE_JWS_TYP = "oh-catalogue+jws";
/** What every plan has, whatever it costs. */
export const FEE_PLAN_ALWAYS = ["EXPORT", "EXIT_EXPORT"] as const;
/** Spellings for `model`, which is open: a product shows no price of a model that it does not know. */
export const FEE_PRICE_MODELS = ["FLAT", "PER_UNIT", "BANDS"] as const;

const word = z.string().regex(/^[A-Za-z][A-Za-z0-9_.-]{0,63}$/, "a code");
const label = z.string().min(1).max(200);
const date = z.iso.date();
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");
const paise = z.number().int().min(0).max(1e15);
const unique = (xs: readonly string[]) => new Set(xs).size === xs.length;

const Price = z
  .object({
    item: word,
    market: word,
    channel: word,
    valid_from: date,
    valid_to: date.nullable(),
    model: word,
    period: word,
    unit_paise: paise.nullable(),
    bands: z
      .array(z.object({ up_to: z.number().int().min(1).nullable(), unit_paise: paise }).loose())
      .min(1)
      .max(50)
      .nullable(),
    minimum_paise: paise,
  })
  .loose()
  .refine((p) => p.valid_to === null || p.valid_to >= p.valid_from, {
    message: "before valid_from",
    path: ["valid_to"],
  })
  .refine((p) => (p.unit_paise === null) !== (p.bands === null), "one price, or bands")
  .refine(
    (p) =>
      (p.bands ?? []).every((b, i, all) =>
        i === all.length - 1
          ? b.up_to === null
          : b.up_to !== null && b.up_to > (all[i - 1]?.up_to ?? 0),
      ),
    { message: "bands that rise, and the last one open", path: ["bands"] },
  );

/** One version of the catalogue of one product. A version never changes; a higher `number` replaces it. */
export const FeeCatalogueDocument = z
  .object({
    format: z.literal(1),
    issuer: z.string().min(1).max(200),
    product: word,
    code: word,
    number: z.number().int().min(1).max(1e9),
    /** The list of modules that the Hub used. */
    modules_sha256: sha256,
    /** The kinds of fee that are on sale. What is not here has no price. */
    streams: z
      .array(
        z
          .object({
            kind: word,
            market: word,
            tenant_class: word,
            channel: word,
            active_from: date,
          })
          .loose(),
      )
      .max(200),
    items: z
      .array(
        z
          .object({
            code: word,
            name: label,
            kind: word,
            modules: z.array(word).max(200),
            /** A code of `METERS`, for what is paid by use. */
            meter: word.nullable(),
            tax: z
              .object({
                code: word,
                sac: z.string().regex(/^[0-9]{4,8}$/, "a service code"),
                rate_bp: z.number().int().min(0).max(10_000),
                place_rule: word,
              })
              .loose(),
          })
          .loose(),
      )
      .max(500)
      .refine((xs) => unique(xs.map((x) => x.code)), "an item twice"),
    plans: z
      .array(
        z
          .object({
            code: word,
            name: label,
            /** The Hub's words for the page. */
            explainer: z.string().max(4000),
            limits: z.record(word, z.union([z.number(), z.string().max(200), z.null()])),
            items: z
              .array(z.object({ code: word, quantity: z.number().int().min(1).max(1e9) }).loose())
              .max(200),
            always: z.array(word).max(50),
          })
          .loose(),
      )
      .max(200)
      .refine((xs) => unique(xs.map((x) => x.code)), "a plan twice"),
    prices: z.array(Price).max(5000),
  })
  .loose();
export type FeeCatalogueDocument = z.infer<typeof FeeCatalogueDocument>;

export type FeeCatalogueRefusal = "product" | "older" | "stream" | "module" | "item" | "export";

/**
 * Why a product does not take this document, or null. Ask only after the signature is good.
 * `holds` is the number that the product has now; the same number again is no step back.
 */
export function feeCatalogueRefusal(
  doc: FeeCatalogueDocument,
  own: { product: string; modules: readonly string[]; holds?: number },
): FeeCatalogueRefusal | null {
  if (doc.product !== own.product) return "product";
  if (doc.number < (own.holds ?? 0)) return "older";
  const kinds = new Set(doc.streams.map((s) => s.kind));
  const items = new Set(doc.items.map((i) => i.code));
  if (doc.items.some((i) => !kinds.has(i.kind))) return "stream";
  if (doc.items.some((i) => i.modules.some((m) => !own.modules.includes(m)))) return "module";
  if (
    doc.prices.some((p) => !items.has(p.item)) ||
    doc.plans.some((p) => p.items.some((i) => !items.has(i.code)))
  )
    return "item";
  if (doc.plans.some((p) => FEE_PLAN_ALWAYS.some((a) => !p.always.includes(a)))) return "export";
  return null;
}
