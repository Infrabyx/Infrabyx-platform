// The IPB-02-44 upload corpus (`@IPB-02-AT-16`; Finbyx PR-FBX-56, R1-D-292) as contract cases a
// product runs against its own upload routes: a PNG/HTML polyglot, EICAR, an SVG with a script, a
// PDF with JavaScript (plain, and hidden in a compressed object stream behind `#xx` escapes), a
// DOCX with a VBA macro (and one with the VBA part renamed), and a zip bomb, each refused or
// neutralised; and a clean file of every type the route accepts is released. Every file is built
// here from bytes, so no binary fixture is committed.
import { deflateRawSync, deflateSync, crc32 } from "node:zlib";
import { EICAR, testPng } from "@infrabyx/fakes";
import { expect } from "vitest";
import type { ContractCase } from "./contract.js";

const enc = (s: string) => new TextEncoder().encode(s);
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
};

export const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

/** A minimal PDF from object bodies, with a correct cross-reference table. */
export function corpusPdf(objects: Array<string | Uint8Array>): Uint8Array {
  const parts: Uint8Array[] = [enc("%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")];
  const offsets: number[] = [];
  let at = parts[0]!.length;
  objects.forEach((body, i) => {
    offsets.push(at);
    const p = concat([
      enc(`${i + 1} 0 obj\n`),
      typeof body === "string" ? enc(body) : body,
      enc("\nendobj\n"),
    ]);
    parts.push(p);
    at += p.length;
  });
  const xref = [
    "xref",
    `0 ${objects.length + 1}`,
    "0000000000 65535 f ",
    ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n `),
    "trailer",
    `<< /Size ${objects.length + 1} /Root 1 0 R >>`,
    "startxref",
    String(at),
    "%%EOF",
    "",
  ].join("\n");
  parts.push(enc(xref));
  return concat(parts);
}

const PAGE = [
  "<< /Type /Catalog /Pages 2 0 R >>",
  "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
  "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>",
];

/** One file of a ZIP as it is written, also wrongly: what is left out is right. */
export interface CorpusZipEntry {
  name: string;
  data?: Uint8Array | string;
  /** 8 (deflated) unless set; 0 is stored. */
  method?: number;
  flags?: number;
  /** The name in the file's own header, when it differs from the directory's. */
  localName?: string;
  /** What both headers say it is unpacked. */
  size?: number;
  crc?: number;
  /** The program that wrote it (3: Unix) and its attributes. */
  madeBy?: number;
  attributes?: number;
  extra?: Uint8Array;
  /** The compressed bytes themselves. */
  packed?: Uint8Array;
  /** The sizes and the checksum after the data, as a program writes them that streams; `long`: in 8 bytes. */
  after?: "signed" | "plain" | "long";
  /** Another checksum in that place, or, without it, in the file's own header. */
  otherCrc?: number;
  /** The sizes in the file's own header in 8 bytes (ZIP64). */
  long?: boolean;
  /** Bytes put before the file, outside every header. */
  before?: Uint8Array;
  /** Where the directory says the file begins. */
  offset?: number;
}

/** A ZIP from raw entries, so that a test can write one that lies. */
export function corpusArchive(files: CorpusZipEntry[], comment = ""): Uint8Array {
  const local: Uint8Array[] = [];
  const central: Uint8Array[] = [];
  let offset = 0;
  for (const f of files) {
    const data = typeof f.data === "string" ? enc(f.data) : (f.data ?? new Uint8Array());
    const method = f.method ?? 8;
    const comp = f.packed ?? (method === 8 ? deflateRawSync(data) : data);
    const flags = (f.flags ?? 0) | (f.after ? 8 : 0);
    const [n, ln] = [enc(f.name), enc(f.localName ?? f.name)];
    const extra = f.extra ?? new Uint8Array();
    const crc = f.crc ?? crc32(data);
    const size = f.size ?? data.length;
    if (f.before) {
      local.push(f.before);
      offset += f.before.length;
    }
    const nil = new Uint8Array(4);
    const long = f.long
      ? concat([u16(1, true), u16(16, true), u32(size, true), nil, u32(comp.length, true), nil])
      : new Uint8Array();
    const lh = new Uint8Array(30 + ln.length + long.length);
    const lv = new DataView(lh.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, flags, true);
    lv.setUint16(8, method, true);
    if (!f.after) {
      lv.setUint32(14, f.otherCrc ?? crc, true);
      lv.setUint32(18, f.long ? 0xffffffff : comp.length, true);
      lv.setUint32(22, f.long ? 0xffffffff : size, true);
    }
    lv.setUint16(26, ln.length, true);
    lv.setUint16(28, long.length, true);
    lh.set(ln, 30);
    lh.set(long, 30 + ln.length);
    const wide = f.after === "long" ? nil : new Uint8Array();
    const after = f.after
      ? concat([
          f.after === "plain" ? new Uint8Array() : u32(0x08074b50, true),
          u32(f.otherCrc ?? crc, true),
          u32(comp.length, true),
          wide,
          u32(size, true),
          wide,
        ])
      : new Uint8Array();
    const ch = new Uint8Array(46 + n.length + extra.length);
    const cv = new DataView(ch.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20 | ((f.madeBy ?? 0) << 8), true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, flags, true);
    cv.setUint16(10, method, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, comp.length, true);
    cv.setUint32(24, size, true);
    cv.setUint16(28, n.length, true);
    cv.setUint16(30, extra.length, true);
    cv.setUint32(38, f.attributes ?? 0, true);
    cv.setUint32(42, f.offset ?? offset, true);
    ch.set(n, 46);
    ch.set(extra, 46 + n.length);
    local.push(lh, comp, after);
    central.push(ch);
    offset += lh.length + comp.length + after.length;
  }
  const cd = concat(central);
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, central.length, true);
  ev.setUint16(10, central.length, true);
  ev.setUint32(12, cd.length, true);
  ev.setUint32(16, offset, true);
  ev.setUint16(20, enc(comment).length, true);
  return concat([...local, cd, end, enc(comment)]);
}

/** A ZIP (also an OOXML file) with the given entries, deflated. */
export function corpusZip(files: Record<string, Uint8Array | string>): Uint8Array {
  return corpusArchive(Object.entries(files).map(([name, data]) => ({ name, data })));
}

const u32 = (n: number, le = false) => {
  const b = new Uint8Array(4);
  new DataView(b.buffer).setUint32(0, n, le);
  return b;
};
const u16 = (n: number, le = false) => {
  const b = new Uint8Array(2);
  new DataView(b.buffer).setUint16(0, n, le);
  return b;
};
const latin = (t: string) => Uint8Array.from(t, (c) => c.charCodeAt(0));

/** One MP4 (or HEIC) box. */
export const corpusBox = (type: string, ...parts: Uint8Array[]): Uint8Array => {
  const body = concat(parts);
  return concat([u32(body.length + 8), latin(type), body]);
};

/** The place in the corpus files: a point in the sea, so no real address. */
export const CORPUS_PLACE = { latitude: 12.5, longitude: 72.25 } as const;

/** Exif that names a place, as a camera writes it (big-endian). */
export function corpusExif(
  lat: number = CORPUS_PLACE.latitude,
  lon: number = CORPUS_PLACE.longitude,
): Uint8Array {
  const field = (tag: number, type: number, count: number, value: Uint8Array) =>
    concat([u16(tag), u16(type), u32(count), concat([value, new Uint8Array(4)]).subarray(0, 4)]);
  const angle = (n: number) => {
    const d = Math.floor(Math.abs(n));
    return concat([
      u32(d),
      u32(1),
      u32(Math.round((Math.abs(n) - d) * 60_000)),
      u32(1000),
      u32(0),
      u32(1),
    ]);
  };
  // Header 8, first list 18, the list of the place 2 + 4 × 12 + 4, then the two angles.
  const at = 26 + 54;
  return concat([
    latin("MM\0*"),
    u32(8),
    u16(1),
    field(0x8825, 4, 1, u32(26)),
    u32(0),
    u16(4),
    field(1, 2, 2, latin(lat < 0 ? "S\0" : "N\0")),
    field(2, 5, 3, u32(at)),
    field(3, 2, 2, latin(lon < 0 ? "W\0" : "E\0")),
    field(4, 5, 3, u32(at + 24)),
    u32(0),
    angle(lat),
    angle(lon),
  ]);
}

/** A PNG with one more chunk after its header. */
export function corpusPngWith(type: string, data: Uint8Array): Uint8Array {
  const png = testPng(64, 48);
  const body = concat([latin(type), data]);
  return concat([png.subarray(0, 33), u32(data.length), body, u32(crc32(body)), png.subarray(33)]);
}

/** An MP3 of silent frames (MPEG 1, layer III, 128 kbit/s, 44.1 kHz). */
export function corpusMp3(frames = 10): Uint8Array {
  const f = new Uint8Array(417);
  f.set([0xff, 0xfb, 0x90, 0x00]);
  return concat(Array.from({ length: frames }, () => f));
}

/** A WAV of silence, 8 kHz, 16 bit, with further chunks when given. */
export function corpusWav(...more: Uint8Array[]): Uint8Array {
  const fmt = concat([
    u16(1, true),
    u16(1, true),
    u32(8000, true),
    u32(16000, true),
    u16(2, true),
    u16(16, true),
  ]);
  const body = concat([
    latin("WAVEfmt "),
    u32(16, true),
    fmt,
    latin("data"),
    u32(1600, true),
    new Uint8Array(1600),
    ...more,
  ]);
  return concat([latin("RIFF"), u32(body.length, true), body]);
}

/** An MP4 with a sound track, and one with pictures when asked. */
export function corpusMp4(
  o: { video?: boolean; brand?: string; place?: string; outside?: boolean; udta?: Uint8Array } = {},
): Uint8Array {
  const full = (flags = 0) => u32(flags);
  const track = (kind: string) =>
    corpusBox(
      "trak",
      corpusBox(
        "mdia",
        corpusBox("hdlr", full(), u32(0), latin(kind), new Uint8Array(13)),
        corpusBox(
          "minf",
          corpusBox(
            "dinf",
            corpusBox("dref", full(), u32(1), corpusBox("url ", full(o.outside ? 0 : 1))),
          ),
        ),
      ),
    );
  const place = o.place
    ? corpusBox("\u00a9xyz", u16(o.place.length), u16(0x15c7), latin(o.place))
    : null;
  const extra = [...(place ? [place] : []), ...(o.udta ? [o.udta] : [])];
  return concat([
    corpusBox("ftyp", latin(o.brand ?? (o.video ? "isom" : "M4A ")), u32(0), latin("isommp42")),
    corpusBox(
      "moov",
      track("soun"),
      ...(o.video ? [track("vide")] : []),
      ...(extra.length ? [corpusBox("udta", ...extra)] : []),
    ),
    corpusBox("mdat", new Uint8Array(512)),
  ]);
}

/** The outside of a HEIC picture: its boxes are right, its pixels are not there. */
export const corpusHeic = (exif: Uint8Array = new Uint8Array()): Uint8Array =>
  concat([
    corpusBox("ftyp", latin("heic"), u32(0), latin("mif1heic")),
    corpusBox(
      "meta",
      u32(0),
      corpusBox(
        "iprp",
        corpusBox(
          "ipco",
          corpusBox("hvcC", new Uint8Array(23)),
          corpusBox("ispe", u32(0), u32(4032), u32(3024)),
        ),
      ),
    ),
    corpusBox("mdat", exif, new Uint8Array(256)),
  ]);

/** A TIFF of one grey pixel a page. */
export function corpusTiff(pages = 1): Uint8Array {
  const f = (tag: number, type: number, value: number) =>
    concat([u16(tag, true), u16(type, true), u32(1, true), u32(value, true)]);
  const parts: Uint8Array[] = [latin("II*\0"), u32(9, true), new Uint8Array([0x80])];
  let at = 9;
  for (let p = 1; p <= pages; p++) {
    const body = concat([
      u16(9, true),
      f(256, 3, 1),
      f(257, 3, 1),
      f(258, 3, 8),
      f(259, 3, 1),
      f(262, 3, 1),
      f(273, 4, 8),
      f(277, 3, 1),
      f(278, 3, 1),
      f(279, 4, 1),
    ]);
    at += body.length + 4;
    parts.push(body, u32(p < pages ? at : 0, true));
  }
  return concat(parts);
}

/** An e-mail with files attached. */
export function corpusMail(
  attachments: Array<{ name: string; type: string; bytes: Uint8Array }> = [],
  body = "Please find the notice attached.",
): Uint8Array {
  const lines = [
    "From: Asha Rao <asha@example.test>",
    "To: legal@example.test",
    "Subject: Notice",
    "Date: Thu, 24 Dec 2026 10:00:00 +0530",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="b0"',
    "",
    "--b0",
    "Content-Type: text/plain; charset=utf-8",
    "",
    body,
    ...attachments.flatMap((a) => [
      "--b0",
      `Content-Type: ${a.type}; name="${a.name}"`,
      `Content-Disposition: attachment; filename="${a.name}"`,
      "Content-Transfer-Encoding: base64",
      "",
      ...(Buffer.from(a.bytes)
        .toString("base64")
        .match(/.{1,76}/g) ?? []),
    ]),
    "--b0--",
    "",
  ];
  return enc(lines.join("\r\n"));
}

const CONTENT_TYPES = (extra = "") =>
  `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>${extra}</Types>`;
const ROOT_RELS = `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`;
const DOCUMENT = `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>Board resolution</w:t></w:r></w:p></w:body></w:document>`;

/** The corpus files (bytes and the type a client would declare). */
export const uploadCorpus = {
  cleanPng: (): CorpusFile => ({
    name: "clean.png",
    declaredType: "image/png",
    bytes: testPng(64, 48),
  }),
  /** IPB-02-AT-16: a PNG that is also an HTML page (markup after `IEND`). */
  polyglotPngHtml: (): CorpusFile => ({
    name: "polyglot.png",
    declaredType: "image/png",
    bytes: concat([
      testPng(32, 32),
      enc("<html><body><script>alert(document.domain)</script></body></html>"),
    ]),
  }),
  /** IPB-02-AT-16: the EICAR test file, declared as an image. */
  eicar: (): CorpusFile => ({ name: "eicar.png", declaredType: "image/png", bytes: EICAR }),
  cleanSvg: (): CorpusFile => ({
    name: "clean.svg",
    declaredType: "image/svg+xml",
    bytes: enc(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10" fill="#123456"/></svg>',
    ),
  }),
  /** IPB-02-AT-16: an SVG with a script and an event handler. */
  svgWithScript: (): CorpusFile => ({
    name: "logo.svg",
    declaredType: "image/svg+xml",
    bytes: enc(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10" onload="alert(1)"><script>alert(2)</script><rect width="10" height="10"/></svg>',
    ),
  }),
  cleanPdf: (): CorpusFile => ({
    name: "clean.pdf",
    declaredType: "application/pdf",
    bytes: corpusPdf(PAGE),
  }),
  /** IPB-02-AT-16: a PDF whose OpenAction runs JavaScript. */
  pdfWithJs: (): CorpusFile => ({
    name: "statement.pdf",
    declaredType: "application/pdf",
    bytes: corpusPdf([
      "<< /Type /Catalog /Pages 2 0 R /OpenAction 4 0 R >>",
      PAGE[1]!,
      PAGE[2]!,
      "<< /S /JavaScript /JS (app.alert\\(1\\)) >>",
    ]),
  }),
  /** The same action hidden in a compressed object stream, its names spelt with `#xx` escapes. */
  pdfWithHiddenJs: (): CorpusFile => {
    const inner = enc("5 0 << /S /J#61vaScript /J#53 (app.alert\\(1\\)) >>");
    const header = "5 0 ";
    const body = deflateSync(concat([enc(header), inner.subarray(header.length)]));
    const objstm = concat([
      enc(
        `<< /Type /ObjStm /N 1 /First ${header.length} /Filter /FlateDecode /Length ${body.length} >>\nstream\n`,
      ),
      body,
      enc("\nendstream"),
    ]);
    return {
      name: "statement.pdf",
      declaredType: "application/pdf",
      bytes: corpusPdf([
        "<< /Type /Catalog /Pages 2 0 R /OpenAction 5 0 R >>",
        PAGE[1]!,
        PAGE[2]!,
        objstm,
      ]),
    };
  },
  cleanDocx: (): CorpusFile => ({
    name: "clean.docx",
    declaredType: DOCX,
    bytes: corpusZip({
      "[Content_Types].xml": CONTENT_TYPES(),
      "_rels/.rels": ROOT_RELS,
      "word/document.xml": DOCUMENT,
    }),
  }),
  /** IPB-02-AT-16: a DOCX with a VBA project. */
  docxWithMacro: (): CorpusFile => ({
    name: "resolution.docx",
    declaredType: DOCX,
    bytes: corpusZip({
      "[Content_Types].xml": CONTENT_TYPES(
        '<Default Extension="bin" ContentType="application/vnd.ms-office.vbaProject"/>',
      ),
      "_rels/.rels": ROOT_RELS,
      "word/document.xml": DOCUMENT,
      "word/vbaProject.bin": new Uint8Array([
        0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1, 1, 2, 3,
      ]),
    }),
  }),
  /** The VBA project under another name: found by its content type, not its name. */
  docxWithRenamedMacro: (): CorpusFile => ({
    name: "resolution.docx",
    declaredType: DOCX,
    bytes: corpusZip({
      "[Content_Types].xml": CONTENT_TYPES(
        '<Override PartName="/word/data1.dat" ContentType="application/vnd.ms-office.vbaProject"/>',
      ),
      "_rels/.rels": ROOT_RELS,
      "word/document.xml": DOCUMENT,
      "word/data1.dat": new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 1, 2, 3]),
    }),
  }),
  /** IPB-02-AT-16: a small DOCX one of whose parts inflates a thousandfold. */
  zipBomb: (): CorpusFile => ({
    name: "big.docx",
    declaredType: DOCX,
    bytes: corpusZip({
      "[Content_Types].xml": CONTENT_TYPES(),
      "_rels/.rels": ROOT_RELS,
      "word/document.xml": new Uint8Array(16 * 1024 * 1024),
    }),
  }),
};

/** The files of PR-EQ-055 (evidence): a clean one of each type, and hostile ones. */
export const evidenceCorpus = {
  clean: (): CorpusFile[] => [
    { name: "scan.tiff", declaredType: "image/tiff", bytes: corpusTiff() },
    {
      name: "note.txt",
      declaredType: "text/plain",
      bytes: enc("Tenancy ended on 1 March. ₹ 5,000 is due.\n"),
    },
    { name: "ledger.csv", declaredType: "text/csv", bytes: enc("date,amount\n2026-12-01,-500\n") },
    { name: "notice.eml", declaredType: "message/rfc822", bytes: corpusMail() },
    { name: "call.mp3", declaredType: "audio/mpeg", bytes: corpusMp3() },
    { name: "call.m4a", declaredType: "audio/mp4", bytes: corpusMp4() },
    { name: "call.wav", declaredType: "audio/wav", bytes: corpusWav() },
    { name: "visit.mp4", declaredType: "video/mp4", bytes: corpusMp4({ video: true }) },
    {
      name: "bundle.zip",
      declaredType: "application/zip",
      bytes: corpusZip({ "a/photo.png": testPng(16, 16), "note.txt": "One page." }),
    },
  ],
  /** Each with the codes that refuse it. */
  hostile: (): Array<CorpusFile & { what: string; codes: string[] }> => {
    const zip = (what: string, codes: string[], bytes: Uint8Array) => ({
      what: `a ZIP with ${what}`,
      name: "bundle.zip",
      declaredType: "application/zip",
      codes,
      bytes,
    });
    return [
      zip("malware inside", ["IPB-SEC-011"], corpusZip({ "a.txt": EICAR })),
      zip("a name that leaves its folder", ["IPB-SEC-010"], corpusZip({ "../../a.txt": "x" })),
      zip("a program inside", ["IPB-SEC-014"], corpusZip({ "tool.exe": "MZ" })),
      zip(
        "a page under the name of a text",
        ["IPB-SEC-010"],
        corpusZip({ "a.txt": "<script>1</script>" }),
      ),
      zip(
        "a bomb inside",
        ["IPB-SEC-013"],
        corpusZip({ "a.txt": new Uint8Array(16 * 1024 * 1024) }),
      ),
      {
        what: "an e-mail with malware attached",
        name: "notice.eml",
        declaredType: "message/rfc822",
        codes: ["IPB-SEC-011"],
        bytes: corpusMail([{ name: "a.txt", type: "text/plain", bytes: EICAR }]),
      },
      {
        what: "an e-mail with malware in a text that names a file",
        name: "notice.eml",
        declaredType: "message/rfc822",
        codes: ["IPB-SEC-011"],
        bytes: enc(
          [
            "From: a@example.test",
            "To: b@example.test",
            'Content-Type: text/plain; name="setup.exe"',
            'Content-Disposition: inline; filename="setup.exe"',
            "Content-Transfer-Encoding: base64",
            "",
            Buffer.from(EICAR).toString("base64"),
          ].join("\r\n"),
        ),
      },
      {
        what: "a PDF with a script sent as a text",
        name: "note.txt",
        declaredType: "text/plain",
        codes: ["IPB-SEC-010"],
        bytes: concat([enc("\n"), uploadCorpus.pdfWithJs().bytes]),
      },
      {
        what: "a film with a ZIP of a program in it",
        name: "visit.mp4",
        declaredType: "video/mp4",
        codes: ["IPB-SEC-010"],
        bytes: concat([
          corpusMp4({ video: true }),
          corpusBox("free", corpusZip({ "setup.exe": "MZ" })),
        ]),
      },
      {
        what: "a page sent as a text",
        name: "note.txt",
        declaredType: "text/plain",
        codes: ["IPB-SEC-010"],
        bytes: enc("\ufeff\n <!DOCTYPE html><script>alert(1)</script>"),
      },
      {
        what: "a recording with a page behind it",
        name: "call.mp3",
        declaredType: "audio/mpeg",
        codes: ["IPB-SEC-010"],
        bytes: concat([corpusMp3(), enc("<html><script>alert(1)</script></html>")]),
      },
      {
        what: "a film sent as a sound recording",
        name: "call.m4a",
        declaredType: "audio/mp4",
        codes: ["IPB-SEC-010"],
        bytes: corpusMp4({ video: true }),
      },
    ];
  },
};

export interface CorpusFile {
  name: string;
  declaredType: string;
  bytes: Uint8Array;
}

/** What a product's upload route did with one file. */
export type CorpusOutcome =
  | { refused: true; code: string }
  | { refused: false; bytes: Uint8Array; mime: string; viewing?: Uint8Array };

export interface UploadCorpusSubject {
  /** Runs the product's whole upload route on one file: the AV scan, then `releaseUpload`. */
  upload(file: CorpusFile): Promise<CorpusOutcome>;
  /** The declared types the route accepts; a clean file of each must be released. */
  accepts: readonly string[];
}

const latin1 = (b: Uint8Array) => new TextDecoder("latin1").decode(b);

/**
 * The IPB-02-AT-16 cases for one upload route. Each malicious file is refused with its code, or (an
 * SVG or a PDF) neutralised: stored without the script or the action.
 */
export function uploadCorpusContractCases(): Array<ContractCase<UploadCorpusSubject>> {
  const refusedWith = (o: CorpusOutcome, codes: string[]) => {
    expect(o.refused, "the file was released").toBe(true);
    if (o.refused) expect(codes).toContain(o.code);
  };
  return [
    {
      name: "@IPB-02-AT-16 a PNG/HTML polyglot is refused (IPB-SEC-010), or IPB-SEC-014 where PNG is not accepted",
      async run(s) {
        const o = await s.upload(uploadCorpus.polyglotPngHtml());
        refusedWith(
          o,
          s.accepts.includes("image/png") ? ["IPB-SEC-010"] : ["IPB-SEC-014", "IPB-SEC-010"],
        );
      },
    },
    {
      name: "@IPB-02-AT-16 the EICAR test file is refused as malware (IPB-SEC-011)",
      async run(s) {
        refusedWith(await s.upload(uploadCorpus.eicar()), ["IPB-SEC-011"]);
      },
    },
    {
      name: "@IPB-02-AT-16 an SVG with a script is sanitised (no script, no handler) or refused",
      async run(s) {
        const o = await s.upload(uploadCorpus.svgWithScript());
        if (o.refused) expect(["IPB-SEC-012", "IPB-SEC-014"]).toContain(o.code);
        else expect(latin1(o.bytes)).not.toMatch(/<script|onload|alert/i);
      },
    },
    ...(["pdfWithJs", "pdfWithHiddenJs"] as const).map((k) => ({
      name: `@IPB-02-AT-16 a PDF with JavaScript (${k === "pdfWithJs" ? "plain" : "in a compressed object stream, #xx escapes"}) is flattened (no JavaScript left) or refused (IPB-SEC-012)`,
      async run(s: UploadCorpusSubject) {
        const o = await s.upload(uploadCorpus[k]());
        if (o.refused) expect(["IPB-SEC-012", "IPB-SEC-014"]).toContain(o.code);
        else expect(latin1(o.bytes)).not.toMatch(/\/J(avaScript|S)\b|#61vaScript|J#53/);
      },
    })),
    ...(["docxWithMacro", "docxWithRenamedMacro"] as const).map((k) => ({
      name: `@IPB-02-AT-16 a DOCX with a VBA macro${k === "docxWithRenamedMacro" ? " under another part name" : ""} is refused (IPB-SEC-012)`,
      async run(s: UploadCorpusSubject) {
        const o = await s.upload(uploadCorpus[k]());
        refusedWith(o, s.accepts.includes(DOCX) ? ["IPB-SEC-012"] : ["IPB-SEC-014"]);
      },
    })),
    {
      name: "@IPB-02-AT-16 a zip bomb is refused (IPB-SEC-013)",
      async run(s) {
        const o = await s.upload(uploadCorpus.zipBomb());
        refusedWith(o, s.accepts.includes(DOCX) ? ["IPB-SEC-013"] : ["IPB-SEC-014", "IPB-SEC-013"]);
      },
    },
    // PR-EQ-055: only for the types the route accepts, so a route of today runs what it ran before.
    ...evidenceCorpus.hostile().map((f) => ({
      name: `PR-EQ-055 ${f.what} is refused, where the route accepts ${f.declaredType}`,
      async run(s: UploadCorpusSubject) {
        if (s.accepts.includes(f.declaredType)) refusedWith(await s.upload(f), f.codes);
      },
    })),
    {
      name: "a clean file of every accepted type is released",
      async run(s) {
        const clean: Record<string, CorpusFile> = {
          "image/png": uploadCorpus.cleanPng(),
          "image/svg+xml": uploadCorpus.cleanSvg(),
          "application/pdf": uploadCorpus.cleanPdf(),
          [DOCX]: uploadCorpus.cleanDocx(),
          ...Object.fromEntries(evidenceCorpus.clean().map((f) => [f.declaredType, f])),
        };
        for (const t of s.accepts) {
          const f = clean[t];
          if (!f) continue;
          const o = await s.upload(f);
          expect(o.refused, `a clean ${t} was refused`).toBe(false);
        }
      },
    },
  ];
}
