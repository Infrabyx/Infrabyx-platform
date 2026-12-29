// What makes a `.docx` unsafe to open or to convert (R1-D-314; read with a strict reader since R1-D-766):
// macros, ActiveX, embedded objects, imported chunks, anything that would be fetched from outside the
// file but an https hyperlink, and fields that read a file or a program.
//
// Every part of the package that is XML is read, whatever its name, and element and attribute names
// count without their prefix. A part that is not plain, well-formed XML in UTF-8 is refused, because
// another program could read it differently from this one.

export interface OoxmlZip {
  files: Record<
    string,
    { name: string; dir: boolean; asText(): string; asUint8Array(): Uint8Array }
  >;
  file(name: string): { asText(): string } | null;
}

const NAME = `[^\\s<>/="'&]+`;
const TOKEN = new RegExp(
  [
    `<!--[\\s\\S]*?-->`,
    `<\\?[\\s\\S]*?\\?>`,
    `<!\\[CDATA\\[(?<cdata>[\\s\\S]*?)\\]\\]>`,
    `</(?<close>${NAME})\\s*>`,
    `<(?<open>${NAME})(?<attrs>(?:\\s+${NAME}\\s*=\\s*(?:"[^"<]*"|'[^'<]*'))*)\\s*(?<empty>/?)>`,
    `(?<text>[^<]+)`,
  ].join("|"),
  "y",
);
const ATTR = new RegExp(`(${NAME})\\s*=\\s*(?:"([^"]*)"|'([^']*)')`, "g");
const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

const decoded = (s: string): string =>
  s.replace(/&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(\w+));/gi, (all, hex, dec, name) => {
    if (name) return ENTITIES[name as string] ?? all;
    const n = hex ? parseInt(hex as string, 16) : Number(dec);
    return n <= 0x10ffff ? String.fromCodePoint(n) : all;
  });
const local = (name: string): string => name.slice(name.lastIndexOf(":") + 1);

export interface XmlVisitor {
  open(name: string, attrs: ReadonlyArray<readonly [string, string]>): void;
  close(name: string): void;
  text(value: string): void;
}

/** Reads well-formed XML without a DTD; false when it is anything else. */
export function readXml(xml: string, on: XmlVisitor): boolean {
  const stack: string[] = [];
  // The place is kept here, not in the pattern, because a visitor may read another part meanwhile.
  let at = 0;
  while (at < xml.length) {
    TOKEN.lastIndex = at;
    const g = TOKEN.exec(xml)?.groups;
    if (!g) return false;
    at = TOKEN.lastIndex;
    if (g["open"]) {
      const attrs = [...g["attrs"]!.matchAll(ATTR)].map(
        (m) => [local(m[1]!), decoded(m[2] ?? m[3]!)] as const,
      );
      on.open(local(g["open"]), attrs);
      if (g["empty"]) on.close(local(g["open"]));
      else stack.push(g["open"]);
    } else if (g["close"]) {
      if (stack.pop() !== g["close"]) return false;
      on.close(local(g["close"]));
    } else if (g["cdata"] !== undefined) on.text(g["cdata"]);
    else if (g["text"] !== undefined) on.text(decoded(g["text"]));
  }
  return stack.length === 0;
}

const UNSAFE_FIELD = /\b(INCLUDETEXT|INCLUDEPICTURE|DDEAUTO|DDE|LINK|IMPORT|DATABASE)\b/i;
/** Refused only as the name of a field, because these are words of a text as well. */
const UNSAFE_NAME = /^\s*(INCLUDE|RD)\b/i;
const UNSAFE_KIND =
  /^(aFChunk|oleObject|package|subDocument|attachedTemplate|frame|control|activeXControlBinary|vbaProject)$/i;
/** An address: a scheme, a network path or a path of Windows. */
const ADDRESS = /^\s*[a-z][a-z0-9+.-]*:|^\s*[/\\]{2}|\\/i;
const INLINE_IMAGE = /^\s*data:image\/(?:png|jpe?g|gif);/i;
const VML = /^(imagedata|fill|stroke)$/i;

const isHttps = (target: string): boolean => {
  try {
    const u = new URL(target);
    return u.protocol === "https:" && u.username === "" && u.password === "";
  } catch {
    return false;
  }
};

/** The text of a part that is XML, null for any other part, false when it cannot be read as UTF-8. */
function xmlOf(name: string, bytes: Uint8Array): string | null | false {
  const head = [...bytes.subarray(0, 64)];
  // UTF-16 and UTF-32: a mark at the start, or "<" beside a zero byte.
  if (
    (head[0] === 0xff && head[1] === 0xfe) ||
    (head[0] === 0xfe && head[1] === 0xff) ||
    (head[0] === 0 && head.slice(0, 4).includes(0x3c)) ||
    (head[0] === 0x3c && head[1] === 0)
  )
    return false;
  const start = head[0] === 0xef && head[1] === 0xbb && head[2] === 0xbf ? 3 : 0;
  const first = head.slice(start).find((c) => ![0x20, 0x09, 0x0a, 0x0d].includes(c));
  if (first !== 0x3c && !/\.(xml|rels|vml|svg)$/i.test(name)) return null;
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
}

function partProblems(name: string, xml: string): string[] {
  const out: string[] = [];
  const say = (what: string) => out.push(`${name}: ${what}`);
  const encoding = /^\s*<\?xml\b[^>]*?\bencoding\s*=\s*["']([^"']*)["']/.exec(xml)?.[1];
  if (encoding !== undefined && !/^(utf-8|us-ascii)$/i.test(encoding))
    say("not XML in UTF-8, so it cannot be checked");
  // The instruction of each open field; `seen` is all of the part, as programs may join it.
  const fields: string[] = [];
  let loose = "";
  const seen: string[] = [];
  const field = (instruction: string) => {
    const m = UNSAFE_FIELD.exec(instruction) ?? UNSAFE_NAME.exec(instruction);
    if (m) say(`a ${m[1]!.toUpperCase()} field`);
  };
  let instr = 0;
  let svg = 0;
  let svgStyle = 0;
  const well = readXml(xml, {
    open(el, attrs) {
      const get = (n: string) => attrs.find(([k]) => k === n)?.[1] ?? "";
      if (el === "Relationship") {
        const kind = get("Type").split("/").pop()!;
        const target = get("Target");
        const mode = get("TargetMode");
        if (UNSAFE_KIND.test(kind)) say(`a ${kind} relationship`);
        else if (mode !== "" && mode !== "Internal") {
          if (kind !== "hyperlink" || !isHttps(target))
            say(`an external ${kind || "relationship"} (only https hyperlinks are allowed)`);
        } else if (ADDRESS.test(target))
          say(`a ${kind || "relationship"} with an address outside the file`);
      } else if (el === "altChunk") say("an altChunk import");
      else if (el === "instrText") instr++;
      else if (el === "fldSimple") field(get("instr"));
      else if (el === "fldChar") {
        const type = get("fldCharType");
        if (type === "begin") {
          if (fields.length && fields.at(-1)!.trim() === "") say("a field named by another field");
          fields.push("");
        } else if (type === "end") field(fields.pop() ?? "");
      } else if (el === "svg") svg++;
      else if (el === "style" && svg) svgStyle++;
      if (svg) {
        for (const [k, v] of attrs)
          if (
            ((k === "href" || k === "src") && !v.startsWith("#") && !INLINE_IMAGE.test(v)) ||
            /url\(\s*['"]?(?!\s*['"]?#)/i.test(v)
          )
            say("a drawing that loads something");
      } else if (VML.test(el))
        for (const [k, v] of attrs)
          if (/^(src|href|althref)$/i.test(k) && ADDRESS.test(v)) say("a picture from an address");
    },
    close(el) {
      if (el === "instrText") instr--;
      else if (el === "svg") svg--;
      else if (el === "style" && svg) svgStyle--;
    },
    text(v) {
      if (svgStyle && /@import|url\(/i.test(v)) say("a drawing that loads something");
      if (!instr) return;
      seen.push(v);
      if (fields.length) fields[fields.length - 1] += v;
      else loose += v;
    },
  });
  if (!well) say("not plain XML, so it cannot be checked");
  // A field without its end, an instruction outside of any field, and the instructions as they stand side by side.
  for (const f of [...fields, loose]) field(f);
  field(seen.join(" "));
  return out;
}

/** The problems that make a `.docx` unsafe to open; empty when it is safe. */
export function templateSafetyProblems(zip: OoxmlZip): string[] {
  const problems: string[] = [];
  const names = Object.keys(zip.files).filter((n) => !zip.files[n]!.dir);
  const ct = zip.file("[Content_Types].xml")?.asText() ?? "";
  if (/macroEnabled|vbaProject/i.test(decoded(ct)))
    problems.push("[Content_Types].xml: macro-enabled content");
  for (const n of names) {
    if (/(^|[/\\])vbaProject\.bin$/i.test(n)) problems.push(`${n}: a macro project`);
    if (/(^|[/\\])activeX[/\\]/i.test(n)) problems.push(`${n}: an ActiveX control`);
    if (/(^|[/\\])embeddings[/\\]/i.test(n)) problems.push(`${n}: an embedded object`);
    const xml = xmlOf(n, zip.files[n]!.asUint8Array());
    if (xml === false) problems.push(`${n}: not XML in UTF-8, so it cannot be checked`);
    else if (xml !== null) problems.push(...partProblems(n, xml));
  }
  return [...new Set(problems)];
}
