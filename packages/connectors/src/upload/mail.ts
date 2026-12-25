// The check of an e-mail file (PR-EQ-055, R1-D-638). It walks the MIME parts itself: every part is
// decoded and handed out, a body as much as an attachment, so that each is scanned as the file a mail
// program would save. Whatever two programs could take apart in two ways is refused.
import {
  UPLOAD_MAIL_LIMITS,
  UPLOAD_TEXT_MAX_BYTES,
  type UploadRefusalReason,
} from "@infrabyx/contracts/ports";

export interface MailPart {
  /** `body`: text that a mail program shows and does not list as a file. */
  kind: "body" | "file";
  /** The name it is saved under; null when it has none. */
  name: string | null;
  /** Every name the part gives; two programs may take two different ones. */
  names: string[];
  mime: string;
  bytes: Uint8Array;
}
export type MailCheck =
  | { ok: true; parts: MailPart[]; findings: string[] }
  | { ok: false; reason: UploadRefusalReason; findings: string[] };

/** Text that belongs to the message and is no file, as long as it has no name. */
const BODIES = new Set([
  "text/plain",
  "text/html",
  "text/x-amp-html",
  "text/watch-html",
  "text/enriched",
  "text/rfc822-headers",
  "message/delivery-status",
  "message/disposition-notification",
  "message/feedback-report",
]);
const HEAD = /^(?:from|to|date|subject|received|message-id|return-path|mime-version|delivered-to)$/;
const ONCE = ["content-type", "content-transfer-encoding", "content-disposition"];

class Refused extends Error {}
const refuse = (why: string): never => {
  throw new Refused(why);
};
const LF = 0x0a;
const CR = 0x0d;

const latin1 = (b: Uint8Array) =>
  Buffer.from(b.buffer, b.byteOffset, b.byteLength).toString("latin1");

/** The fields of a header block and where the content after it begins. */
function headers(
  b: Buffer,
  from: number,
  end: number,
): { fields: Map<string, string[]>; next: number; count: number } {
  const lines: string[] = [];
  let count = 0;
  let i = from;
  for (;;) {
    if (i >= end) break;
    if (i - from > UPLOAD_MAIL_LIMITS.maxHeaderBytes) refuse("headers");
    const n = b.indexOf(LF, i);
    const stop = n < 0 || n >= end ? end : n;
    const text = b.toString("latin1", i, b[stop - 1] === CR && stop > i ? stop - 1 : stop);
    i = Math.min(end, stop + 1);
    if (text === "") break;
    if (++count > UPLOAD_MAIL_LIMITS.maxHeaderLines || text.includes("\r")) refuse("headers");
    if (/^[ \t]/.test(text) && lines.length) lines.push(text);
    else if (/^[!-9;-~]{1,128}[ \t]*:/.test(text)) lines.push("", text);
    else refuse("headers");
  }
  const fields = new Map<string, string[]>();
  for (let k = 0; k < lines.length;) {
    k++; // the mark of a new field
    let j = k;
    while (j < lines.length && lines[j] !== "") j++;
    const text = lines.slice(k, j).join("");
    const colon = text.indexOf(":");
    const name = text.slice(0, colon).trim().toLowerCase();
    const same = fields.get(name);
    if (same) same.push(text.slice(colon + 1).trim());
    else fields.set(name, [text.slice(colon + 1).trim()]);
    k = j;
  }
  if (ONCE.some((n) => (fields.get(n)?.length ?? 0) > 1)) refuse("headers");
  return { fields, next: i, count };
}

const TOKEN = "[!#$%&'*+.^_`|~0-9A-Za-z-]+";
/** `type/subtype`, and then nothing or a parameter: no remark, no second word. */
const TYPE = new RegExp(`^${TOKEN}/${TOKEN}[ \\t]*(?:;|$)`);
/** The same with every parameter a plain word or a plain quoted text, which all programs read alike. */
const DISPOSITION = new RegExp(`^${TOKEN}[ \\t]*(?:;|$)`);
const PLAIN = new RegExp(
  `^multipart/${TOKEN}(?:[ \\t]*;[ \\t]*${TOKEN}=(?:${TOKEN}|"[ !#-\\[\\]-~]*"))*[ \\t]*;?$`,
  "i",
);

/** Where the parts of a multipart begin. Whatever two programs could read as two marks is refused. */
function boundaryOf(raw: string): string {
  const said = raw.match(/boundary/gi)?.length === 1 && PLAIN.test(raw);
  const m = said ? /;[ \t]*boundary=(?:"([^"]*)"|([^;\s]*))/i.exec(raw) : null;
  const b = m?.[1] ?? m?.[2] ?? "";
  if (!b || b.length > 200 || b !== b.trim()) return refuse("parts");
  return b;
}

/** `value; name=…; name="…"`, without comments. In a parameter without quotes a bracket is a letter. */
function field(raw: string): { value: string; params: Map<string, string> } {
  const parts: string[] = [];
  let now = "";
  let quoted = false;
  let depth = 0;
  let after = false; // behind the "=" of a parameter
  for (let i = 0; i < raw.length; i++) {
    const c = raw[i]!;
    if (quoted) {
      if (c === "\\" && i + 1 < raw.length) now += raw[++i];
      else if (c === '"') quoted = false;
      else now += c;
    } else if (depth) {
      if (c === "\\") i++;
      else if (c === "(") depth++;
      else if (c === ")") depth--;
    } else if (c === '"') quoted = true;
    else if (c === "(" && !after) depth = 1;
    else if (c === ";") {
      parts.push(now);
      now = "";
      after = false;
    } else {
      now += c;
      after ||= c === "=" && parts.length > 0;
    }
  }
  if (quoted || depth) refuse("headers");
  parts.push(now);
  const params = new Map<string, string>();
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq < 0) continue;
    const name = p.slice(0, eq).trim().toLowerCase();
    if (params.has(name)) refuse("headers");
    params.set(name, p.slice(eq + 1).trim());
  }
  return { value: parts[0]!.trim().toLowerCase(), params };
}

const decodeAs = (charset: string, b: Uint8Array): string => {
  for (const label of [charset, "utf-8", "windows-1252"])
    try {
      return new TextDecoder(label, { fatal: true }).decode(b);
    } catch {
      // An unknown name, or bytes that are not in it.
    }
  return latin1(b);
};
const percent = (s: string) =>
  Buffer.from(
    s.replace(/%([0-9a-f]{2})/gi, (_, h: string) => String.fromCharCode(parseInt(h, 16))),
    "latin1",
  );
/** `=?utf-8?B?…?=` in a name. */
const words = (s: string): string => {
  const w = /=\?([\w-]{1,40})(?:\*[\w-]*)?\?([bq])\?([^?]*)\?=(?:\s+(?==\?))?/gi;
  if (!w.test(s)) return decodeAs("utf-8", Buffer.from(s, "latin1"));
  return s.replace(w, (_, cs: string, how: string, t: string) =>
    decodeAs(
      cs,
      how.toLowerCase() === "b"
        ? Buffer.from(t, "base64")
        : percent(t.replace(/_/g, " ").replace(/=/g, "%")),
    ),
  );
};

/** Every name a header gives a part: plain, extended (RFC 2231), and in pieces. */
function namesIn(params: Map<string, string>, key: string): string[] {
  const out: string[] = [];
  const extended = (s: string) => {
    const m = /^([^']*)'[^']*'([\s\S]*)$/.exec(s);
    return m ? decodeAs(m[1] || "utf-8", percent(m[2]!)) : decodeAs("utf-8", percent(s));
  };
  if (params.has(`${key}*`)) out.push(extended(params.get(`${key}*`)!));
  let pieces = "";
  let coded = false;
  let left = [...params.keys()].filter((k) => k.startsWith(`${key}*`) && k !== `${key}*`).length;
  for (let k = 0; ; k++) {
    const raw = params.get(`${key}*${k}*`);
    const piece = raw ?? params.get(`${key}*${k}`);
    if (piece === undefined) break;
    left--;
    coded ||= raw !== undefined;
    pieces += piece;
  }
  // A piece that has no place in the row: programs drop it or take it for the name.
  if (left) refuse("headers");
  if (pieces) out.push(coded ? extended(pieces) : words(pieces));
  if (params.get(key)) out.push(words(params.get(key)!));
  // Some programs take a bracket for a remark that is not part of the name.
  for (const n of [...out]) if (n.includes("(")) out.push(n.replace(/\([^)]*\)?/g, ""));
  return out;
}

/** The content as a mail program saves it. */
function decode(b: Buffer, encoding: string): Uint8Array {
  if (["", "7bit", "8bit", "binary"].includes(encoding)) return b;
  if (encoding === "base64") {
    const clean = Buffer.allocUnsafe(b.length);
    let n = 0;
    let pad = 0;
    for (const c of b) {
      if (c === LF || c === CR || c === 0x20 || c === 0x09) continue;
      if (c === 0x3d) pad++;
      else {
        const letter =
          (c >= 0x41 && c <= 0x5a) || (c >= 0x61 && c <= 0x7a) || (c >= 0x2f && c <= 0x39);
        // Something else, or more after the end: programs go on or stop there.
        if (pad || !(letter || c === 0x2b)) refuse("encoding");
        clean[n++] = c;
      }
    }
    if (pad > 2 || n % 4 === 1) refuse("encoding");
    return Buffer.from(clean.toString("latin1", 0, n), "base64");
  }
  if (encoding !== "quoted-printable") return refuse("encoding");
  const out = Buffer.allocUnsafe(b.length);
  let n = 0;
  const hex = (c: number | undefined) => {
    const v = c === undefined ? NaN : parseInt(String.fromCharCode(c), 16);
    return Number.isNaN(v) ? -1 : v;
  };
  for (let i = 0; i < b.length; i++) {
    if (b[i] !== 0x3d) {
      out[n++] = b[i]!;
      continue;
    }
    const [h, l] = [hex(b[i + 1]), hex(b[i + 2])];
    if (h >= 0 && l >= 0) {
      out[n++] = h * 16 + l;
      i += 2;
      continue;
    }
    let j = i + 1;
    while (j < b.length && j - i < 80 && (b[j] === 0x20 || b[j] === 0x09)) j++;
    if (b[j] === CR && b[j + 1] === LF) i = j + 1;
    else if (b[j] === LF) i = j;
    else out[n++] = 0x3d;
  }
  return out.subarray(0, n);
}

/** A file written into the text itself (uuencode, yEnc), which some programs take out as one. */
function encodedFile(b: Buffer): boolean {
  if (b.indexOf("=ybegin ", 0, "latin1") >= 0) return true;
  for (let i = b.indexOf("begin", 0, "latin1"); i >= 0; i = b.indexOf("begin", i + 5, "latin1")) {
    if (i > 0 && b[i - 1] !== LF && b[i - 1] !== CR) continue;
    const m = /^begin(-base64)? [0-7]{1,7} [^\r\n]+\r?\n([^\r\n]*)/.exec(
      b.toString("latin1", i, i + 1200),
    );
    if (!m) continue;
    const length = (m[2]!.charCodeAt(0) - 32) & 63;
    const letters = m[2]!.length - 1;
    if (m[1] || (/^[ -`]+$/.test(m[2]!) && letters >= Math.ceil((length * 8) / 6) && letters <= 64))
      return true;
  }
  return false;
}

interface Walk {
  b: Buffer;
  parts: MailPart[];
  findings: Set<string>;
  count: number;
  headerLines: number;
}

const blank = (b: Buffer) => b.every((c) => c === LF || c === CR || c === 0x20 || c === 0x09);

/** Text before the first part and after the last, which no program shows. */
function around(w: Walk, b: Buffer, label: string): void {
  if (blank(b)) return;
  const text = latin1(b);
  if (/^content-(?:type|disposition|transfer-encoding)[ \t]*:/im.test(text) || encodedFile(b))
    refuse("parts");
  w.findings.add(label);
}

function multipart(
  w: Walk,
  from: number,
  end: number,
  boundary: string,
  inside: string,
  depth: number,
) {
  if (depth >= UPLOAD_MAIL_LIMITS.maxNesting) refuse("parts");
  const b = w.b.subarray(from, end);
  const mark = Buffer.from(`--${boundary}`, "latin1");
  const lines: Array<{ at: number; next: number; last: boolean }> = [];
  for (let i = b.indexOf(mark); i >= 0;) {
    let j = i + mark.length;
    if (i === 0 || b[i - 1] === LF) {
      const last = b[j] === 0x2d && b[j + 1] === 0x2d;
      if (last) j += 2;
      while (b[j] === 0x20 || b[j] === 0x09) j++;
      if (b[j] === CR && b[j + 1] === LF) j++;
      if (j >= b.length || b[j] === LF)
        lines.push({ at: i, next: Math.min(b.length, j + 1), last });
      // The end of a line, or white space, for some programs only.
      else if (b[j]! < 0x20 || b[j]! >= 0x7f) refuse("parts");
    } else if (b[i - 1] === CR) refuse("parts"); // a line only for programs that end one at CR
    if (lines.length > UPLOAD_MAIL_LIMITS.maxParts + 1) refuse("parts");
    // Once for each line, however often the mark is in it.
    const n = b.indexOf(LF, i);
    i = n < 0 ? -1 : b.indexOf(mark, n + 1);
  }
  const close = lines.findIndex((l) => l.last);
  if (close === 0 || !lines.length || (close > 0 && close !== lines.length - 1)) refuse("parts");
  around(w, b.subarray(0, lines[0]!.at), "text_before_parts");
  if (close < 0) w.findings.add("no_end");
  else around(w, b.subarray(lines[close]!.next), "text_after_parts");
  for (const [k, l] of lines.entries()) {
    if (l.last) break;
    let stop = lines[k + 1]?.at ?? b.length;
    if (k + 1 < lines.length && b[stop - 1] === LF) stop -= b[stop - 2] === CR ? 2 : 1;
    part(w, from + l.next, from + Math.max(l.next, stop), inside, depth + 1);
  }
}

function part(w: Walk, from: number, end: number, unsaid: string, depth: number): void {
  if (++w.count > UPLOAD_MAIL_LIMITS.maxParts) refuse("parts");
  const { fields, next, count } = headers(w.b, from, end);
  w.headerLines += count;
  if (w.headerLines > UPLOAD_MAIL_LIMITS.maxHeaderLinesInAll) refuse("headers");
  const said = fields.get("content-type")?.[0] ?? unsaid;
  // Never taken for a text because it could not be read: another program may see parts in it.
  if (!TYPE.test(said)) refuse("headers");
  const type = field(said);
  const mime = type.value;
  const encoding = (fields.get("content-transfer-encoding")?.[0] ?? "").toLowerCase();
  if (mime.startsWith("multipart/")) {
    if (!["", "7bit", "8bit", "binary"].includes(encoding)) refuse("encoding");
    const inside = mime === "multipart/digest" ? "message/rfc822" : "text/plain";
    return multipart(w, next, end, boundaryOf(said), inside, depth);
  }
  // One piece of a message, or a file that is somewhere else.
  if (mime === "message/partial" || mime === "message/external-body") refuse("outside_reference");
  const placed = fields.get("content-disposition")?.[0] ?? "";
  if (placed && !DISPOSITION.test(placed)) refuse("headers");
  const place = field(placed);
  const names = [...namesIn(place.params, "filename"), ...namesIn(type.params, "name")];
  const raw = w.b.subarray(next, end);
  const bytes = decode(raw, encoding);
  const body = !names.length && ["", "inline"].includes(place.value) && BODIES.has(mime);
  if ((bytes === raw || body || mime.startsWith("text/")) && encodedFile(Buffer.from(bytes)))
    refuse("encoded_file");
  if (body && /html/.test(mime)) w.findings.add("html_body");
  w.parts.push({ kind: body ? "body" : "file", name: names[0] ?? null, names, mime, bytes });
}

export function checkMail(bytes: Uint8Array): MailCheck {
  const no = (reason: UploadRefusalReason, ...findings: string[]): MailCheck => ({
    ok: false,
    reason,
    findings,
  });
  if (bytes.length > UPLOAD_TEXT_MAX_BYTES) return no("too_large");
  let start = 0;
  let line = 0;
  for (let i = 0; i < bytes.length; i++) {
    const c = bytes[i]!;
    if (c === 0) return no("mail_unreadable", "control_characters");
    if (c === LF) line = i + 1;
    else if (i - line >= UPLOAD_MAIL_LIMITS.maxLineBytes)
      return no("mail_unreadable", "line_length");
  }
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // A mark that the text is UTF-8, and the line that a mailbox file has before each message.
  if (b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf) start = 3;
  if (b.toString("latin1", start, start + 5) === "From ") {
    start = b.indexOf(LF) + 1;
    const another = /\n\r?\nFrom [^\r\n]{1,200}\r?\n[!-9;-~]{1,128}:/;
    if (!start || another.test(latin1(b.subarray(start)))) return no("mail_unreadable", "several");
  }
  const w: Walk = { b, parts: [], findings: new Set(), count: 0, headerLines: 0 };
  try {
    const top = headers(b, start, b.length).fields;
    if ([...top.keys()].filter((n) => HEAD.test(n)).length < 2) refuse("headers");
    part(w, start, b.length, "text/plain", 0);
  } catch (e) {
    if (e instanceof Refused) return no("mail_unreadable", e.message);
    throw e;
  }
  return { ok: true, parts: w.parts, findings: [...w.findings] };
}
