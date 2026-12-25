// Image header probe (MEDIA port): format and size from the file header only, so a size limit can be
// enforced before any decoder sees the pixels. PNG, JPEG, GIF, WebP (VP8, VP8L, VP8X), AVIF
// (the `ispe` property) and TIFF (its first page). Anything else, or a header that does not match the declared type, is
// `IPB-SEC-014`.
import { PortError } from "@infrabyx/contracts/errors";
import type { MediaProbe } from "@infrabyx/contracts/ports";

const MIME_FORMAT: Record<string, MediaProbe["format"]> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/avif": "avif",
  "image/tiff": "tiff",
};

const ascii = (b: Uint8Array, from: number, to: number) =>
  String.fromCharCode(...b.subarray(from, to));
const u16be = (b: Uint8Array, i: number) => (b[i]! << 8) | b[i + 1]!;
const u16le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const u24le = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16);
const u32be = (b: Uint8Array, i: number) =>
  ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;

/** The size of a TIFF's first page, and how many pages it has (BigTIFF is not read). */
function tiff(b: Uint8Array): { size: [number, number]; pages: number } | null {
  if (b.length < 8 || !/^(II\*\0|MM\0\*)$/.test(ascii(b, 0, 4))) return null;
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const le = b[0] === 0x49;
  const seen = new Set<number>();
  let size: [number, number] | undefined;
  for (let p = v.getUint32(4, le); p !== 0;) {
    // A page list that runs in a circle or out of the file is damaged.
    if (seen.has(p) || seen.size >= 10_000 || p + 2 > b.length) return null;
    seen.add(p);
    const n = v.getUint16(p, le);
    if (p + 6 + n * 12 > b.length) return null;
    if (!size) {
      const field = (tag: number) => {
        for (let k = 0; k < n; k++) {
          const e = p + 2 + k * 12;
          if (v.getUint16(e, le) === tag)
            return v.getUint16(e + 2, le) === 3 ? v.getUint16(e + 8, le) : v.getUint32(e + 8, le);
        }
        return 0;
      };
      size = [field(256), field(257)];
    }
    p = v.getUint32(p + 2 + n * 12, le);
  }
  return size ? { size, pages: seen.size } : null;
}

function size(b: Uint8Array, format: MediaProbe["format"]): [number, number] | null {
  switch (format) {
    case "png":
      return b.length >= 24 && ascii(b, 1, 4) === "PNG" && ascii(b, 12, 16) === "IHDR"
        ? [u32be(b, 16), u32be(b, 20)]
        : null;
    case "gif":
      return b.length >= 10 && ascii(b, 0, 3) === "GIF" ? [u16le(b, 6), u16le(b, 8)] : null;
    case "jpeg": {
      if (b[0] !== 0xff || b[1] !== 0xd8) return null;
      let i = 2;
      while (i + 9 < b.length) {
        if (b[i] !== 0xff) return null;
        const m = b[i + 1]!;
        // SOF0…SOF15 except DHT (C4), JPG (C8) and DAC (CC) carry the frame size.
        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc)
          return [u16be(b, i + 7), u16be(b, i + 5)];
        i += 2 + u16be(b, i + 2);
      }
      return null;
    }
    case "webp": {
      if (b.length < 30 || ascii(b, 0, 4) !== "RIFF" || ascii(b, 8, 12) !== "WEBP") return null;
      const kind = ascii(b, 12, 16);
      if (kind === "VP8X") return [u24le(b, 24) + 1, u24le(b, 27) + 1];
      if (kind === "VP8L") {
        const v = b[21]! | (b[22]! << 8) | (b[23]! << 16) | (b[24]! << 24);
        return [(v & 0x3fff) + 1, ((v >>> 14) & 0x3fff) + 1];
      }
      if (kind === "VP8 ") return [u16le(b, 26) & 0x3fff, u16le(b, 28) & 0x3fff];
      return null;
    }
    case "tiff":
      return tiff(b)?.size ?? null;
    case "avif": {
      if (b.length < 16 || ascii(b, 4, 8) !== "ftyp" || !/avi[fs]/.test(ascii(b, 8, 32)))
        return null;
      // The first image spatial extents property (ispe: version/flags, width, height).
      const limit = Math.min(b.length - 20, 64 * 1024);
      for (let i = 0; i < limit; i++)
        if (b[i] === 0x69 && ascii(b, i, i + 4) === "ispe")
          return [u32be(b, i + 8), u32be(b, i + 12)];
      return null;
    }
  }
}

/** Format and size from the header; refuses a mismatch with the declared type. */
export function probeHeader(bytes: Uint8Array, mime: string, adapter: string): MediaProbe {
  const format = MIME_FORMAT[mime];
  const dims = format ? size(bytes, format) : null;
  if (!format || !dims || !dims[0] || !dims[1])
    throw new PortError("IPB-SEC-014", "MEDIA", {
      adapter,
      detail: `not a decodable ${mime} image`,
    });
  const pages = format === "tiff" ? { pages: tiff(bytes)!.pages } : {};
  return { format, width: dims[0], height: dims[1], ...pages };
}
