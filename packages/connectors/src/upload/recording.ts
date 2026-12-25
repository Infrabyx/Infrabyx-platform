// The recording check of the upload pipeline (PR-EQ-055, R1-D-638): an MP3 is frames to its end, a WAV
// its chunks, an MP4 or M4A its boxes, so nothing of another kind is appended or put between. Nothing
// is decoded. What a player reads beside the sound and the pictures (`rest`) is scanned for markup.
import { boxesIn, brands, u32be, type Box } from "./boxes.js";

export type RecordingCheck =
  | { ok: true; video: boolean; rest: Uint8Array; findings: string[] }
  | { ok: false; findings: string[] };

const bad = (...findings: string[]): RecordingCheck => ({ ok: false, findings });
/** The most that is kept of a file beside its sound and pictures. */
const MAX_REST = 64 * 1024 * 1024;

function rest(b: Uint8Array, media: Array<[number, number]>): Uint8Array | null {
  const parts: Uint8Array[] = [];
  let i = 0;
  let n = 0;
  for (const [from, end] of [...media, [b.length, b.length] as [number, number]]) {
    if (from > i) {
      parts.push(b.subarray(i, from));
      n += from - i;
    }
    i = Math.max(i, end);
  }
  return n > MAX_REST ? null : new Uint8Array(Buffer.concat(parts));
}

const BITRATES: Record<string, readonly number[]> = {
  "1/1": [0, 32, 64, 96, 128, 160, 192, 224, 256, 288, 320, 352, 384, 416, 448],
  "1/2": [0, 32, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320, 384],
  "1/3": [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320],
  "2/1": [0, 32, 48, 56, 64, 80, 96, 112, 128, 144, 160, 176, 192, 224, 256],
  "2/2": [0, 8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160],
};

/** The length of the MPEG audio frame at `i`; 0 when none begins there. */
export function mpegFrame(b: Uint8Array, i: number): number {
  if (i + 4 > b.length || b[i] !== 0xff || (b[i + 1]! & 0xe0) !== 0xe0) return 0;
  const version = (b[i + 1]! >> 3) & 3; // 0: 2.5, 2: 2, 3: 1
  const layer = 4 - ((b[i + 1]! >> 1) & 3); // 4: reserved
  const rate = (b[i + 2]! >> 2) & 3;
  const bits = b[i + 2]! >> 4;
  if (version === 1 || layer === 4 || rate === 3 || bits === 0 || bits === 15) return 0;
  const table = BITRATES[version === 3 ? `1/${layer}` : layer === 1 ? "2/1" : "2/2"]!;
  const hz = [44100, 48000, 32000][rate]! / (version === 3 ? 1 : version === 2 ? 2 : 4);
  const pad = (b[i + 2]! >> 1) & 1;
  const kbps = table[bits]! * 1000;
  if (layer === 1) return (Math.floor((12 * kbps) / hz) + pad) * 4;
  return Math.floor(((layer === 3 && version !== 3 ? 72 : 144) * kbps) / hz) + pad;
}

/** The end of an ID3v2 tag at the start; 0 when there is none, -1 when it is damaged. */
export function id3End(b: Uint8Array): number {
  if (b.length < 10 || b[0] !== 0x49 || b[1] !== 0x44 || b[2] !== 0x33) return 0;
  if (b[3]! < 2 || b[3]! > 4 || [6, 7, 8, 9].some((k) => b[k]! > 127)) return -1;
  const size = (b[6]! << 21) | (b[7]! << 14) | (b[8]! << 7) | b[9]!;
  const end = 10 + size + (b[5]! & 0x10 ? 10 : 0);
  return end <= b.length ? end : -1;
}

const text = (b: Uint8Array, from: number, end: number) =>
  Buffer.from(b.buffer, b.byteOffset + from, Math.max(0, Math.min(end, b.length) - from)).toString(
    "latin1",
  );

/** Tags after the last frame: ID3v1, Lyrics3, APEv2 and zeros. */
function onlyTags(b: Uint8Array, from: number): boolean {
  let end = b.length;
  if (end - from >= 128 && text(b, end - 128, end - 125) === "TAG") end -= 128;
  if (end - from >= 26 && text(b, end - 9, end) === "LYRICS200") {
    const start = end - 15 - Number(text(b, end - 15, end - 9));
    if (!(start >= from) || text(b, start, start + 11) !== "LYRICSBEGIN") return false;
    end = start;
  }
  if (end - from >= 32 && text(b, end - 32, end - 24) === "APETAGEX") {
    const size = Buffer.from(b.buffer, b.byteOffset + end - 20, 4).readUInt32LE(0);
    const start = end - size - (text(b, end - size - 32, end - size - 24) === "APETAGEX" ? 32 : 0);
    if (size < 32 || start < from) return false;
    end = start;
  }
  for (let i = from; i < end; i++) if (b[i] !== 0) return false;
  return true;
}

function checkMp3(b: Uint8Array): RecordingCheck {
  const sound: Array<[number, number]> = [];
  let i = 0;
  let frames = 0;
  // Recordings joined end to end keep the tags of each.
  for (let parts = 0; ; parts++) {
    const tag = id3End(b.subarray(i));
    if (tag < 0 || parts > 1000) return bad("tag");
    if (parts > 0 && tag === 0) break;
    let first = i + tag;
    // Some writers leave zeros between the tag and the first frame.
    while (first < b.length && b[first] === 0 && first - i - tag < 64 * 1024) first++;
    i = first;
    for (let n = mpegFrame(b, i); n > 0; n = mpegFrame(b, i)) {
      frames++;
      // A recording that was cut off ends within a frame.
      i = Math.min(b.length, i + n);
    }
    if (i === first) return bad("frames");
    sound.push([first, i]);
    if (text(b, i, i + 3) === "TAG" && text(b, i + 128, i + 131) === "ID3") i += 128;
  }
  if (frames < 3) return bad("frames");
  if (!onlyTags(b, i)) return bad("other_data");
  const r = rest(b, sound);
  if (!r) return bad("too_much_beside");
  return {
    ok: true,
    video: false,
    rest: r,
    findings: Buffer.from(r).includes("GEOB") ? ["attached_object"] : [],
  };
}

const WAV_FORMATS = new Set([1, 2, 3, 6, 7, 0x11, 0x31, 0x40, 0x45, 0x55, 0x64, 0xfffe]);
/** What a recorder writes that did not know the length when it began. */
const NO_LENGTH = new Set([0, 0xffffffff]);

function checkWav(b: Uint8Array): RecordingCheck {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const said = v.getUint32(4, true);
  const open = NO_LENGTH.has(said);
  const size = open ? b.length : said + 8;
  if (size !== b.length && size + 1 !== b.length) return bad("length");
  let i = 12;
  let format = false;
  let data: [number, number] | undefined;
  while (i < size) {
    if (i + 8 > size) return bad("chunks");
    const type = text(b, i, i + 4);
    let n = v.getUint32(i + 4, true);
    // Then the sound runs to the end of the file.
    if (type === "data" && open && NO_LENGTH.has(n)) n = size - i - 8;
    if (i + 8 + n > size) return bad("chunks");
    if (type === "fmt ") {
      if (format || n < 16 || !WAV_FORMATS.has(v.getUint16(i + 8, true))) return bad("format");
      format = true;
    }
    if (type === "data") {
      if (data || !format) return bad("chunks");
      data = [i + 8, i + 8 + n];
    }
    i += 8 + n + (n & 1);
  }
  if (!data || data[0] === data[1]) return bad("no_sound");
  const r = rest(b, [data]);
  return r
    ? { ok: true, video: false, rest: r, findings: open ? ["no_length"] : [] }
    : bad("too_much_beside");
}

/** The main brands of MP4 and M4A; QuickTime's own (`qt  `) is another type. */
export const MP4_BRANDS = /^(isom|iso[2-9]|mp4[12]|M4[AVB] |avc1|dash|MSNV|mmp4|3g[p2].)$/;

const TOP = new Set(
  "ftyp moov mdat free skip wide uuid moof mfra sidx styp meta pdin udta emsg prft".split(" "),
);

function checkMp4(b: Uint8Array): RecordingCheck {
  const top = boxesIn(b, 0, b.length);
  if (!top || top[0]?.type !== "ftyp" || !MP4_BRANDS.test(brands(b)[0] ?? "")) return bad("boxes");
  if (top.some((x) => !TOP.has(x.type))) return bad("other_data");
  const moov = top.filter((x) => x.type === "moov");
  const media = top.filter((x) => x.type === "mdat");
  if (moov.length !== 1 || !media.length) return bad("boxes");
  const within = (x: Box, skip = 0) => boxesIn(b, x.from + skip, x.end);
  const inMoov = within(moov[0]!);
  if (!inMoov || inMoov.some((x) => x.type === "cmov")) return bad("boxes");
  let video = false;
  let sound = false;
  for (const trak of inMoov.filter((x) => x.type === "trak")) {
    const mdia = within(trak)?.find((x) => x.type === "mdia");
    const parts = mdia && within(mdia);
    const hdlr = parts?.find((x) => x.type === "hdlr");
    if (!hdlr || hdlr.end - hdlr.from < 12) return bad("tracks");
    const kind = text(b, hdlr.from + 8, hdlr.from + 12);
    video ||= kind === "vide" || kind === "auxv" || kind === "pict";
    sound ||= kind === "soun";
    // Sound or pictures kept in another file are not in the evidence.
    const minf = parts!.find((x) => x.type === "minf");
    const dinf = minf && within(minf)?.find((x) => x.type === "dinf");
    const dref = dinf && within(dinf)?.find((x) => x.type === "dref");
    const refs = dref && within(dref, 8);
    if (!refs?.length || refs.some((x) => x.end - x.from < 4 || !(u32be(b, x.from) & 1)))
      return bad("outside_reference");
  }
  if (!video && !sound) return bad("tracks");
  const r = rest(
    b,
    media.map((x) => [x.from, x.end]),
  );
  return r ? { ok: true, video, rest: r, findings: [] } : bad("too_much_beside");
}

/** One recording, by the type its bytes are. */
export function checkRecording(b: Uint8Array, sniffed: "mp3" | "wav" | "mp4"): RecordingCheck {
  return sniffed === "mp3" ? checkMp3(b) : sniffed === "wav" ? checkWav(b) : checkMp4(b);
}
