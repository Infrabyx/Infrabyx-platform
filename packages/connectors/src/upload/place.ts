// The place that a picture or a recording names in its own data (PR-EQ-055, R1-D-638; owner, 25 Dec
// 2026: shown to the person before it is kept as evidence, never removed silently). Read from Exif,
// XMP, IPTC and the location atoms of MP4. A maker's own notes and what the picture itself shows are
// not read.
import { inflateSync } from "node:zlib";
import type { UploadPlace } from "@infrabyx/contracts/ports";
import { boxesIn } from "./boxes.js";

type Found = Pick<UploadPlace, "latitude" | "longitude">;

const MAX_PLACES = 20;
/** A place is named, but its numbers could not be read. */
const UNREAD: Found = { latitude: null, longitude: null };

const buf = (b: Uint8Array) => Buffer.from(b.buffer, b.byteOffset, b.byteLength);
const inRange = (lat: number, lon: number) =>
  Number.isFinite(lat) && Number.isFinite(lon) && Math.abs(lat) <= 90 && Math.abs(lon) <= 180;
const round = (n: number) => Math.round(n * 1e6) / 1e6;
const at = (lat: number, lon: number): Found =>
  // Zero and zero is what a camera without a fix writes.
  inRange(lat, lon) && (lat !== 0 || lon !== 0)
    ? { latitude: round(lat), longitude: round(lon) }
    : UNREAD;

function each(b: Buffer, needle: string | Buffer, fn: (i: number) => void, most = 10_000): void {
  let i = b.indexOf(needle, 0, "latin1");
  for (let n = 0; i >= 0 && n < most; n++) {
    fn(i);
    i = b.indexOf(needle, i + 1, "latin1");
  }
}

/** The GPS part of one TIFF structure (what Exif is) that begins at `base`; null when it names no place. */
function tiffPlace(b: Buffer, base: number): Found | null {
  const le = b[base] === 0x49;
  const ok = (i: number, n: number) => i >= base && i + n <= b.length;
  const u16 = (i: number) => (le ? b.readUInt16LE(i) : b.readUInt16BE(i));
  const u32 = (i: number) => (le ? b.readUInt32LE(i) : b.readUInt32BE(i));
  const fields = (rel: number) => {
    const p = base + rel;
    const out = new Map<number, { type: number; count: number; value: number }>();
    if (rel < 8 || !ok(p, 2)) return out;
    const n = u16(p);
    if (n > 1024 || !ok(p + 2, n * 12)) return out;
    for (let k = 0; k < n; k++) {
      const e = p + 2 + k * 12;
      out.set(u16(e), { type: u16(e + 2), count: u32(e + 4), value: e + 8 });
    }
    return out;
  };
  if (!ok(base, 8)) return null;
  const gps = fields(u32(base + 4)).get(0x8825);
  if (!gps) return null;
  const g = fields(u32(gps.value));
  /** Degrees, minutes and seconds; null when unset (0/0, as cameras write without a fix). */
  const degrees = (tag: number, ref: number, minus: string) => {
    const f = g.get(tag);
    if (!f) return undefined;
    const p = base + u32(f.value);
    if (f.type !== 5 || f.count < 1 || f.count > 3 || !ok(p, f.count * 8)) return NaN;
    let v = 0;
    let set = false;
    for (let k = 0; k < f.count; k++) {
      const [a, d] = [u32(p + k * 8), u32(p + k * 8 + 4)];
      if (d === 0) {
        if (a !== 0) return NaN;
        continue;
      }
      set = true;
      v += a / d / 60 ** k;
    }
    if (!set) return undefined;
    const r = g.get(ref);
    return r && String.fromCharCode(b[r.value]!).toUpperCase() === minus ? -v : v;
  };
  const lat = degrees(2, 1, "S");
  const lon = degrees(4, 3, "W");
  if (lat !== undefined && lon !== undefined) return at(lat, lon);
  if (lat !== undefined || lon !== undefined) return UNREAD;
  // The place of the subject, or the name of an area.
  const area = g.get(0x1c);
  const areaText =
    area && area.count > 8 && ok(base + u32(area.value), Math.min(area.count, 256))
      ? b.toString(
          "latin1",
          base + u32(area.value) + 8,
          base + u32(area.value) + Math.min(area.count, 256),
        )
      : "";
  return degrees(0x14, 0x13, "S") !== undefined || /[^\0\s]/.test(areaText) ? UNREAD : null;
}

const xmpNumber = (s: string): number => {
  const m =
    /^\s*(-?\d{1,3})(?:,(\d{1,2}(?:\.\d+)?)(?:,(\d{1,2}(?:\.\d+)?))?|(\.\d+))?\s*([NSEW])?/i.exec(
      s,
    );
  if (!m) return NaN;
  const d = Number(m[1]);
  const v = Math.abs(d) + Number(m[2] ?? 0) / 60 + Number(m[3] ?? 0) / 3600 + Number(m[4] ?? 0);
  return m[1]!.startsWith("-") || /[SW]/i.test(m[5] ?? "") ? -v : v;
};

/** Every value that an attribute or an element of this name has, in the order of the file. */
function xmpValues(b: Buffer, name: string): Array<{ i: number; text: string }> {
  const out: Array<{ i: number; text: string }> = [];
  each(b, name, (i) => {
    const text = b.toString("latin1", i + name.length, i + 128);
    const m = /^\s*(?:=\s*["']|>)([^"'<]{0,40})/.exec(text);
    if (m?.[1]!.trim()) out.push({ i, text: m[1]! });
  });
  return out;
}

/** XMP names it in plain text, as an attribute or an element. */
function xmpPlaces(b: Buffer, add: (f: Found) => void): void {
  /** Some programs write the letter of the hemisphere beside the number instead of behind it. */
  const signed = (name: string) => {
    const refs = xmpValues(b, `${name}Ref`);
    const values = xmpValues(b, name);
    return values.map((v, k) => ({
      ...v,
      text:
        refs.length === values.length && !/[NSEW]\s*$/i.test(v.text)
          ? `${v.text.trim()}${refs[k]!.text.trim().slice(0, 1)}`
          : v.text,
    }));
  };
  const lats = signed("GPSLatitude");
  const lons = signed("GPSLongitude");
  // A picture may name two places (where it was taken, what it shows): the first latitude goes with the
  // first longitude and so on. Where the numbers of them differ, it is not said which go together.
  const paired = lats.length === lons.length;
  for (const [k, lat] of lats.slice(0, MAX_PLACES).entries())
    add(paired ? at(xmpNumber(lat.text), xmpNumber(lons[k]!.text)) : UNREAD);
  // The same in UTF-16, and the names of a place (IPTC's fields in XMP).
  if (b.indexOf(Buffer.from("GPSLatitude", "utf16le")) >= 0) add(UNREAD);
  for (const name of [
    "photoshop:City",
    "Iptc4xmpCore:Location",
    "Iptc4xmpExt:LocationCreated",
    "Iptc4xmpExt:LocationShown",
  ])
    each(
      b,
      name,
      (i) => {
        if (/^[\w:]+\s*(?:=\s*["']\s*[^"'\s]|>\s*[^\s])/.test(b.toString("latin1", i, i + 200)))
          add(UNREAD);
      },
      1,
    );
}

/** IPTC's own record in a JPEG's Photoshop segment: a city, a part of it, a state or a country. */
function iptcPlace(b: Buffer): boolean {
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const m = b[i + 1]!;
    if (m === 0xda || m === 0xd9) return false;
    const len = b.readUInt16BE(i + 2);
    if (m === 0xed) {
      const s = b.subarray(i + 4, i + 2 + len);
      for (const tag of [0x5a, 0x5c, 0x5f, 0x65]) {
        const k = s.indexOf(Buffer.from([0x1c, 0x02, tag]));
        if (k >= 0 && k + 5 < s.length && s.readUInt16BE(k + 3) > 0) return true;
      }
    }
    i += 2 + len;
  }
  return false;
}

/** The text a PNG keeps compressed or as hex, unpacked (at most 1 MiB for each piece). */
function pngTexts(b: Buffer): Buffer[] {
  const out: Buffer[] = [];
  let i = 8;
  while (i + 12 <= b.length && out.length < 64) {
    const len = b.readUInt32BE(i);
    const type = b.toString("latin1", i + 4, i + 8);
    const data = b.subarray(i + 8, i + 8 + len);
    i += 12 + len;
    if (type !== "zTXt" && type !== "iTXt" && type !== "tEXt") continue;
    const key = data.indexOf(0);
    if (key < 0) continue;
    let text: Buffer = data.subarray(key + 1);
    const inflate = (d: Buffer) => {
      try {
        return inflateSync(d, { maxOutputLength: 1024 * 1024 });
      } catch {
        return Buffer.alloc(0);
      }
    };
    if (type === "zTXt") text = inflate(text.subarray(1));
    if (type === "iTXt" && text[0] === 1) {
      const lang = text.indexOf(0, 2);
      const translated = lang < 0 ? -1 : text.indexOf(0, lang + 1);
      text = translated < 0 ? Buffer.alloc(0) : inflate(text.subarray(translated + 1));
    }
    out.push(text);
    if (data.toString("latin1", 0, key).startsWith("Raw profile type"))
      out.push(
        Buffer.from(
          text
            .toString("latin1")
            .replace(/^\s*\w+\s+\d+\s/, "")
            .replace(/\s+/g, ""),
          "hex",
        ),
      );
  }
  return out;
}

function collect(): { add: (f: Found) => void; list: Found[] } {
  const list: Found[] = [];
  return {
    list,
    add(f) {
      if (list.length >= MAX_PLACES) return;
      if (!list.some((x) => x.latitude === f.latitude && x.longitude === f.longitude))
        list.push({ latitude: f.latitude, longitude: f.longitude });
    },
  };
}

const result = (list: Found[]): UploadPlace[] =>
  // One that could not be read says nothing new beside one that could.
  (list.some((f) => f.latitude !== null) ? list.filter((f) => f.latitude !== null) : list).map(
    (f) => ({
      ...f,
      at: [],
    }),
  );

function scanPicture(b: Buffer, add: (f: Found) => void): void {
  for (const magic of [Buffer.from([0x49, 0x49, 0x2a, 0]), Buffer.from([0x4d, 0x4d, 0, 0x2a])])
    each(b, magic, (i) => {
      const f = tiffPlace(b, i);
      if (f) add(f);
    });
  xmpPlaces(b, add);
}

/** The short film that a phone puts behind a photo, without its sound and pictures; null when none. */
function filmBehind(b: Buffer): Buffer | null {
  for (let i = b.indexOf("ftyp", 12, "latin1"); i >= 0; i = b.indexOf("ftyp", i + 4, "latin1")) {
    if (!/^(?:isom|iso\d|mp4\d|qt {2}|avc1|M4V |3gp.)$/.test(b.toString("latin1", i + 4, i + 8)))
      continue;
    const boxes = boxesIn(b, i - 4, b.length);
    const kept = boxes?.filter((x) => x.type !== "mdat").map((x) => b.subarray(x.start, x.end));
    return kept ? Buffer.concat(kept) : b.subarray(i - 4);
  }
  return null;
}

/** The places named in a picture's own data. */
export function picturePlaces(bytes: Uint8Array): UploadPlace[] {
  const b = buf(bytes);
  const { add, list } = collect();
  scanPicture(b, add);
  if (b[0] === 0xff && b[1] === 0xd8 && iptcPlace(b)) add(UNREAD);
  if (b[0] === 0x89) for (const t of pngTexts(b)) scanPicture(t, add);
  const film = filmBehind(b);
  if (film) for (const p of recordingPlaces(film)) add(p);
  return result(list);
}

/** ISO 6709, as phones write it: `+28.6139+077.2090/`, also as degrees with minutes and seconds. */
function iso6709(s: string): Found {
  const m = /([+-])(\d{2,6})(\.\d+)?([+-])(\d{3,7})(\.\d+)?/.exec(s);
  if (!m) return UNREAD;
  const part = (sign: string, whole: string, rest: string | undefined, width: number) => {
    const d = Number(whole.slice(0, width));
    const more = whole.slice(width);
    if (more.length % 2 || more.length > 4) return NaN;
    const pieces = more.match(/../g)?.map(Number) ?? [];
    const all = [d, ...pieces];
    all[all.length - 1]! += Number(rest ?? 0);
    const v = all.reduce((n, x, k) => n + x / 60 ** k, 0);
    return sign === "-" ? -v : v;
  };
  return at(part(m[1]!, m[2]!, m[3], 2), part(m[4]!, m[5]!, m[6], 3));
}

/** The places named in a recording's own data; `rest` is the file without its sound and pictures. */
export function recordingPlaces(rest: Uint8Array): UploadPlace[] {
  const b = buf(rest);
  const { add, list } = collect();
  each(b, "\u00a9xyz", (i) => add(iso6709(b.toString("latin1", i + 4, i + 80))), MAX_PLACES);
  each(
    b,
    "com.apple.quicktime.location",
    () => {
      const values = b
        .toString("latin1")
        .match(/[+-]\d{2,6}(?:\.\d+)?[+-]\d{3,7}(?:\.\d+)?[^\0]{0,20}\//g);
      if (values) for (const v of values.slice(0, MAX_PLACES)) add(iso6709(v));
      else add(UNREAD);
    },
    1,
  );
  each(
    b,
    "loci",
    (i) => {
      const name = b.indexOf(0, i + 10);
      if (name < 0 || name + 10 > b.length) return;
      const fixed = (p: number) => b.readInt32BE(p) / 65536;
      add(at(fixed(name + 6), fixed(name + 2)));
    },
    MAX_PLACES,
  );
  // A track of its own with the positions along the way (action cameras).
  for (const kind of ["gpmd", "camm"]) if (b.indexOf(kind, 0, "latin1") >= 0) add(UNREAD);
  xmpPlaces(b, add);
  return result(list);
}
