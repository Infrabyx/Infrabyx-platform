// TRANSLATE port (IPB-01 §01.4.4.2; LawDocs PR-LD-09; R1-D-604): a translation with locked terms. Interface,
// fake and contract cases only: every adapter needs a vendor account, which is the owner's decision. Text is
// CONFIDENTIAL by default and stays in India. A translation is a machine's work: `notAuthoritative` is always
// true, and a product shows it beside the text (IPB-01: legal documents are always marked).
import { z } from "zod";
import type { Port, PortCall } from "./common.js";
import { LanguageTag } from "./ocr.js";
import { classed } from "./payload-class.js";

const internal = <T extends z.ZodType>(s: T): T => classed(s, "INTERNAL");
const confidential = <T extends z.ZodType>(s: T): T => classed(s, "CONFIDENTIAL");

/** A term whose translation is fixed; the same word in `to` leaves it as it is (a name, for example). */
export const LockedTerm = z
  .object({
    from: confidential(z.string().trim().min(1).max(200)),
    to: confidential(z.string().trim().min(1).max(200)),
  })
  .strict();
export type LockedTerm = z.infer<typeof LockedTerm>;

export const TranslateRequest = z
  .object({
    /** Paragraphs, translated one by one and answered in the same order. */
    texts: confidential(z.array(z.string().max(20_000)).min(1).max(200)),
    from: internal(LanguageTag),
    to: internal(LanguageTag),
    domain: internal(z.enum(["general", "legal", "finance"])),
    terms: confidential(z.array(LockedTerm).max(500).optional()),
  })
  .strict()
  .refine((r) => r.from !== r.to, { path: ["to"], message: "another language than the text's" });
export type TranslateRequest = z.infer<typeof TranslateRequest>;

export interface Translation {
  texts: string[];
  /**
   * For each text, the locked terms that are in it and whose fixed translation is not in the answer.
   * The adapter fills it with `missingTerms`; a product has a person look at these.
   */
  missing: LockedTerm[][];
  notAuthoritative: true;
  adapter: string;
  vendorRef: string;
}

export interface TranslatePort extends Port {
  translate(req: TranslateRequest, call?: PortCall): Promise<Translation>;
  detect(text: string, call?: PortCall): Promise<{ language: string; confidence: number }>;
}

const fold = (s: string) => s.normalize("NFKC").toLowerCase();
/** `term` in `text` as whole words: "act" is not in "contract". */
const holds = (text: string, term: string): boolean =>
  new RegExp(
    `(?<![\\p{L}\\p{M}\\p{N}])${fold(term).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{M}\\p{N}])`,
    "u",
  ).test(fold(text));

/** The locked terms of `source` whose fixed translation is not in `translated`. */
export function missingTerms(
  source: string,
  translated: string,
  terms: readonly LockedTerm[],
): LockedTerm[] {
  return terms.filter((t) => holds(source, t.from) && !fold(translated).includes(fold(t.to)));
}
