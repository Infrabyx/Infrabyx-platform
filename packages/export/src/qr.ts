// QR codes (PR-UDF-162): ISO/IEC 18004, model 2, versions 1 to 40, byte mode, error correction level
// M (a code still reads with about 15 % of it damaged). Written here with no dependency, as the rest
// of the package. The same text always gives the same code.
import { OfficeExportError } from "./ooxml.js";

/** The most characters one code holds at level M. */
export const QR_MAX_CHARS = 2331;
/** The empty edge that a reader needs, in modules. */
export const QR_QUIET = 4;

const ECC_PER_BLOCK = [
  10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28,
  28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28,
];
const BLOCKS = [
  1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26,
  28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49,
];

/** The code's modules, row by row, `true` for a dark one, without the empty edge. */
export type QrModules = ReadonlyArray<readonly boolean[]>;

/** How many codewords (data and correction) a version holds. */
function codewords(v: number): number {
  let bits = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const n = Math.floor(v / 7) + 2;
    bits -= (25 * n - 10) * n - 55;
    if (v >= 7) bits -= 36;
  }
  return Math.floor(bits / 8);
}
const dataWords = (v: number) => codewords(v) - ECC_PER_BLOCK[v - 1]! * BLOCKS[v - 1]!;

/** Multiplication in GF(2^8) modulo x^8 + x^4 + x^3 + x^2 + 1. */
function times(x: number, y: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}
function divisor(degree: number): number[] {
  const out: number[] = Array.from({ length: degree }, (_, i) => (i === degree - 1 ? 1 : 0));
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) out[j] = times(out[j]!, root) ^ (out[j + 1] ?? 0);
    root = times(root, 2);
  }
  return out;
}
function remainder(data: readonly number[], by: readonly number[]): number[] {
  const out = by.map(() => 0);
  for (const b of data) {
    const f = b ^ out.shift()!;
    out.push(0);
    by.forEach((c, i) => (out[i]! ^= times(c, f)));
  }
  return out;
}

/** The text's codewords with their correction, in the order in which they are drawn. */
function encode(text: string, v: number): number[] {
  const bits: number[] = [];
  const put = (value: number, n: number) => {
    for (let i = n - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  const room = dataWords(v) * 8;
  put(0b0100, 4);
  put(text.length, v < 10 ? 8 : 16);
  for (let i = 0; i < text.length; i++) put(text.charCodeAt(i), 8);
  put(0, Math.min(4, room - bits.length));
  put(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < room; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data: number[] = [];
  for (let i = 0; i < bits.length; i += 8)
    data.push(bits.slice(i, i + 8).reduce((a, b) => (a << 1) | b, 0));

  const count = BLOCKS[v - 1]!;
  const ecc = ECC_PER_BLOCK[v - 1]!;
  const all = codewords(v);
  const short = count - (all % count);
  const shortData = Math.floor(all / count) - ecc;
  const by = divisor(ecc);
  const blocks: Array<{ data: number[]; ecc: number[] }> = [];
  for (let i = 0, at = 0; i < count; i++) {
    const part = data.slice(at, at + shortData + (i < short ? 0 : 1));
    at += part.length;
    blocks.push({ data: part, ecc: remainder(part, by) });
  }
  const out: number[] = [];
  for (let i = 0; i <= shortData; i++)
    for (const b of blocks) if (i < b.data.length) out.push(b.data[i]!);
  for (let i = 0; i < ecc; i++) for (const b of blocks) out.push(b.ecc[i]!);
  return out;
}

const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** The middles of the alignment patterns. */
function alignment(v: number): number[] {
  if (v === 1) return [];
  const n = Math.floor(v / 7) + 2;
  const step = Math.floor((v * 8 + n * 3 + 5) / (n * 4 - 4)) * 2;
  const out = [6];
  for (let i = n - 2, at = v * 4 + 10; i >= 0; i--, at -= step) out.splice(1, 0, at);
  return out;
}

/** What a mask costs: long runs, squares, shapes like a finder pattern, too much of one colour. */
function penalty(m: readonly boolean[][]): number {
  const size = m.length;
  let cost = 0;
  let dark = 0;
  const lines = [...m, ...m.map((_, x) => m.map((row) => row[x]!))];
  for (const line of lines) {
    for (let i = 0; i < size;) {
      let j = i;
      while (j < size && line[j] === line[i]) j++;
      if (j - i >= 5) cost += j - i - 2;
      i = j;
    }
    const s = `0000${line.map((d) => (d ? "1" : "0")).join("")}0000`;
    for (let i = 0; i + 11 <= s.length; i++) {
      const w = s.slice(i, i + 11);
      if (w === "10111010000" || w === "00001011101") cost += 40;
    }
  }
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      const d = m[y]![x]!;
      if (d) dark++;
      if (y + 1 < size && x + 1 < size)
        if (d === m[y]![x + 1] && d === m[y + 1]![x] && d === m[y + 1]![x + 1]) cost += 3;
    }
  const all = size * size;
  return cost + (Math.ceil(Math.abs(dark * 20 - all * 10) / all) - 1) * 10;
}

/**
 * The QR code of `text`: 1 to 2,331 printable ASCII characters (an address with others is
 * percent-encoded first). Refused with `qr_invalid` otherwise.
 */
export function qrModules(text: string): QrModules {
  if (typeof text !== "string" || !/^[\x20-\x7e]+$/.test(text))
    throw new OfficeExportError("qr_invalid", "a QR code holds printable ASCII characters");
  let v = 1;
  while (v <= 40 && 4 + (v < 10 ? 8 : 16) + text.length * 8 > dataWords(v) * 8) v++;
  if (v > 40)
    throw new OfficeExportError(
      "qr_invalid",
      `a QR code holds at most ${QR_MAX_CHARS} characters, not ${text.length}`,
    );
  const size = v * 4 + 17;
  const m = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  const fixed = Array.from({ length: size }, () => Array.from({ length: size }, () => false));
  const set = (x: number, y: number, dark: boolean) => {
    m[y]![x] = dark;
    fixed[y]![x] = true;
  };
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [
    [3, 3],
    [size - 4, 3],
    [3, size - 4],
  ] as const)
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const far = Math.max(Math.abs(dx), Math.abs(dy));
        const [x, y] = [cx + dx, cy + dy];
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, far !== 2 && far !== 4);
      }
  const at = alignment(v);
  at.forEach((x, i) =>
    at.forEach((y, j) => {
      const last = at.length - 1;
      if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++)
          set(x + dx, y + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  if (v >= 7) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (v << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const [a, b] = [size - 11 + (i % 3), Math.floor(i / 3)];
      set(a, b, ((bits >>> i) & 1) === 1);
      set(b, a, ((bits >>> i) & 1) === 1);
    }
  }
  /** Level M (its two bits are 00) and the mask, with their own correction. */
  const format = (mask: number) => {
    let rem = mask;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((mask << 10) | rem) ^ 0x5412;
    const bit = (i: number) => ((bits >>> i) & 1) === 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, true);
  };
  format(0);

  const words = encode(text, v);
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++)
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? size - 1 - step : step;
        if (fixed[y]![x] || i >= words.length * 8) continue;
        m[y]![x] = ((words[i >>> 3]! >>> (7 - (i & 7))) & 1) === 1;
        i++;
      }
  }

  const flip = (mask: number) => {
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) if (!fixed[y]![x] && MASKS[mask]!(x, y)) m[y]![x] = !m[y]![x];
  };
  let best = 0;
  let least = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    flip(mask);
    format(mask);
    const cost = penalty(m);
    if (cost < least) [best, least] = [mask, cost];
    flip(mask);
  }
  flip(best);
  format(best);
  return m;
}

/** The dark runs of each row: `[x, y, length]`, the empty edge counted in. */
export function qrRuns(m: QrModules): Array<readonly [x: number, y: number, length: number]> {
  const out: Array<readonly [number, number, number]> = [];
  m.forEach((row, y) => {
    for (let x = 0; x < row.length; x++) {
      if (!row[x]) continue;
      const from = x;
      while (row[x + 1]) x++;
      out.push([from + QR_QUIET, y + QR_QUIET, x + 1 - from]);
    }
  });
  return out;
}
