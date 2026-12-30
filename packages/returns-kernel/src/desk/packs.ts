// The desk packs: which returns apply and when each is due, and the lines of the DNBS-02 working, as
// versioned data with source and dates (PR-OH-53 (8)). They are read and checked as the format packs are.
import { DESK_PACK_MANIFEST, shippedDeskPacks } from "@infrabyx/returns-packs";
import { z } from "zod";
import { ReturnsKernelError } from "../errors.js";
import { calendarDate, deepFreeze, inForce, selfTest, type CanonicalDigest } from "../packs.js";

const isoDate = z.iso.date();
const words = z.string().min(1);
const flag = z.string().regex(/^[A-Z][A-Z0-9]*$/);
const effective = z
  .strictObject({ from: isoDate.nullable(), until: isoDate.nullable(), verify: words.optional() })
  .refine((w) => w.from === null || w.until === null || w.from <= w.until, {
    message: "an effective window ends before it starts",
  });
const common = {
  schema: z.literal("infrabyx.returns-packs.desk/1"),
  id: z.string().regex(/^[a-z0-9.-]+$/),
  packVersion: z.string().regex(/^\d+\.\d+\.\d+$/),
  title: words,
  /** `unproven` until its results equal those of the tool in use. */
  proof: z.enum(["unproven", "proven"]),
  citation: z.strictObject({
    basis: words,
    takenOn: isoDate,
    sources: z
      .array(
        z.strictObject({
          file: words,
          sha256: z
            .string()
            .regex(/^[0-9a-f]{64}$/)
            .nullable(),
        }),
      )
      .min(1),
  }),
  effective,
};

export const RETURN_KINDS = ["ret", "daksh", "pravaah", "cic"] as const;
/** The register: RBI's supervisory returns, DAKSH, PRAVAAH and intimations, credit information. */
export type ReturnKind = (typeof RETURN_KINDS)[number];

/**
 * How a due date is worked out. Of a period: `days`, `months` and `target` (the desk's own day, never a
 * statutory one) after its end, `week` (a Friday), `audit_report`, `auditor_appointed` and `cycle`. Of an event:
 * `C` calendar days, `W` working days, `M` months and `H` hours after it, `B` days before it, `I` at once, `P` an
 * approval needed by the day planned, `R` the day the regulator gave, `X` before the next credit data is due.
 */
const PERIOD_RULES = [
  "days",
  "months",
  "target",
  "week",
  "audit_report",
  "auditor_appointed",
  "cycle",
] as const;
const EVENT_RULES = ["C", "W", "M", "H", "B", "I", "P", "R", "X"] as const;

const item = z
  .strictObject({
    code: z.string().regex(/^[A-Z][A-Z0-9]*$/),
    name: words,
    type: z.enum(["Periodic", "Event"]),
    periodicity: z.enum(["W", "M", "Q", "H", "Y", "C"]).nullable(),
    rule: z.enum([...PERIOD_RULES, ...EVENT_RULES]),
    days: z.number().int().min(0).max(366),
    timeline: words,
    where: words,
    who: words,
    test: words,
    source: words,
    what: z.string(),
    internalTarget: z.boolean().optional(),
    letter: z.boolean().optional(),
  })
  .refine((i) => (EVENT_RULES as readonly string[]).includes(i.rule) === (i.periodicity === null), {
    message: "an event has an event's rule and no period, and a periodic line the other two",
  });

const book = z.strictObject({
  kind: z.enum(RETURN_KINDS),
  model: words,
  name: words,
  answers: z.record(flag, words),
  required: z.array(flag),
  outside: flag.nullable(),
  items: z.array(item).min(1),
  calendar: z.array(
    z.strictObject({
      row: z.number().int().positive(),
      code: words,
      period: z.number().int().min(1).max(53),
      label: words.nullable(),
    }),
  ),
  submissions: z.array(
    z.strictObject({
      code: words,
      firstRow: z.number().int().positive(),
      lastRow: z.number().int().positive(),
    }),
  ),
  outcomes: z.array(words),
  closed: z.array(words),
  /** The outcomes that approve an act; a rejection closes an application and approves nothing. */
  approved: z.array(words),
});

export const CREDIT_CYCLES = ["W1", "W2", "W3", "ME"] as const;
export type CreditCycle = (typeof CREDIT_CYCLES)[number];
const dayOfMonth = z.number().int().min(1).max(28);
const dueIn = z.number().int().min(1).max(31);
const creditCycles = z.strictObject({
  from: isoDate.nullable(),
  until: isoDate.nullable(),
  referenceDays: z.strictObject({ W1: dayOfMonth, W2: dayOfMonth, W3: dayOfMonth }),
  dueDays: z.strictObject({ W1: dueIn, W2: dueIn, W3: dueIn, ME: dueIn }),
  /** Cycles that did not exist yet in this time. */
  notUsed: z.array(z.enum(CREDIT_CYCLES)),
  source: words,
});

/** The flags the engine works out from the asset sizes and the answers. */
export const COMPUTED_FLAGS = ["A100", "A500", "A5000", "A100G", "NOPF"] as const;

/** The words of a test: "a and not b or c", with "and" before "or"; no brackets. `TRUE` is always. */
export const testTerms = (test: string): string[][] =>
  test === "TRUE" ? [] : test.split(" or ").map((p) => p.split(" and "));
export const flagOf = (term: string): string => term.replace(/^not /, "");

const followsOn = (until: string, from: string): boolean =>
  from.endsWith("-01") && Date.parse(from) - Date.parse(until) === 86_400_000;

const RulesPack = z
  .strictObject({
    ...common,
    kind: z.literal("rules"),
    layers: z.record(flag, words),
    categories: z.record(flag, words),
    creditCycles: z.array(creditCycles).min(1),
    books: z.array(book).min(1),
  })
  .superRefine((p, ctx) => {
    const issue = (message: string) => ctx.addIssue({ code: "custom", message });
    if (new Set(p.books.map((b) => b.kind)).size !== p.books.length) issue("a book appears twice");
    for (const b of p.books) {
      const codes = new Map(b.items.map((i) => [i.code, i]));
      if (codes.size !== b.items.length) issue(`the ${b.kind} book holds a code twice`);
      const flags = new Set<string>([
        ...COMPUTED_FLAGS,
        ...Object.keys(p.layers),
        ...Object.keys(p.categories),
        ...Object.keys(b.answers),
      ]);
      // A word the engine does not know would read as "no" and hide a return.
      for (const i of b.items)
        for (const t of testTerms(i.test).flat())
          if (!flags.has(flagOf(t)))
            issue(`${b.kind} ${i.code} tests the unknown word ${flagOf(t)}`);
      for (const k of b.required) if (!(k in b.answers)) issue(`${b.kind} requires ${k}, unasked`);
      if (b.outside !== null && !(b.outside in p.categories))
        issue(`${b.kind} leaves out the unknown category ${b.outside}`);
      for (const c of b.calendar)
        if ((codes.get(c.code)?.periodicity ?? null) === null)
          issue(`the ${b.kind} calendar names ${c.code}, which has no period`);
      for (const s of b.submissions)
        if (codes.get(s.code)?.rule !== "cycle" || s.lastRow - s.firstRow !== 47)
          issue(`the ${b.kind} submissions of ${s.code} are not twelve months of four cycles`);
    }
    p.creditCycles.forEach((c, i) => {
      const next = p.creditCycles[i + 1];
      if ((c.from === null) !== (i === 0) || (c.until === null) !== (next === undefined))
        issue("the credit cycles leave a time without a rule");
      if (next && (c.until === null || next.from === null || !followsOn(c.until, next.from)))
        issue("the credit cycles do not follow on at the start of a month");
    });
  });

const lineCode = z.string().regex(/^Y\d{3,4}[A-Z]?$/);
const columnCode = z.string().regex(/^X\d{3,4}$/);
const Dnbs02Pack = z
  .strictObject({
    ...common,
    kind: z.literal("dnbs02"),
    /** Where a Direction limits leverage, for the caller to choose from; the working never reads it. */
    leverageLimits: z.array(
      z.strictObject({
        times: z.string().regex(/^\d+(\.\d+)?$/),
        layer: flag,
        categories: z.array(flag).min(1),
        source: words,
        verify: words.optional(),
      }),
    ),
    /** Part, line, its words, column, its words, and C where a credit adds or D where a debit adds. */
    cells: z
      .array(z.tuple([words, lineCode, z.string(), columnCode, z.string(), z.enum(["C", "D"])]))
      .min(1),
    annexes: z.array(z.strictObject({ name: words, title: words, columns: z.array(words).min(1) })),
  })
  .refine((p) => new Set(p.cells.map((c) => `${c[0]}|${c[1]}|${c[3]}`)).size === p.cells.length, {
    message: "a cell appears twice",
  });

const DeskPackSchema = z.discriminatedUnion("kind", [RulesPack, Dnbs02Pack]);
export type ReturnRulesPack = z.infer<typeof RulesPack> & { readonly sha256: string };
export type Dnbs02Pack = z.infer<typeof Dnbs02Pack> & { readonly sha256: string };
export type DeskPack = ReturnRulesPack | Dnbs02Pack;
export type ReturnBook = ReturnRulesPack["books"][number];
export type ReturnRule = ReturnBook["items"][number];

/** Checks one desk pack as `checkFormatPack` checks a format pack: its schema, then its SHA-256. */
export function checkDeskPack(data: unknown, sha256: string, digest: CanonicalDigest): DeskPack {
  selfTest(digest);
  const parsed = DeskPackSchema.safeParse(data);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new ReturnsKernelError(
      "pack_invalid",
      `the pack does not match the desk pack schema: ${issue?.message ?? "invalid"}`,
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
  return deepFreeze({ ...parsed.data, sha256: got }) as DeskPack;
}

/** Every desk pack shipped in @infrabyx/returns-packs, each checked against the desk manifest. */
export function loadDeskPacks(digest: CanonicalDigest): DeskPack[] {
  const shipped = shippedDeskPacks();
  const entries = DESK_PACK_MANIFEST.packs;
  return shipped.map((p) => {
    const entry = entries.find((e) => e.file === p.file);
    if (!entry || entries.length !== shipped.length)
      throw new ReturnsKernelError(
        "pack_invalid",
        "the manifest does not list each shipped pack once",
        "manifest",
      );
    const pack = checkDeskPack(p.data, entry.sha256, digest);
    if (pack.id !== entry.id || pack.packVersion !== entry.packVersion)
      throw new ReturnsKernelError(
        "pack_invalid",
        `${p.file} does not match its manifest entry`,
        "manifest",
      );
    return pack;
  });
}

/** The desk pack of a kind in force on a day: exactly one, or a refusal (`pack_not_in_force`). */
export function selectDeskPack<K extends DeskPack["kind"]>(
  packs: readonly DeskPack[],
  kind: K,
  on: string,
): Extract<DeskPack, { kind: K }> {
  calendarDate(on, "on");
  const found = packs.filter((p) => p.kind === kind && inForce(p.effective, on));
  if (found.length !== 1)
    throw new ReturnsKernelError(
      "pack_not_in_force",
      `${found.length === 0 ? "no" : found.length} ${kind} pack${found.length > 1 ? "s are" : " is"} in force on ${on}`,
      "on",
    );
  return found[0] as Extract<DeskPack, { kind: K }>;
}

/** The book of a kind, or a refusal. */
export function bookOf(pack: ReturnRulesPack, kind: ReturnKind): ReturnBook {
  const b = pack.books.find((x) => x.kind === kind);
  if (!b)
    throw new ReturnsKernelError("input_invalid", `the pack holds no ${String(kind)} book`, "kind");
  return b;
}
