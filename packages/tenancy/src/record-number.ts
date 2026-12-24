// A readable number for a record, such as `LD-DOC-2026-000123` (LawDocs PR-LD-06; R1-D-603): unique in
// the product, never used again, taken in the transaction that creates the record.
//
// Each kind of record has a PostgreSQL sequence in the product's own schema, made by the product's own
// migration. A sequence holds no lock until the commit, so one customer's long transaction never makes
// another customer wait, and it never goes back, so a number given to a transaction that failed is
// skipped and not given again. Gaps are therefore normal: do not use these numbers where the law asks for
// an unbroken series, such as a tax invoice.
import type { Tx } from "@infrabyx/contracts/kernel";

const PRODUCT = /^[A-Z]{2,4}$/;
const KIND = /^[A-Z][A-Z0-9]{1,7}$/;
const SEQUENCE = /^[a-z_][a-z0-9_]{0,62}\.[a-z_][a-z0-9_]{0,62}$/;
const NUMBER = /^([A-Z]{2,4})-([A-Z][A-Z0-9]{1,7})-([0-9]{4})-([0-9]{6,15})$/;

export interface RecordNumberParts {
  product: string;
  kind: string;
  /** The year in India on the day it was given; the count does not start again with it. */
  year: number;
  serial: number;
}

/** `LD-DOC-2026-000123`: at least six digits, more when the count needs them. */
export function formatRecordNumber(p: RecordNumberParts): string {
  const text = `${p.product}-${p.kind}-${String(p.year)}-${String(p.serial).padStart(6, "0")}`;
  if (!NUMBER.test(text) || !Number.isSafeInteger(p.serial) || p.serial < 1)
    throw new RangeError(`not a record number: ${text}`);
  return text;
}

/** Reads a number as a person types it (any case, spaces around or in place of a dash), or null. */
export function parseRecordNumber(value: string): RecordNumberParts | null {
  const m = NUMBER.exec(
    value
      .trim()
      .toUpperCase()
      .replace(/\s*[-\u2010-\u2015]\s*|\s+/g, "-"),
  );
  if (!m) return null;
  const serial = Number(m[4]);
  if (!Number.isSafeInteger(serial) || serial < 1) return null;
  return { product: m[1]!, kind: m[2]!, year: Number(m[3]), serial };
}

export interface RecordNumbersOptions<K extends string> {
  /** The product's code, for example `LD`. */
  product: string;
  /** Each kind of record with its sequence, for example `{ DOC: "core.doc_number" }`. */
  sequences: Readonly<Record<K, string>>;
}

export class RecordNumbers<K extends string> {
  constructor(private readonly o: RecordNumbersOptions<K>) {
    if (!PRODUCT.test(o.product)) throw new RangeError("a product code is 2 to 4 capital letters");
    const all = Object.entries<string>(o.sequences);
    for (const [kind, sequence] of all) {
      if (!KIND.test(kind)) throw new RangeError(`not a kind of record: ${kind}`);
      if (!SEQUENCE.test(sequence)) throw new RangeError(`not a sequence: ${sequence}`);
    }
    if (new Set(all.map(([, s]) => s)).size !== all.length)
      throw new RangeError("each kind of record has a sequence of its own");
  }

  /** The next number of this kind, in the transaction that creates the record. */
  async nextIn(tx: Tx, kind: K): Promise<string> {
    if (!Object.hasOwn(this.o.sequences, kind))
      throw new RangeError(`no sequence for the kind ${kind}`);
    const r = await tx.query<{ serial: string; year: number }>(
      `select nextval($1::regclass)::text as serial,
              extract(year from now() at time zone 'Asia/Kolkata')::int as year`,
      [this.o.sequences[kind]],
    );
    const { serial, year } = r.rows[0]!;
    return formatRecordNumber({ product: this.o.product, kind, year, serial: Number(serial) });
  }
}
