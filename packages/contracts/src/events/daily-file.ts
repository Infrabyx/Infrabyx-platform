// `daily_reconciliation_v1`, the layout of `DailyReconciliationFile` (Ecosystem Specification v1.8
// §6.4, §3.11; Finbyx PR-FBX-2007; R1-D-820): one file for each pair of sides, lender and business
// date, in each direction, by 06:00 IST. NDJSON, one row on each line, or CSV with the same columns.
//
// The file holds references and hashes only. Its manifest repeats the counts and totals, has the
// SHA-256 of the file's bytes and is signed with a detached JWS over its JCS form (`signDetachedJws`
// of `@infrabyx/crypto`), also when a person hands the file in. Nothing here corrects anything: a
// difference becomes `ReconciliationBreakRaised` (§6.16), and the side that owns the data is right.
import { z } from "zod";
import { ECOSYSTEM_TYPE_REGEX } from "./envelope.js";

export const DAILY_RECONCILIATION_LAYOUT = "daily_reconciliation_v1";

const ref = z.string().regex(/^[A-Za-z0-9_.:-]{3,128}$/, "a reference, never a name");
const eventType = z.string().regex(ECOSYSTEM_TYPE_REGEX, "an Ecosystem type");
const direction = z.enum(["SENT", "RECEIVED"]);
const paise = z.number().int().min(0).max(1e15);
const count = z.number().int().min(0).max(1e9);
const sha256 = z.string().regex(/^[0-9a-f]{64}$/, "a SHA-256 in lower-case hex");
const side = z.string().regex(/^[A-Z]{2,8}$/, "a product code");

/** One row for each message type and direction, also with a count of 0. */
export const DailyFlowRow = z
  .object({
    row: z.literal("FLOW"),
    event_type: eventType,
    direction,
    count,
    /** Where the message has an amount. */
    amount_total_paise: paise.optional(),
  })
  .strict();
export type DailyFlowRow = z.infer<typeof DailyFlowRow>;

/** One message. `data_sha256` is the hash of its data in JCS form. */
export const DailyItemRow = z
  .object({
    row: z.literal("ITEM"),
    event_type: eventType,
    direction,
    event_id: ref,
    idempotency_key: z.string().min(3).max(1024),
    data_sha256: sha256,
    amount_paise: paise.optional(),
    event_time: z.iso.datetime({ offset: true }),
  })
  .strict();
export type DailyItemRow = z.infer<typeof DailyItemRow>;

export const DailyReconciliationRow = z.discriminatedUnion("row", [DailyFlowRow, DailyItemRow]);
export type DailyReconciliationRow = z.infer<typeof DailyReconciliationRow>;

/** The manifest of §3.11 for this layout; sign its JCS form. */
export const DailyReconciliationManifest = z
  .object({
    layout: z.literal(DAILY_RECONCILIATION_LAYOUT),
    producer: side,
    counterpart: side,
    reid: ref,
    business_date: z.iso.date(),
    /** From 1; a file that replaces an earlier one of the same day has the next number. */
    seq: z.number().int().min(1).max(999),
    /** The rows of the file, both kinds. */
    count,
    control_totals: z.array(DailyFlowRow.omit({ row: true })).max(2000),
    /** Of the file's bytes. */
    sha256,
    generated_at: z.iso.datetime({ offset: true }),
  })
  .strict()
  .refine((m) => m.producer !== m.counterpart, "a file between two sides");
export type DailyReconciliationManifest = z.infer<typeof DailyReconciliationManifest>;

/** §3.11: `[producer]_[reid]_[layoutid]_v[major]_[yyyymmdd]_[seq].[ext]`, with the counterpart. */
export function dailyReconciliationFileName(
  m: Pick<
    DailyReconciliationManifest,
    "producer" | "counterpart" | "reid" | "business_date" | "seq"
  >,
  ext: "ndjson" | "csv" = "ndjson",
): string {
  const day = m.business_date.replaceAll("-", "");
  return `${m.producer}_${m.reid}_daily_reconciliation_${m.counterpart}_v1_${day}_${String(m.seq).padStart(3, "0")}.${ext}`;
}

const flowKey = (r: { event_type: string; direction: string }) => `${r.direction} ${r.event_type}`;

/**
 * Whether a file agrees with itself, before anybody compares it: every row counted, every message
 * once, each total the sum of its messages, and the manifest the same. Empty: it does. Check the
 * manifest's signature and its `sha256` against the bytes first; this function does neither.
 */
export function dailyReconciliationProblems(
  manifest: DailyReconciliationManifest,
  rows: readonly DailyReconciliationRow[],
): string[] {
  const out: string[] = [];
  if (manifest.count !== rows.length)
    out.push(`the manifest counts ${manifest.count} rows, the file has ${rows.length}`);
  const flows = new Map<string, DailyFlowRow>();
  const sums = new Map<string, { count: number; amount: number | undefined }>();
  const seen = new Set<string>();
  for (const r of rows) {
    const k = flowKey(r);
    if (r.row === "FLOW") {
      if (flows.has(k)) out.push(`two totals for ${k}`);
      flows.set(k, r);
      continue;
    }
    const id = `${r.direction} ${r.event_id}`;
    if (seen.has(id)) out.push(`message ${id} twice`);
    seen.add(id);
    const s = sums.get(k) ?? { count: 0, amount: undefined };
    s.count++;
    if (r.amount_paise !== undefined) s.amount = (s.amount ?? 0) + r.amount_paise;
    sums.set(k, s);
  }
  for (const [k, s] of sums)
    if (!flows.has(k)) out.push(`${s.count} messages without a total: ${k}`);
  for (const [k, f] of flows) {
    const s = sums.get(k) ?? { count: 0, amount: undefined };
    if (f.count !== s.count) out.push(`${k}: the total counts ${f.count}, the file has ${s.count}`);
    if ((f.amount_total_paise ?? 0) !== (s.amount ?? 0))
      out.push(`${k}: the total amount is not the sum of its messages`);
  }
  const told = new Map(manifest.control_totals.map((t) => [flowKey(t), t]));
  const same = (k: string, f: DailyFlowRow) =>
    told.get(k)?.count === f.count && told.get(k)?.amount_total_paise === f.amount_total_paise;
  if (
    told.size !== manifest.control_totals.length ||
    told.size !== flows.size ||
    [...flows].some(([k, f]) => !same(k, f))
  )
    out.push("the control totals of the manifest are not those of the file");
  return out;
}
