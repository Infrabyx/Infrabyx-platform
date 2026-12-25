// ZIP reading for the upload pipeline: the Office check's reader (PR-FBX-56, R1-D-292), and the strict
// one of a ZIP kept as evidence (PR-EQ-055, R1-D-638), which refuses whatever two programs could read
// in two ways: files that overlap, data between them, a name or a size that differs between the
// directory and the file, links, and names that leave the folder.
import { crc32, inflateRawSync } from "node:zlib";
import { UPLOAD_MAX_INFLATION_RATIO, type UploadRefusalReason } from "@infrabyx/contracts/ports";

export interface Entry {
  name: string;
  rawName: Uint8Array;
  method: number;
  flags: number;
  compressed: number;
  size: number;
  offset: number;
  crc: number;
  madeBy: number;
  attributes: number;
  extra: Uint8Array;
}

const u16 = (b: Uint8Array, i: number) => b[i]! | (b[i + 1]! << 8);
const u32 = (b: Uint8Array, i: number) =>
  (b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24)) >>> 0;

interface Directory {
  list: Entry[];
  /** Where the central directory begins. */
  start: number;
  comment: number;
}

/** The central directory (no ZIP64, no multi-disk; both refused as unreadable). */
function directory(b: Uint8Array, most = 0xffff): Directory | "too_many" | null {
  let eocd = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--)
    if (u32(b, i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) return null;
  const count = u16(b, eocd + 10);
  const cdSize = u32(b, eocd + 12);
  const cdOffset = u32(b, eocd + 16);
  if (count === 0xffff || cdOffset === 0xffffffff || u16(b, eocd + 4) !== 0) return null;
  // The record must end the file (its comment exactly fills the rest) and the central directory
  // must end where it starts, so a second directory planted in a comment cannot be the one read.
  const comment = u16(b, eocd + 20);
  if (eocd + 22 + comment !== b.length || cdOffset + cdSize !== eocd) return null;
  if (count > most) return "too_many";
  const out: Entry[] = [];
  let p = cdOffset;
  for (let n = 0; n < count; n++) {
    if (p + 46 > b.length || u32(b, p) !== 0x02014b50) return null;
    const nameLen = u16(b, p + 28);
    const extraLen = u16(b, p + 30);
    const commentLen = u16(b, p + 32);
    const rawName = b.subarray(p + 46, p + 46 + nameLen);
    out.push({
      name: new TextDecoder("utf-8").decode(rawName),
      rawName,
      madeBy: b[p + 5]!,
      flags: u16(b, p + 8),
      method: u16(b, p + 10),
      crc: u32(b, p + 16),
      compressed: u32(b, p + 20),
      size: u32(b, p + 24),
      attributes: u32(b, p + 38),
      offset: u32(b, p + 42),
      extra: b.subarray(p + 46 + nameLen, p + 46 + nameLen + extraLen),
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  if (p !== eocd) return null;
  return { list: out, start: cdOffset, comment };
}

/** The entries of an Office file's ZIP. */
export function entries(b: Uint8Array): Entry[] | null {
  const d = directory(b);
  return d && d !== "too_many" ? d.list : null;
}

/** One entry's bytes, inflated within the limits. */
export function read(
  b: Uint8Array,
  e: Entry,
  budget: { left: number },
  strict = false,
): Uint8Array | "unreadable" | "limit" {
  if (e.flags & 0x1) return "unreadable"; // encrypted
  const h = e.offset;
  if (h + 30 > b.length || u32(b, h) !== 0x04034b50) return "unreadable";
  const start = h + 30 + u16(b, h + 26) + u16(b, h + 28);
  const data = b.subarray(start, start + e.compressed);
  if (data.length !== e.compressed) return "unreadable";
  if (e.method === 0) return data;
  if (e.method !== 8) return "unreadable";
  if (
    e.size > budget.left ||
    e.size > Math.max(1024 * 1024, e.compressed * UPLOAD_MAX_INFLATION_RATIO)
  )
    return "limit";
  try {
    const { buffer: out, engine } = inflateRawSync(data, {
      maxOutputLength: Math.max(1, Math.min(budget.left, e.size + 1)),
      info: true,
    }) as unknown as { buffer: Buffer; engine: { bytesWritten: number } };
    if (out.length !== e.size) return "unreadable";
    // Bytes after the end of the compressed data, which no program unpacks.
    if (strict && engine.bytesWritten !== e.compressed) return "unreadable";
    budget.left -= out.length;
    return out;
  } catch (x) {
    return (x as { code?: string }).code === "ERR_BUFFER_TOO_LARGE" ? "limit" : "unreadable";
  }
}

/** What a ZIP may still hold, counted over it and every ZIP inside it. */
export interface ZipBudget {
  entries: number;
  left: number;
}

export interface ZipFile {
  /** Its position in the ZIP's own list. */
  index: number;
  name: string;
  /** What the ZIP says it is unpacked. */
  size: number;
  bytes: () => Uint8Array | UploadRefusalReason;
}
export type ArchiveCheck =
  | { ok: true; files: ZipFile[]; findings: string[] }
  | { ok: false; reason: UploadRefusalReason; findings: string[] };

/**
 * Characters that turn the reading direction or are not seen, so a name looks like another. The two
 * joiners of Indian scripts stay, and so do the two marks that chat programs put before a name (`MARKS`).
 */
export const DECEPTIVE = /[\p{Cc}\u200b\u2028-\u202e\u2060-\u2069\ufeff]/u;
export const MARKS = /[\u200e\u200f]/;

/** Whether a name stays in the folder it is unpacked to, on every system. */
function goodName(name: string): boolean {
  if (!name || name.length > 1024 || DECEPTIVE.test(name) || /[\\:]/.test(name)) return false;
  const parts = name.replace(/\/$/, "").split("/");
  // A folder may end in a dot ("ABC Pvt. Ltd."), a file may not: Windows drops it, and `a.js.` is `a.js`.
  const folder = name.endsWith("/");
  return parts.every(
    (p, i) =>
      p !== "" &&
      p.length <= 255 &&
      !/^\.+$/.test(p) &&
      !p.endsWith(" ") &&
      (folder || i < parts.length - 1 || !p.endsWith(".")),
  );
}

/** A name as the systems compare it: no case, no marks, and no dot or space at the end of a part. */
const sameName = (name: string) =>
  name
    .replace(/\/$/, "")
    .normalize("NFC")
    .replace(/[\u200e\u200f]/g, "")
    .toLowerCase()
    .replace(/[. ]+(?=\/|$)/g, "");

/** The name by the way it is written; null when it is marked as UTF-8 and is not. */
function entryName(e: Entry): { name: string; guessed: boolean } | null {
  const utf8 = () => {
    try {
      return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(e.rawName);
    } catch {
      return null;
    }
  };
  const name = utf8();
  if (name !== null) return { name, guessed: false };
  if (e.flags & 0x800) return null;
  // An old name in a code page the ZIP does not say: shown as Latin-1.
  return { name: new TextDecoder("latin1").decode(e.rawName), guessed: true };
}

/** A second name in the extra fields (Info-ZIP's 0x7075) must be the same one. */
function sameSecondName(e: Entry, name: string): boolean {
  for (let i = 0; i + 4 <= e.extra.length;) {
    const n = u16(e.extra, i + 2);
    if (u16(e.extra, i) === 0x7075) {
      const other = new TextDecoder("utf-8").decode(e.extra.subarray(i + 9, i + 4 + n));
      if (other !== name) return false;
    }
    i += 4 + n;
  }
  return true;
}

/** The sizes of a ZIP64 extra field; null when there is none, or a file too large to be here. */
function longSizes(b: Uint8Array, from: number, length: number) {
  for (let i = from; i + 4 <= from + length;) {
    const n = u16(b, i + 2);
    if (u16(b, i) === 1 && n >= 16 && i + 20 <= b.length)
      return u32(b, i + 8) || u32(b, i + 16)
        ? null
        : { size: u32(b, i + 4), compressed: u32(b, i + 12) };
    i += 4 + n;
  }
  return null;
}

/** Whether the `n` bytes after a file's data are its checksum and sizes. */
function sizesAfter(b: Uint8Array, at: number, n: number, e: Entry): boolean {
  const signed = n === 16 || n === 24;
  if (signed && u32(b, at) !== 0x08074b50) return false;
  const p = signed ? at + 4 : at;
  if (u32(b, p) !== e.crc || u32(b, p + 4) !== e.compressed) return false;
  if (n <= 16) return u32(b, p + 8) === e.size;
  return u32(b, p + 8) === 0 && u32(b, p + 12) === e.size && u32(b, p + 16) === 0;
}

const sameBytes = (a: Uint8Array, b: Uint8Array) => Buffer.compare(a, b) === 0;

/** Opens a ZIP kept as evidence. Each file is unpacked only when it is asked for. */
export function openArchive(b: Uint8Array, budget: ZipBudget): ArchiveCheck {
  const no = (reason: UploadRefusalReason, ...findings: string[]): ArchiveCheck => ({
    ok: false,
    reason,
    findings,
  });
  const d = directory(b, budget.entries);
  if (d === "too_many") return no("archive_too_many");
  if (!d) return no("archive_unreadable");
  budget.entries -= d.list.length;
  const findings = new Set<string>();
  if (d.comment) findings.add("comment");
  const seen = new Set<string>();
  const files: ZipFile[] = [];
  let total = 0;
  for (const [index, e] of d.list.entries()) {
    if (e.flags & 0x2041 || e.method === 99) return no("archive_encrypted");
    if (e.method !== 0 && e.method !== 8) return no("archive_unreadable", "method");
    const n = entryName(e);
    if (!n || !goodName(n.name) || !sameSecondName(e, n.name)) return no("archive_name", "name");
    if (n.guessed) findings.add("name_encoding");
    if (MARKS.test(n.name)) findings.add("name_marks");
    // A link or a device: the upper half of the attributes, whatever program says that it wrote them.
    if (![0, 0x8000, 0x4000].includes((e.attributes >>> 16) & 0xf000))
      return no("archive_name", "link");
    const folder = n.name.endsWith("/");
    const key = sameName(n.name);
    if (seen.has(key)) return no("archive_name", "same_name");
    seen.add(key);
    // Java writes a folder as two bytes that unpack to nothing.
    if (folder && e.size) return no("archive_unreadable", "folder");
    if (folder && e.compressed && read(b, e, { left: 0 }, true).length !== 0)
      return no("archive_unreadable", "folder");
    if (e.method === 0 && e.size !== e.compressed) return no("archive_unreadable", "size");
    total += e.size;
    if (total > budget.left) return no("inflation_limit");
    if (!folder)
      files.push({
        index,
        name: n.name,
        size: e.size,
        bytes() {
          const out = read(b, e, budget, true);
          if (out === "limit") return "inflation_limit";
          if (out === "unreadable") return "archive_unreadable";
          if (e.method === 0) {
            if (out.length > budget.left) return "inflation_limit";
            budget.left -= out.length;
          }
          return crc32(out) === e.crc ? out : "archive_unreadable";
        },
      });
  }
  // A file whose folder is another file.
  const keys = new Set(files.map((f) => sameName(f.name)));
  for (const k of keys)
    for (let i = k.indexOf("/"); i >= 0; i = k.indexOf("/", i + 1))
      if (keys.has(k.slice(0, i))) return no("archive_name", "same_name");
  if (!files.length) return no("archive_unreadable", "empty");
  // The files fill the ZIP from its start to the directory, one after the other.
  let end = 0;
  const inOrder = [...d.list].sort((x, y) => x.offset - y.offset);
  for (const [k, e] of inOrder.entries()) {
    const h = e.offset;
    if (h !== end) return no("archive_unreadable", h < end ? "overlap" : "hidden_data");
    if (h + 30 > d.start || u32(b, h) !== 0x04034b50) return no("archive_unreadable");
    const later = (e.flags & 0x8) !== 0;
    const nameLen = u16(b, h + 26);
    const extraLen = u16(b, h + 28);
    const local = { compressed: u32(b, h + 18), size: u32(b, h + 22) };
    // A program that did not know the size yet writes it in eight bytes, in an extra field.
    const long = longSizes(b, h + 30 + nameLen, extraLen);
    if (long && local.compressed === 0xffffffff && local.size === 0xffffffff)
      Object.assign(local, long);
    const same =
      sameBytes(b.subarray(h + 30, h + 30 + nameLen), e.rawName) &&
      u16(b, h + 6) === e.flags &&
      u16(b, h + 8) === e.method &&
      (later ||
        (u32(b, h + 14) === e.crc && local.compressed === e.compressed && local.size === e.size));
    if (!same) return no("archive_unreadable", "two_directories");
    end = h + 30 + nameLen + extraLen + e.compressed;
    if (later) {
      // The sizes follow the data, with or without a signature, in four bytes or in eight.
      const next = inOrder[k + 1]?.offset ?? d.start;
      const after = [12, 16, 20, 24].find((n) => end + n === next);
      if (!after || !sizesAfter(b, end, after, e))
        return no("archive_unreadable", "two_directories");
      end = next;
    }
  }
  if (end !== d.start) return no("archive_unreadable", end > d.start ? "overlap" : "hidden_data");
  return { ok: true, files, findings: [...findings] };
}

/** Whether another program would open these bytes as a ZIP: its end record leads to its list. */
export function hidesZip(b: Uint8Array): boolean {
  const listAt = (i: number) => i >= 0 && i + 4 <= b.length && u32(b, i) === 0x02014b50;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 0xffff); i--) {
    if (u32(b, i) !== 0x06054b50) continue;
    // The list ends at the record, or is where the record says; the long form has a pointer before it.
    if (listAt(i - u32(b, i + 12)) || listAt(u32(b, i + 16))) return true;
    if (i >= 20 && u32(b, i - 20) === 0x07064b50) return true;
  }
  return false;
}

/** The files macOS adds by itself, known by how they are built: a resource file and a folder's view. */
export function systemFile(name: string, b: Uint8Array): boolean {
  const last = name.split("/").pop()!;
  const be32 = (i: number) =>
    ((b[i]! << 24) | (b[i + 1]! << 16) | (b[i + 2]! << 8) | b[i + 3]!) >>> 0;
  if (hidesZip(b)) return false;
  if (last === ".DS_Store") {
    const at = be32(8);
    const right = b.length >= 36 && be32(0) === 1 && be32(4) === 0x42756431;
    return right && at === be32(16) && 4 + at + be32(12) <= b.length;
  }
  // AppleDouble: its list of parts, each inside the file, and nothing after the last.
  if (!last.startsWith("._") || b.length < 38 || be32(0) !== 0x00051607) return false;
  const count = (b[24]! << 8) | b[25]!;
  if (be32(4) !== 0x00020000 || count < 1 || count > 16 || 26 + count * 12 > b.length) return false;
  let end = 26 + count * 12;
  for (let k = 0; k < count; k++) {
    const [id, from, n] = [0, 4, 8].map((x) => be32(26 + k * 12 + x)) as [number, number, number];
    if (id < 1 || id > 15 || from < 26 + count * 12 || from + n > b.length) return false;
    end = Math.max(end, from + n);
  }
  return end === b.length;
}
