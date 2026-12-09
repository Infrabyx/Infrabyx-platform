// Test helper: a CSV as Python's `csv.reader` reads the fixtures (the oracle's `read_table`), for
// the consumer tests and the reference adapter of the contract cases. Not shipped (tsconfig.build).
import { consumerRecordFromRow, type ConsumerRecord } from "../index.js";

/** A CSV as Python's `csv.reader` reads the fixtures (quoted fields, doubled quotes, CRLF). */
export function csv(src: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let f = "";
  let q = false;
  const s = src.replace(/^\uFEFF/, "");
  const end = () => {
    row.push(f);
    f = "";
  };
  for (let i = 0; i < s.length; i++) {
    const c = s[i] as string;
    if (q) {
      if (c === '"' && s[i + 1] === '"') {
        f += '"';
        i++;
      } else if (c === '"') q = false;
      else f += c;
    } else if (c === '"') q = true;
    else if (c === ",") end();
    else if (c === "\r" || c === "\n") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      end();
      rows.push(row);
      row = [];
    } else f += c;
  }
  if (f || row.length) {
    end();
    rows.push(row);
  }
  return rows;
}

/** CSV text as consumer records: the heading row, then each row not wholly blank. */
export function consumerRecordsFromCsv(src: string): ConsumerRecord[] {
  const [head, ...rows] = csv(src).filter((r) => r.some((c) => c !== ""));
  return rows.map((r) =>
    consumerRecordFromRow(
      Object.fromEntries((head as string[]).map((h, i) => [h.trim(), r[i] ?? ""])),
    ),
  );
}
