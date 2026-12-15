// The bounded container and XML scanner shared by the Office readers (`readXlsx`, `readDocxTables`;
// R1-D-114, R1-D-154, R1-D-449). Not exported from the package: each reader sets its own limits.
// The ZIP central directory is checked against every limit before a byte is inflated; the XML
// scanner refuses a DOCTYPE or any entity other than the five predefined ones and character
// references, so there is no entity expansion and no external fetch.
import { crc32, inflateRawSync } from "node:zlib";
import { IpbError } from "@infrabyx/contracts/errors";

/** The container limits every Office reader applies. */
export interface ZipReadLimits {
  maxFileBytes: number;
  maxEntries: number;
  maxPartBytes: number;
  maxTotalBytes: number;
  maxRatio: number;
}

export const limit = (detail: string) =>
  new IpbError("IPB-SEC-013", { detail, meta: { reason: "limit" } });
export const malformed = (detail: string) =>
  new IpbError("IPB-SEC-010", { detail, meta: { reason: "malformed" } });
export const active = (detail: string) =>
  new IpbError("IPB-SEC-012", { detail, meta: { reason: "active" } });

interface Entry {
  name: string;
  method: number;
  crc: number;
  csize: number;
  usize: number;
  start: number;
}

/** The central directory, checked against every limit before a byte is inflated. */
export function directory(b: Buffer, l: ZipReadLimits): Map<string, Entry> {
  if (b.length > l.maxFileBytes) throw limit(`the file is over ${l.maxFileBytes} bytes`);
  let e = b.length - 22;
  const floor = Math.max(0, b.length - 22 - 0xffff);
  while (e >= floor && b.readUInt32LE(e) !== 0x06054b50) e -= 1;
  if (e < floor) throw malformed("not a ZIP archive");
  const count = b.readUInt16LE(e + 10);
  const cdSize = b.readUInt32LE(e + 12);
  let p = b.readUInt32LE(e + 16);
  if (count === 0xffff || p === 0xffffffff) throw malformed("ZIP64 archives are not read");
  if (count > l.maxEntries) throw limit(`more than ${l.maxEntries} entries`);
  if (p + cdSize > e) throw malformed("corrupt central directory");
  const out = new Map<string, Entry>();
  for (let i = 0; i < count; i++) {
    if (p + 46 > e || b.readUInt32LE(p) !== 0x02014b50)
      throw malformed("corrupt central directory");
    const flags = b.readUInt16LE(p + 8);
    const method = b.readUInt16LE(p + 10);
    const crc = b.readUInt32LE(p + 16);
    const csize = b.readUInt32LE(p + 20);
    const usize = b.readUInt32LE(p + 24);
    const nlen = b.readUInt16LE(p + 28);
    const xlen = b.readUInt16LE(p + 30);
    const clen = b.readUInt16LE(p + 32);
    const local = b.readUInt32LE(p + 42);
    const name = b.subarray(p + 46, p + 46 + nlen).toString("utf8");
    if (flags & 0x1) throw malformed("encrypted entries are not read");
    if (method !== 0 && method !== 8) throw malformed(`compression method ${method}`);
    if (name.includes("..") || name.startsWith("/") || name.includes("\\") || name.includes("\0"))
      throw malformed("unsafe entry name");
    if (out.has(name)) throw malformed("duplicate entry name");
    if (usize > l.maxPartBytes) throw limit(`a part is over ${l.maxPartBytes} bytes`);
    if (csize > 0 && usize / csize > l.maxRatio)
      throw limit("a part's compression ratio is too high");
    if (method === 0 && csize !== usize) throw malformed("stored entry sizes differ");
    if (local + 30 > b.length || b.readUInt32LE(local) !== 0x04034b50)
      throw malformed("corrupt local header");
    const start = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    if (start + csize > b.length) throw malformed("an entry runs past the end of the file");
    out.set(name, { name, method, crc, csize, usize, start });
    p += 46 + nlen + xlen + clen;
  }
  return out;
}

export class Parts {
  private total = 0;
  constructor(
    private readonly b: Buffer,
    private readonly dir: Map<string, Entry>,
    private readonly l: ZipReadLimits,
  ) {}
  has(name: string): boolean {
    return this.dir.has(name);
  }
  names(): string[] {
    return [...this.dir.keys()];
  }
  text(name: string): string | null {
    const e = this.dir.get(name);
    if (!e) return null;
    this.total += e.usize;
    if (this.total > this.l.maxTotalBytes) throw limit(`over ${this.l.maxTotalBytes} bytes in all`);
    const raw = this.b.subarray(e.start, e.start + e.csize);
    let data: Buffer;
    try {
      // The declared size bounds the output: a part that inflates further is refused.
      data = e.method === 0 ? Buffer.from(raw) : inflateRawSync(raw, { maxOutputLength: e.usize });
    } catch {
      throw malformed(`part ${name} does not inflate to its declared size`);
    }
    if (data.length !== e.usize) throw malformed(`part ${name} is not its declared size`);
    if (crc32(data) !== e.crc) throw malformed(`CRC mismatch in ${name}`);
    return data.toString("utf8");
  }
}

// ---- a minimal XML scanner (no DTD, no entities beyond the predefined five) -------------------

export interface Tag {
  name: string;
  attrs: Record<string, string>;
  close: boolean;
  selfClose: boolean;
  /** Text since the previous tag (decoded). */
  text: string;
}

const PREDEFINED: Record<string, string> = { lt: "<", gt: ">", amp: "&", quot: '"', apos: "'" };

function decode(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]{1,6}|#[0-9]{1,7}|[a-zA-Z]+);/g, (_m, r: string) => {
    if (r[0] === "#") {
      const cp = r[1] === "x" ? parseInt(r.slice(2), 16) : parseInt(r.slice(1), 10);
      if (!(cp > 0 && cp <= 0x10ffff) || (cp >= 0xd800 && cp <= 0xdfff))
        throw malformed("invalid character reference");
      return String.fromCodePoint(cp);
    }
    const v = PREDEFINED[r];
    if (v === undefined) throw malformed(`entity &${r}; is not allowed`);
    return v;
  });
}

export function* scan(xml: string): Generator<Tag> {
  if (/<!DOCTYPE|<!ENTITY/i.test(xml)) throw active("a DOCTYPE or entity declaration");
  let i = 0;
  let text = "";
  while (i < xml.length) {
    const lt = xml.indexOf("<", i);
    if (lt < 0) break;
    text += xml.slice(i, lt);
    if (xml.startsWith("<?", lt)) {
      const end = xml.indexOf("?>", lt);
      if (end < 0) throw malformed("unterminated processing instruction");
      i = end + 2;
      continue;
    }
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt);
      if (end < 0) throw malformed("unterminated comment");
      i = end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt);
      if (end < 0) throw malformed("unterminated CDATA");
      text += xml
        .slice(lt + 9, end)
        .replace(/&/g, "&amp;")
        .replace(/</g, "&lt;");
      i = end + 3;
      continue;
    }
    const gt = xml.indexOf(">", lt);
    if (gt < 0) throw malformed("unterminated tag");
    const body = xml.slice(lt + 1, gt);
    const close = body.startsWith("/");
    const selfClose = body.endsWith("/");
    const inner = body.slice(close ? 1 : 0, selfClose ? -1 : undefined).trim();
    const sp = inner.search(/\s/);
    const qname = sp < 0 ? inner : inner.slice(0, sp);
    const name = qname.includes(":") ? qname.slice(qname.indexOf(":") + 1) : qname;
    const attrs: Record<string, string> = {};
    if (sp >= 0) {
      const re = /([A-Za-z_][\w.:-]*)\s*=\s*("([^"]*)"|'([^']*)')/g;
      let m: RegExpExecArray | null;
      while ((m = re.exec(inner.slice(sp)))) {
        const k = m[1]!;
        attrs[k] = decode(m[3] ?? m[4] ?? "");
      }
    }
    yield { name, attrs, close, selfClose, text: decode(text) };
    text = "";
    i = gt + 1;
  }
}
