// A JPEG or PNG as a picture inside a PDF (Equator PR-EQ-063; R1-D-663): used by `bundle-core.ts` and
// `mark-core.ts` in the worker of `parse.ts`. Of a JPEG only what draws it is taken: the place where a
// photograph was taken, its author and whatever follows its end are left out, and the way the camera
// was held is taken into account. A PNG gives its dots; its other parts stay behind.
//
// Type imports only: the worker loads this file alone. Erasable TypeScript syntax only.
import type * as Reader from "./parse.js";

export interface PdfPicture {
  /** The entries of the picture's stream, and its bytes. */
  dict: string;
  data: Uint8Array;
  /** Where the picture lets the page show through: a grey picture of the same size, packed. */
  mask?: Uint8Array;
  /** As it is looked at. */
  width: number;
  height: number;
  /** The picture's own unit square to the one it is looked at in. */
  turn: readonly number[];
}

/** A4 at 600 dots an inch; one picture is unpacked at a time. */
const MAX_DOTS = 40_000_000;
const MAX_UNPACKED = 160 * 1024 * 1024;

const refused = (r: typeof Reader, reason: string, detail: string) =>
  new r.PdfRefusal(reason === "limit" ? "IPB-SEC-013" : "IPB-SEC-010", reason, detail);

export const isJpeg = (b: Uint8Array) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
const PNG = [137, 80, 78, 71, 13, 10, 26, 10];
export const isPng = (b: Uint8Array) => PNG.every((x, i) => b[i] === x);

export function readPicture(r: typeof Reader, bytes: Uint8Array): PdfPicture {
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (isJpeg(b)) return jpeg(r, b);
    if (isPng(b)) return png(r, b);
  } catch (e) {
    if (e instanceof r.PdfRefusal) throw e;
    throw refused(r, "malformed", "the picture cannot be read");
  }
  throw refused(r, "malformed", "the file is not a PDF, a JPEG or a PNG");
}

function sized(r: typeof Reader, w: number, h: number): void {
  if (!(w > 0 && h > 0)) throw refused(r, "malformed", "a picture without a size");
  if (w * h > MAX_DOTS) throw refused(r, "limit", `the picture has over ${MAX_DOTS} dots`);
}

/** By the number a camera writes for the way it was held (EXIF, Orientation). */
const TURNS: Readonly<Record<number, readonly number[]>> = {
  2: [-1, 0, 0, 1, 1, 0],
  3: [-1, 0, 0, -1, 1, 1],
  4: [1, 0, 0, -1, 0, 1],
  5: [0, -1, -1, 0, 1, 1],
  6: [0, -1, 1, 0, 0, 1],
  7: [0, 1, 1, 0, 0, 0],
  8: [0, 1, -1, 0, 1, 0],
};
const UPRIGHT = [1, 0, 0, 1, 0, 0];

function jpeg(r: typeof Reader, b: Buffer): PdfPicture {
  const keep: Buffer[] = [Buffer.from([0xff, 0xd8])];
  let frame: { w: number; h: number; parts: number } | undefined;
  let held = 1;
  let adobe = false;
  let scans = 0;
  let i = 2;
  for (;;) {
    while (b[i] === 0xff && b[i + 1] === 0xff) i++;
    if (b[i] !== 0xff || i + 1 >= b.length) throw refused(r, "malformed", "the picture is cut off");
    const kind = b[i + 1]!;
    if (kind === 0xd9) break;
    const size = b.readUInt16BE(i + 2);
    const end = i + 2 + size;
    if (size < 2 || end > b.length) throw refused(r, "malformed", "the picture is cut off");
    const body = b.subarray(i + 4, end);
    // The frame: of every kind but the lossless and arithmetic ones, which a PDF cannot hold.
    if (kind >= 0xc0 && kind <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(kind)) {
      if (kind > 0xc2 || body[0] !== 8 || frame)
        throw refused(r, "unsupported", "a JPEG of a kind that a PDF cannot hold");
      frame = { h: body.readUInt16BE(1), w: body.readUInt16BE(3), parts: body[5]! };
      sized(r, frame.w, frame.h);
    }
    if (kind === 0xe1) held = orientation(body) ?? held;
    if (kind === 0xee && body.toString("latin1", 0, 5) === "Adobe") adobe = true;
    // Of what is said about the picture, only what its colours depend on.
    const about = (kind >= 0xe0 && kind <= 0xef) || kind === 0xfe;
    if (!about || (kind === 0xee && adobe)) keep.push(b.subarray(i, end));
    i = end;
    if (kind !== 0xda) continue;
    if (!frame) throw refused(r, "malformed", "a picture without a size");
    scans++;
    // The dots themselves, up to the next marker that is not part of them.
    const from = i;
    while (i + 1 < b.length) {
      const next = b.indexOf(0xff, i);
      i = next < 0 ? b.length : next;
      const m = b[i + 1];
      if (m !== undefined && m !== 0 && !(m >= 0xd0 && m <= 0xd7) && m !== 0xff) break;
      i += m === 0xff ? 1 : 2;
    }
    keep.push(b.subarray(from, Math.min(i, b.length)));
    // Many cameras and scanners leave out the end mark: what is there is the picture.
    if (i + 1 >= b.length) break;
  }
  if (!frame || !scans) throw refused(r, "malformed", "a picture without its dots");
  keep.push(Buffer.from([0xff, 0xd9]));
  const space = { 1: "/DeviceGray", 3: "/DeviceRGB", 4: "/DeviceCMYK" }[frame.parts];
  if (!space) throw refused(r, "unsupported", "a JPEG of a kind that a PDF cannot hold");
  const aside = held >= 5 && held <= 8;
  return {
    dict:
      `/Type /XObject /Subtype /Image /Width ${frame.w} /Height ${frame.h} /ColorSpace ${space} ` +
      `/BitsPerComponent 8 /Filter /DCTDecode` +
      (frame.parts === 4 && adobe ? " /Decode [1 0 1 0 1 0 1 0]" : ""),
    data: Buffer.concat(keep),
    width: aside ? frame.h : frame.w,
    height: aside ? frame.w : frame.h,
    turn: TURNS[held] ?? UPRIGHT,
  };
}

function orientation(app1: Buffer): number | null {
  if (app1.toString("latin1", 0, 6) !== "Exif\0\0" || app1.length < 14) return null;
  const t = app1.subarray(6);
  const le = t.toString("latin1", 0, 2) === "II";
  const u16 = (at: number) =>
    at + 2 > t.length ? 0 : le ? t.readUInt16LE(at) : t.readUInt16BE(at);
  const u32 = (at: number) =>
    at + 4 > t.length ? 0 : le ? t.readUInt32LE(at) : t.readUInt32BE(at);
  const ifd = u32(4);
  for (let k = 0, n = Math.min(u16(ifd), 200); k < n; k++) {
    const at = ifd + 2 + k * 12;
    if (u16(at) === 0x0112) return u16(at + 8);
  }
  return null;
}

/** The seven passes of an interlaced PNG: first column and row, and the steps between them. */
const PASSES = [
  [0, 0, 8, 8],
  [4, 0, 8, 8],
  [0, 4, 4, 8],
  [2, 0, 4, 4],
  [0, 2, 2, 4],
  [1, 0, 2, 2],
  [0, 1, 1, 2],
] as const;
const SAMPLES: Readonly<Record<number, number>> = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 };

function png(r: typeof Reader, b: Buffer): PdfPicture {
  let head: Buffer | undefined;
  let palette: Buffer | undefined;
  let clear: Buffer | undefined;
  const dots: Buffer[] = [];
  for (let i = 8; i + 12 <= b.length;) {
    const size = b.readUInt32BE(i);
    const kind = b.toString("latin1", i + 4, i + 8);
    const body = b.subarray(i + 8, i + 8 + size);
    if (body.length < size) throw refused(r, "malformed", "the picture is cut off");
    if (kind === "IHDR") head = body;
    else if (kind === "PLTE") palette = body;
    else if (kind === "tRNS") clear = body;
    else if (kind === "IDAT") dots.push(body);
    else if (kind === "IEND") break;
    i += size + 12;
  }
  if (!head || head.length < 13 || !dots.length)
    throw refused(r, "malformed", "a picture without its dots");
  const [w, h] = [head.readUInt32BE(0), head.readUInt32BE(4)];
  const [depth, type, , , woven] = head.subarray(8) as unknown as number[] as [
    number,
    number,
    number,
    number,
    number,
  ];
  sized(r, w, h);
  const samples = SAMPLES[type];
  if (!samples || ![1, 2, 4, 8, 16].includes(depth) || (type === 3 && (!palette || depth > 8)))
    throw refused(r, "malformed", "a PNG of an unknown kind");
  const rowOf = (width: number) => Math.ceil((width * samples * depth) / 8);
  const passes = woven
    ? PASSES.map(([x, y, dx, dy]) => ({
        x,
        y,
        dx,
        dy,
        w: Math.ceil((w - x) / dx),
        h: Math.ceil((h - y) / dy),
      })).filter((p) => p.w > 0 && p.h > 0)
    : [{ x: 0, y: 0, dx: 1, dy: 1, w, h }];
  const total = passes.reduce((s, p) => s + (rowOf(p.w) + 1) * p.h, 0);
  if (total > MAX_UNPACKED) throw refused(r, "limit", "the picture is too large to unpack");
  const { data: raw, used } = r.unpack(Buffer.concat(dots), total);
  if (raw.length < total) throw refused(r, "malformed", "the picture is cut off");

  const space =
    type === 3
      ? `[/Indexed /DeviceRGB ${Math.floor(palette!.length / 3) - 1} <${palette!.toString("hex")}>]`
      : type === 0 || type === 4
        ? "/DeviceGray"
        : "/DeviceRGB";
  const dict = (bits: number, more: string) =>
    `/Type /XObject /Subtype /Image /Width ${w} /Height ${h} /ColorSpace ${space} ` +
    `/BitsPerComponent ${bits} /Filter /FlateDecode${more}`;
  const plain = { width: w, height: h, turn: UPRIGHT };
  /** The one colour of a grey or coloured PNG that is see-through, in samples as they are packed. */
  const gone =
    clear && (type === 0 || type === 2) && clear.length >= samples * 2
      ? Array.from({ length: samples }, (_, k) => clear!.readUInt16BE(k * 2))
      : undefined;
  const seeThrough =
    type === 4 || type === 6 || (type === 3 && clear !== undefined) || (woven && !!gone);
  if (!woven && !seeThrough) {
    // The dots go in as they are packed, without what may follow them.
    const colours = samples;
    const key = gone ? ` /Mask [${gone.flatMap((v) => [v, v]).join(" ")}]` : "";
    return {
      ...plain,
      dict: dict(
        depth,
        ` /DecodeParms << /Predictor 15 /Colors ${colours} /BitsPerComponent ${depth} /Columns ${w} >>${key}`,
      ),
      data: Buffer.concat(dots).subarray(0, used),
    };
  }

  // Taken apart: one byte for each colour of a dot, and one for how much of it is there.
  const colours = type === 6 || type === 2 ? 3 : 1;
  const out = new Uint8Array(w * h * colours);
  const mask = seeThrough ? new Uint8Array(w * h) : undefined;
  const stretch = type === 3 || depth >= 8 ? 1 : 255 / (2 ** depth - 1);
  let from = 0;
  for (const p of passes) {
    const row = rowOf(p.w);
    const part = r.predict(
      raw.subarray(from, from + (row + 1) * p.h),
      new Map<string, Reader.PdfValue>([
        ["Predictor", 15],
        ["Colors", samples],
        ["BitsPerComponent", depth],
        ["Columns", p.w],
      ]),
    );
    if (!part) throw refused(r, "malformed", "the picture cannot be read");
    from += (row + 1) * p.h;
    const sample = (y: number, k: number): number => {
      if (depth === 8) return part[y * row + k]!;
      if (depth === 16) return part[y * row + k * 2]!;
      const at = k * depth;
      return (part[y * row + (at >> 3)]! >> (8 - depth - (at & 7))) & (2 ** depth - 1);
    };
    /** The same with both bytes of 16 bits. */
    const whole = (y: number, k: number): number =>
      depth === 16 ? sample(y, k) * 256 + part[y * row + k * 2 + 1]! : sample(y, k);
    for (let y = 0; y < p.h; y++)
      for (let x = 0; x < p.w; x++) {
        const at = (p.y + y * p.dy) * w + p.x + x * p.dx;
        for (let c = 0; c < colours; c++)
          out[at * colours + c] = sample(y, x * samples + c) * stretch;
        if (mask)
          mask[at] = gone
            ? gone.every((v, c) => v === whole(y, x * samples + c))
              ? 0
              : 255
            : type === 3
              ? (clear![out[at]!] ?? 255)
              : sample(y, x * samples + colours);
      }
  }
  return {
    ...plain,
    dict: dict(8, ""),
    data: r.deflate(out),
    ...(mask ? { mask: r.deflate(mask) } : {}),
  };
}

/** Writes the picture into a file: the object it stands in. */
export function putPicture(
  put: (body: string | Uint8Array) => number,
  streamOf: (dict: string, data: Uint8Array) => Uint8Array,
  p: PdfPicture,
): number {
  const mask = p.mask
    ? put(
        streamOf(
          /(\/Width \d+ \/Height \d+)/.exec(p.dict)![1]! +
            " /Type /XObject /Subtype /Image /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode",
          p.mask,
        ),
      )
    : 0;
  return put(streamOf(p.dict + (mask ? ` /SMask ${mask} 0 R` : ""), p.data));
}
