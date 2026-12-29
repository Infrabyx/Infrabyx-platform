// What the server and the browser both need of `FieldRows` (PR-FBX-943). Plain functions, so a
// server module can call them (PR-FBX-991).

/** The name of one field of one row: `bands[3].ltv`. */
export const rowFieldName = (name: string, slot: number, field: string): string =>
  `${name}[${slot}].${field}`;

/** The id of one field of one row, for its label and for the server's errors: `bands-3-ltv`. */
export const rowFieldId = (id: string, slot: number, field: string): string =>
  `${id}-${slot}-${field}`;

export interface PostedRow {
  /** The row's number in the posted names and ids. It says nothing about the order. */
  slot: number;
  /** What was posted, by field; the last value where a field was posted more than once. */
  values: Readonly<Record<string, string>>;
}

export interface ReadRowsOptions {
  /** The fields a row may have. Any other name is left out. */
  fields: readonly string[];
  /** The most rows to read; one more is an error of the page or a post made by hand. */
  max: number;
}

/**
 * The rows of a `FieldRows` from a posted form, in the order of the page. Rows in which nothing was
 * entered are left out. `tooMany` is true when there were more than `max`; the rows beyond are not
 * read. It checks no value: that is the product's own schema.
 */
export function readFieldRows(
  posted: Iterable<readonly [string, unknown]>,
  name: string,
  o: ReadRowsOptions,
): { rows: readonly PostedRow[]; tooMany: boolean } {
  const rows = new Map<number, Map<string, string>>();
  const allowed = new Set(o.fields);
  const start = `${name}[`;
  for (const [key, value] of posted) {
    if (typeof value !== "string" || !key.startsWith(start)) continue;
    const m = /^(\d{1,4})\]\.(.+)$/.exec(key.slice(start.length));
    if (!m || !allowed.has(m[2]!)) continue;
    const slot = Number(m[1]);
    const row = rows.get(slot) ?? new Map<string, string>();
    row.set(m[2]!, value);
    rows.set(slot, row);
  }
  const filled = [...rows].filter(([, v]) => [...v.values()].some((x) => x.trim() !== ""));
  return {
    rows: filled.slice(0, o.max).map(([slot, v]) => ({ slot, values: Object.fromEntries(v) })),
    tooMany: filled.length > o.max,
  };
}
