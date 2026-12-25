// ISO base media boxes (HEIC, MP4, M4A): the walk that the upload checks share (PR-EQ-055, R1-D-638).

export interface Box {
  type: string;
  /** The box, header included. */
  start: number;
  /** Its content. */
  from: number;
  end: number;
}

export const fourCc = (b: Uint8Array, i: number) =>
  String.fromCharCode(b[i]!, b[i + 1]!, b[i + 2]!, b[i + 3]!);
export const u32be = (b: Uint8Array, i: number) =>
  ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;

const MAX_BOXES = 100_000;

/** The boxes that fill `from` to `end` exactly, or null where one does not fit. */
export function boxesIn(b: Uint8Array, from: number, end: number): Box[] | null {
  const out: Box[] = [];
  let i = from;
  while (i < end) {
    if (i + 8 > end || out.length >= MAX_BOXES) return null;
    let size = u32be(b, i);
    let head = 8;
    if (size === 1) {
      if (i + 16 > end) return null;
      size = u32be(b, i + 8) * 0x1_0000_0000 + u32be(b, i + 12);
      head = 16;
    } else if (size === 0) size = end - i;
    if (size < head || i + size > end) return null;
    out.push({ type: fourCc(b, i + 4), start: i, from: i + head, end: i + size });
    i += size;
  }
  return out;
}

/** The brands of the `ftyp` box: the main one first, then the compatible ones. */
export function brands(b: Uint8Array): string[] {
  if (b.length < 16 || fourCc(b, 4) !== "ftyp") return [];
  const end = Math.min(u32be(b, 0), b.length, 512);
  const out = [fourCc(b, 8)];
  for (let i = 16; i + 4 <= end; i += 4) out.push(fourCc(b, i));
  return out;
}

export type HeifCheck = { ok: true } | { ok: false };

/** A HEIC picture's boxes fill the file, and it says how large its picture is. */
export function checkHeif(b: Uint8Array): HeifCheck {
  const top = boxesIn(b, 0, b.length);
  if (!top || top[0]?.type !== "ftyp") return { ok: false };
  // `mpvd` and `sefd` hold the short film and the data that some phones add to a photo.
  const known = new Set(
    ["ftyp", "meta", "mdat", "free", "skip", "moov", "uuid", "idat"].concat("mpvd", "sefd"),
  );
  if (top.some((x) => !known.has(x.type))) return { ok: false };
  const meta = top.find((x) => x.type === "meta");
  if (!meta) return { ok: false };
  const inner = boxesIn(b, meta.from + 4, meta.end);
  const iprp = inner?.find((x) => x.type === "iprp");
  const ipco = iprp && boxesIn(b, iprp.from, iprp.end)?.find((x) => x.type === "ipco");
  const props = ipco && boxesIn(b, ipco.from, ipco.end);
  if (!props?.some((x) => x.type === "ispe" && x.end - x.from === 12)) return { ok: false };
  return props.some((x) => x.type === "hvcC") ? { ok: true } : { ok: false };
}
