// Where a ledger begins whose oldest part has ended (PR-UDF-178; audit/0018; R1-D-826): at the signed
// anchor of its last cut. A cut without a good anchor is a broken chain.
import type { Tx } from "@infrabyx/contracts/kernel";
import type { KmsPort } from "@infrabyx/contracts/ports";
import {
  canonicalDigest,
  canonicalize,
  fromBase64Url,
  toBytes,
  type SignatureRecord,
} from "@infrabyx/crypto";
import { lanesRoot, startAtCut, type LaneHead, type LedgerEntry } from "./chain.js";
import type { AnchorFile } from "./service.js";

export const LEDGER_CUT_FORMAT = "infrabyx-ledger-cut/1";

/** A cut that has begun, with what `audit.anchor` holds about its anchor. */
export interface LedgerCutStart {
  id: string;
  tenant_id: string;
  decision: string;
  keep_years: number;
  /** `YYYY-MM-DD`, UTC. */
  through_day: string;
  anchor_id: string;
  anchor_seq: number;
  anchor_hash: string;
  anchor_file: AnchorFile;
  lanes: LaneHead[];
  entries: number;
  /** How many of them went, as PostgreSQL counted. Not signed: `cutCounts` compares it. */
  gone: number;
  /** ISO 8601, UTC: the time of the youngest line that goes. */
  last_at: string;
  requested_by: string;
  requested_at: string;
  approved_by: string;
  approved_at: string;
  signature: SignatureRecord;
  /** The anchor's own row, which nobody can change. */
  anchor: { head_hash: string; signature: string; key_id: string; anchor_date: string };
}

/** The columns of a cut, times as text, for `LedgerCutStart` and the list. */
export const CUT_COLUMNS = `c.id, c.tenant_id, c.decision, c.keep_years, c.through_day::text as through_day,
  c.anchor_id, c.anchor_seq::int8::text as anchor_seq, c.anchor_hash, c.anchor_file, c.lanes,
  c.entries::text as entries, c.gone::text as gone, c.last_at, c.requested_by, c.requested_at, c.approved_by, c.approved_at,
  c.cancelled_by, c.cancelled_at, c.begun_at, c.done_at, c.stopped_by, c.signature`;

const iso = (v: unknown): string | null =>
  v === null || v === undefined ? null : new Date(v as string | Date).toISOString();

/** One row of `CUT_COLUMNS` with numbers and ISO times. */
export function toCut<T extends Record<string, unknown>>(r: T) {
  return {
    ...r,
    anchor_seq: Number(r.anchor_seq),
    entries: Number(r.entries),
    gone: Number(r.gone),
    last_at: iso(r.last_at),
    requested_at: iso(r.requested_at),
    approved_at: iso(r.approved_at),
    cancelled_at: iso(r.cancelled_at),
    begun_at: iso(r.begun_at),
    done_at: iso(r.done_at),
  };
}

/**
 * The last cut that has begun in the context's workspace, or null: its ledger begins at its first line.
 * `tenantId`: for a check of a restored database, past row-level security. `before`: the last one with a
 * lower number of its anchor. Nothing here says that the cut is genuine: `cutHolds` does.
 */
export async function lastCut(
  tx: Pick<Tx, "query">,
  tenantId: string | null = null,
  before: number | null = null,
): Promise<LedgerCutStart | null> {
  const r = await tx.query<Record<string, unknown>>(
    `select ${CUT_COLUMNS}, a.head_hash as a_hash, a.signature as a_signature, a.key_id as a_key, a.anchor_date::text as a_date
       from audit.ledger_cut c join audit.anchor a on a.id = c.anchor_id and a.tenant_id = c.tenant_id
      where c.tenant_id = coalesce($1, current_setting('app.tenant_id', true)) and c.begun_at is not null
        and ($2::int8 is null or c.anchor_seq < $2)
      order by c.anchor_seq desc limit 1`,
    [tenantId, before],
  );
  const row = r.rows[0];
  if (!row) return null;
  const { a_hash, a_signature, a_key, a_date, ...c } = row;
  return {
    ...toCut(c),
    anchor: { head_hash: a_hash, signature: a_signature, key_id: a_key, anchor_date: a_date },
  } as unknown as LedgerCutStart;
}

/** Where the check of the lines begins: at the cut, or at the first line that a hold still keeps. */
export async function chainStart(
  tx: Pick<Tx, "query">,
  cut: LedgerCutStart | null,
  tenantId: string | null = null,
): Promise<{ lanes: LaneHead[]; through: LaneHead[] }> {
  if (!cut) return { lanes: [], through: [] };
  const r = await tx.query<Pick<LedgerEntry, "seq" | "lane" | "lane_seq" | "prev_hash">>(
    `select f.* from jsonb_to_recordset($1::jsonb) as h (lane integer, seq bigint)
      cross join lateral (
        select l.seq, l.lane, l.lane_seq, l.prev_hash from audit.ledger l
         where l.tenant_id = coalesce($2, current_setting('app.tenant_id', true)) and l.seq <= $3
           and coalesce(l.lane, 0) = h.lane and coalesce(l.lane_seq, l.seq) <= h.seq
         order by l.seq limit 1) f`,
    [JSON.stringify(cut.lanes), tenantId, cut.anchor_seq],
  );
  return startAtCut(cut.lanes, r.rows);
}

/** What the ledger says after every batch, and when somebody stops a cut. */
export const cutProgress = (c: { entries: number }, gone: number) => ({
  gone,
  left: c.entries - gone,
});

/**
 * Whether the lines that are here, the row of the cut and the last line of the ledger about it give the same
 * count. So a line that goes missing from the front of a stopped cut shows, and so does a deletion that
 * nobody wrote down.
 */
export async function cutCounts(
  tx: Pick<Tx, "query">,
  c: LedgerCutStart,
  tenantId: string | null = null,
): Promise<boolean> {
  const r = await tx.query<{ here: string; said: string | null }>(
    `select (select count(*) from audit.ledger l
               join jsonb_to_recordset($1::jsonb) as h (lane integer, seq bigint)
                 on h.lane = coalesce(l.lane, 0) and coalesce(l.lane_seq, l.seq) <= h.seq
              where l.tenant_id = w.id and l.seq <= $2)::text as here,
            (select l.after_digest from audit.ledger l
              where l.tenant_id = w.id and l.resource_type = 'ledger_cut' and l.resource_id = $3
                and l.action in ('audit.ledger_cut.batch', 'audit.ledger_cut.stop')
              order by l.seq desc limit 1) as said
       from (select coalesce($4, current_setting('app.tenant_id', true)) as id) w`,
    [JSON.stringify(c.lanes), c.anchor_seq, c.id, tenantId],
  );
  const { here, said } = r.rows[0]!;
  const gone = c.entries - Number(here);
  return (
    gone === c.gone && (said === null ? gone === 0 : said === canonicalDigest(cutProgress(c, gone)))
  );
}

/** Every lane's head that an anchor signed; before the lanes there was one chain, lane 0. */
export function anchorLanes(file: AnchorFile): LaneHead[] {
  if (file.lanes) return file.lanes.map(({ lane, seq, hash }) => ({ lane, seq, hash }));
  return file.seq > 0 ? [{ lane: 0, seq: file.seq, hash: file.head_hash }] : [];
}

/** What the signature of a cut covers. */
export function cutBody(
  c: Omit<LedgerCutStart, "signature" | "anchor" | "gone">,
): Record<string, unknown> {
  return {
    format: LEDGER_CUT_FORMAT,
    id: c.id,
    tenant_id: c.tenant_id,
    decision: c.decision,
    keep_years: c.keep_years,
    through_day: c.through_day,
    anchor_id: c.anchor_id,
    anchor_seq: c.anchor_seq,
    anchor_hash: c.anchor_hash,
    lanes: c.lanes.map(({ lane, seq, hash }) => ({ lane, seq, hash })),
    entries: c.entries,
    last_at: c.last_at,
    requested_by: c.requested_by,
    requested_at: c.requested_at,
    approved_by: c.approved_by,
    approved_at: c.approved_at,
  };
}

const isSignature = (s: unknown): s is SignatureRecord =>
  typeof s === "object" &&
  s !== null &&
  ["alg", "key_id", "value"].every((k) => typeof (s as Record<string, unknown>)[k] === "string");
const isLanes = (l: unknown): boolean =>
  Array.isArray(l) &&
  l.every(
    (h: Partial<LaneHead> | null) =>
      typeof h === "object" &&
      h !== null &&
      Number.isSafeInteger(h.lane) &&
      Number.isSafeInteger(h.seq) &&
      typeof h.hash === "string",
  );

/**
 * Whether the cut, its file and the row of the anchor say the same. Ask it before `cutCounts` and
 * `chainStart`, which read the lanes of the cut in SQL. Without a key it cannot tell whether
 * the signatures are good: `cutHolds` does.
 */
export function cutMatchesAnchor(c: LedgerCutStart): boolean {
  const f = c.anchor_file;
  // The file and the lanes are JSON that somebody can have made up: any other form is no cut.
  if (!isSignature(f?.signature) || !isLanes(f.lanes ?? []) || !isLanes(c.lanes)) return false;
  const lanes = anchorLanes(f);
  const signed = f.lanes ? lanesRoot(lanes) : f.head_hash;
  return (
    f.tenant_id === c.tenant_id &&
    f.anchor_date === c.through_day &&
    f.seq === c.anchor_seq &&
    f.head_hash === c.anchor_hash &&
    signed === c.anchor_hash &&
    canonicalize(lanes) === canonicalize(cutBody(c).lanes) &&
    c.anchor.head_hash === c.anchor_hash &&
    c.anchor.anchor_date === c.through_day &&
    c.anchor.signature === f.signature.value &&
    c.anchor.key_id === f.signature.key_id
  );
}

/** The KMS, and the ids of the keys that sign anchors: the one of today and the retired ones. */
export interface AnchorKeys {
  kms: KmsPort;
  keyIds: readonly string[];
}

/** A good signature of another key of the same KMS is no signature of an anchor. */
export async function signatureHolds(
  { kms, keyIds }: AnchorKeys,
  signature: SignatureRecord,
  body: unknown,
): Promise<boolean> {
  if (signature.alg !== "ecdsa-p256-sha256" || !keyIds.includes(signature.key_id)) return false;
  let said: Uint8Array;
  let value: Uint8Array;
  try {
    said = toBytes(canonicalize(body));
    value = fromBase64Url(signature.value);
  } catch {
    // What cannot even be written down for a signature was never signed.
    return false;
  }
  return kms.verify(signature.key_id, said, value, signature.alg);
}

/** The anchor is good and the cut is signed as it stands. A KMS that does not answer throws. */
export async function cutHolds(keys: AnchorKeys, c: LedgerCutStart): Promise<boolean> {
  // What is not a signature at all is a cut that somebody made up, not an error.
  if (!isSignature(c.signature) || !cutMatchesAnchor(c)) return false;
  const { signature, ...body } = c.anchor_file;
  return (
    (await signatureHolds(keys, signature, body)) &&
    (await signatureHolds(keys, c.signature, cutBody(c)))
  );
}

/**
 * The last cut that is genuine. One that somebody made up is passed over: the anchors go on, so that they
 * can prove what happened, and `verify` reports the break.
 */
export async function lastGoodCut(
  tx: Pick<Tx, "query">,
  keys: AnchorKeys,
): Promise<LedgerCutStart | null> {
  let cut = await lastCut(tx);
  while (cut && !(await cutHolds(keys, cut))) cut = await lastCut(tx, null, cut.anchor_seq);
  return cut;
}
