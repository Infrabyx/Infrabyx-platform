// Files kept as evidence (EquatorCl PR-EQ-055, R1-D-638): the new kinds, a file inside a file, a
// picture's place, and a hostile file for each limit.
import { crc32, deflateRawSync, deflateSync } from "node:zlib";
import { describe, expect, it } from "vitest";
import { sha256Hex } from "@infrabyx/crypto";
import {
  EICAR,
  CORPUS_PLACE,
  corpusArchive,
  corpusBox,
  corpusExif,
  corpusHeic,
  corpusMail,
  corpusMp3,
  corpusMp4,
  corpusPngWith,
  corpusTiff,
  corpusWav,
  corpusZip,
  evidenceCorpus,
  testPng,
  uploadCorpus,
  uploadCorpusContractCases,
  type CorpusZipEntry,
} from "@infrabyx/testing";
import {
  UPLOAD_MAIL_LIMITS,
  UPLOAD_TEXT_MAX_BYTES,
  UPLOAD_TYPE_BY_EXTENSION,
  UPLOAD_TYPES,
  UPLOAD_ZIP_LIMITS,
  type ScanProof,
  type UploadRelease,
  type UploadRouteInput,
  type UploadType,
} from "@infrabyx/contracts/ports";
import sharp from "sharp";
import { SharpMedia } from "../../media/sharp.js";
import { picturePlaces, recordingPlaces } from "../place.js";
import { hidesFile, releaseUpload, type UploadPipelineOptions } from "../release.js";
import { polyglotMarkers, sniffType } from "../sniff.js";

const media = new SharpMedia();
const enc = (s: string) => new TextEncoder().encode(s);
/** Bytes without a pattern, the same in every run (xorshift). */
const randomBytes = (n: number) => {
  const words = new Uint32Array(Math.ceil(n / 4));
  let x = 0x9e3779b9;
  for (let i = 0; i < words.length; i++) {
    x ^= x << 13;
    x ^= x >>> 17;
    x ^= x << 5;
    words[i] = x;
  }
  return Buffer.from(words.buffer, 0, n);
};
const join = (...p: Uint8Array[]) => new Uint8Array(Buffer.concat(p));
const scanOf = (bytes: Uint8Array): ScanProof => ({
  verdict: Buffer.from(bytes).includes(Buffer.from(EICAR)) ? "INFECTED" : "CLEAN",
  file: { storageKey: "tenant/tnt_t/quarantine/upload", sha256: sha256Hex(bytes) },
});
const EVIDENCE: UploadRouteInput = {
  name: "case.evidence",
  accept: Object.keys(UPLOAD_TYPES) as UploadType[],
  maxBytes: 128 * 1024 * 1024,
  raster: { keepOriginalAsEvidence: true },
};
const send = (
  declaredType: UploadType,
  bytes: Uint8Array,
  route: Partial<UploadRouteInput> = {},
  o: Partial<UploadPipelineOptions> & { placeShown?: boolean } = {},
): Promise<UploadRelease> => {
  const { placeShown, ...ports } = o;
  return releaseUpload(
    {
      bytes,
      declaredType,
      scan: { ...scanOf(bytes), verdict: "CLEAN" },
      ...(placeShown ? { placeShown } : {}),
    },
    { ...EVIDENCE, ...route },
    { media, scanInside: async (b) => scanOf(b), ...ports },
  );
};
const zip = (files: CorpusZipEntry[], route: Partial<UploadRouteInput> = {}, comment = "") =>
  send("application/zip", corpusArchive(files, comment), route);
const refused = (reason: string, ...findings: string[]) =>
  expect.objectContaining({ released: false, reason, ...(findings.length ? { findings } : {}) });
const kept = (findings: string[] = []) => expect.objectContaining({ released: true, findings });
const PLACE = { ...CORPUS_PLACE, at: [] as number[] };

/**
 * One file by itself, in processor time: a check that reads a text again for each of its parts needs
 * minutes for one of these on any machine, and a busy machine makes none of them slow.
 */
async function quick(what: string, run: () => unknown): Promise<void> {
  const from = process.cpuUsage();
  await run();
  const { user, system } = process.cpuUsage(from);
  expect((user + system) / 1e6, what).toBeLessThan(8);
}

describe("PR-EQ-055 the corpus on an evidence route", () => {
  const upload = async (f: { bytes: Uint8Array; declaredType: string }) => {
    const r = await releaseUpload(
      { bytes: f.bytes, declaredType: f.declaredType, scan: scanOf(f.bytes) },
      EVIDENCE,
      { media, scanInside: async (b) => scanOf(b) },
    );
    return r.released
      ? { refused: false as const, bytes: r.record.bytes, mime: r.record.mime }
      : { refused: true as const, code: r.code };
  };
  // An SVG is no evidence here: it is changed or refused, as before.
  const accepts = EVIDENCE.accept.filter((t) => t !== "image/svg+xml");
  for (const c of uploadCorpusContractCases()) it(c.name, () => c.run({ upload, accepts }));

  it("each clean file is kept byte for byte, under its own type", async () => {
    for (const f of evidenceCorpus.clean()) {
      const r = await send(f.declaredType as UploadType, f.bytes);
      expect(r, f.name).toMatchObject({ released: true, places: [] });
      if (!r.released) continue;
      expect(r.record).toEqual({
        bytes: f.bytes,
        mime: f.declaredType,
        sha256: sha256Hex(f.bytes),
      });
    }
  });

  it("the content decides, not the name: every clean file is refused as every other type", async () => {
    const files = evidenceCorpus.clean();
    for (const f of files)
      for (const t of new Set(files.map((x) => x.declaredType))) {
        // A text is also a CSV, and an e-mail is a text.
        // A film may have no picture: it is kept, with a finding.
        if (
          t === f.declaredType ||
          (t === "video/mp4" && f.declaredType === "audio/mp4") ||
          (t.startsWith("text/") && /^(text|message)\//.test(f.declaredType))
        )
          continue;
        expect((await send(t as UploadType, f.bytes)).released, `${f.name} as ${t}`).toBe(false);
      }
  });

  it("the names of files inside are known in lower case only, and each has a type", () => {
    for (const [ext, t] of Object.entries(UPLOAD_TYPE_BY_EXTENSION)) {
      expect(ext).toMatch(/^[a-z0-9]{1,5}$/);
      expect(UPLOAD_TYPES[t]).toBeDefined();
    }
  });
});

describe("PR-EQ-055 a clean photo is not refused by chance", () => {
  it("a tag counts only where its name ends, and an SVG only where it does something", () => {
    const at = (t: string) => polyglotMarkers(join(randomless(4096), enc(t), randomless(4096)));
    for (const t of ["<svgQ onload=1", "<bodyx>", "<svg >", "<phpx", "<?phpx"])
      expect(at(t), t).toEqual([]);
    for (const [t, m] of [
      ["<svg onload=alert(1)>", "<svg"],
      ["<SVG/onload =alert(1)>", "<svg"],
      ["<svg\n><a href=x>", "<svg"],
      ["<svg><set attributeName=onclick to=x>", "<svg"],
      ["<BODY\t>", "<body"],
      ["<?php echo 1;", "<?php"],
      ["<!DOCTYPE", "<!doctype"],
    ] as const)
      expect(at(t), t).toEqual([m]);
    expect(polyglotMarkers(enc("x<script"))).toEqual(["<script"]);
    // What makes the SVG act may stand far behind it.
    expect(
      polyglotMarkers(join(enc("<svg "), randomless(20 * 1024 * 1024), enc("onload=x"))),
    ).toEqual(["<svg"]);
  });

  it("a tag that is cut by the end of a piece is still found", () => {
    const step = 16 * 1024 * 1024;
    for (const k of [-9, -3, 0, 20, 28, 31, 32]) {
      const b = randomless(step + 200);
      b.set(enc("<script>"), step + k);
      expect(polyglotMarkers(b), String(k)).toEqual(["<script"]);
    }
  });

  it("40 MB of random bytes hold no marker", () => {
    expect(polyglotMarkers(randomBytes(40 * 1024 * 1024))).toEqual([]);
  });
});
const randomless = (n: number) => new Uint8Array(n).fill(0x41);

describe("PR-LDC-88 hidesFile: another file in a picture, for a gate of the product's own", () => {
  it.each([
    ["markup", enc("<script>1</script>")],
    ["a PDF", enc("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n%%EOF")],
    ["a ZIP", corpusZip({ "setup.exe": "MZ" })],
  ])("finds %s behind a picture, as releaseUpload does", async (_, other) => {
    const bad = join(testPng(8, 8), other);
    expect(hidesFile(bad)).toBe(true);
    expect((await send("image/png", bad)).released).toBe(false);
  });

  it("answers false for a clean picture, with its place in it as well", () => {
    expect(hidesFile(testPng(8, 8))).toBe(false);
    expect(hidesFile(corpusPngWith("eXIf", corpusExif()))).toBe(false);
  });
});

describe("PR-EQ-055 a picture's place is shown before it is kept", () => {
  const withPlace = () => corpusPngWith("eXIf", corpusExif());

  it("it waits (IPB-SEC-015) with the place, and is kept unchanged once the person saw it", async () => {
    const b = withPlace();
    expect(await send("image/png", b)).toMatchObject({
      released: false,
      reason: "place_not_shown",
      code: "IPB-SEC-015",
      places: [PLACE],
    });
    const r = await send("image/png", b, {}, { placeShown: true });
    expect(r).toMatchObject({ released: true, places: [PLACE], record: { sha256: sha256Hex(b) } });
    expect(r.released && r.steps).toContain("place_shown");
    // The copy for the screen never carries it.
    expect(r.released && picturePlaces(r.viewing!.bytes)).toEqual([]);
  });

  it("where only the new picture is kept, it says that the place was taken out", async () => {
    const r = await send("image/png", withPlace(), { raster: { keepOriginalAsEvidence: false } });
    expect(r).toMatchObject({ released: true, places: [], findings: ["place_removed"] });
    expect(r.released && picturePlaces(r.record.bytes)).toEqual([]);
  });

  it("reads it from the photos an image library writes, in each format", async () => {
    const image = sharp(testPng(32, 32)).withExif({
      IFD3: {
        GPSLatitudeRef: "S",
        GPSLatitude: "12/1 30/1 0/1",
        GPSLongitudeRef: "W",
        GPSLongitude: "72/1 15/1 0/1",
      },
    });
    const south = [{ latitude: -12.5, longitude: -72.25, at: [] }];
    for (const [t, b] of [
      ["image/jpeg", await image.clone().jpeg().toBuffer()],
      ["image/webp", await image.clone().webp().toBuffer()],
      ["image/avif", await image.clone().avif().toBuffer()],
      ["image/png", await image.clone().png().toBuffer()],
    ] as const)
      expect(await send(t, new Uint8Array(b)), t).toMatchObject({
        reason: "place_not_shown",
        places: south,
      });
  });

  it("reads it from a TIFF, whose own list it is in", () => {
    expect(picturePlaces(corpusExif())).toEqual([PLACE]);
  });

  it("reads XMP, also compressed in a PNG, and the names of a place", () => {
    const xmp = (inner: string) => enc(`<x:xmpmeta><rdf:Description ${inner}/></x:xmpmeta>`);
    const latlon = xmp('exif:GPSLatitude="12,30.0N" exif:GPSLongitude="72,15.0E"');
    expect(picturePlaces(latlon)).toEqual([PLACE]);
    expect(
      picturePlaces(enc("<exif:GPSLatitude>12.5</exif:GPSLatitude><exif:GPSLongitude>72.25<")),
    ).toEqual([PLACE]);
    expect(picturePlaces(xmp('exif:GPSLatitude="somewhere"'))).toEqual([
      { latitude: null, longitude: null, at: [] },
    ]);
    const text = join(enc("XML:com.adobe.xmp\0\x01\0\0\0"), new Uint8Array(deflateSync(latlon)));
    expect(picturePlaces(corpusPngWith("iTXt", text))).toEqual([PLACE]);
    const raw = `\nexif\n  ${corpusExif().length}\n${Buffer.from(corpusExif()).toString("hex")}\n`;
    const z = join(enc("Raw profile type exif\0\0"), new Uint8Array(deflateSync(enc(raw))));
    expect(picturePlaces(corpusPngWith("zTXt", z))).toEqual([PLACE]);
    // Two places in one picture: each latitude has the longitude beside it.
    const two = (a: number, b: number) => `exif:GPSLatitude="${a}" exif:GPSLongitude="${b}"`;
    const other = { latitude: 28.5, longitude: 77.25, at: [] };
    expect(picturePlaces(xmp(`${two(12.5, 72.25)} ${two(28.5, 77.25)}`))).toEqual([PLACE, other]);
    expect(
      picturePlaces(
        xmp('GPSLongitude="72.25" GPSLatitude="12.5" GPSLatitude="28.5" GPSLongitude="77.25"'),
      ),
    ).toEqual([PLACE, other]);
    // The hemisphere in a field of its own.
    expect(
      picturePlaces(
        xmp('GPSLatitudeRef="S" GPSLatitude="12.5" GPSLongitudeRef="W" GPSLongitude="72.25"'),
      ),
    ).toEqual([{ latitude: -12.5, longitude: -72.25, at: [] }]);
    expect(
      picturePlaces(xmp('GPSLatitudeRef="N" GPSLatitude="12.5" GPSLongitude="72.25"')),
    ).toEqual([PLACE]);
    expect(picturePlaces(xmp('photoshop:City="Pune"'))).toHaveLength(1);
    expect(picturePlaces(Buffer.from('x GPSLatitude="12.5"', "utf16le"))).toHaveLength(1);
    // IPTC's own record of a city, in a JPEG.
    const iptc = (city: string) =>
      join(
        Uint8Array.of(0xff, 0xd8, 0xff, 0xed, 0, 7 + city.length, 0x1c, 2, 0x5a, 0, city.length),
        enc(city),
        Uint8Array.of(0xff, 0xd9),
      );
    expect(picturePlaces(iptc("Pune"))).toHaveLength(1);
    expect(picturePlaces(iptc(""))).toEqual([]);
    expect(picturePlaces(xmp('photoshop:City=""'))).toEqual([]);
  });

  it("a camera without a fix names no place, and damaged data does no harm", () => {
    expect(picturePlaces(testPng(16, 16))).toEqual([]);
    const unset = corpusExif();
    unset.fill(0, 80);
    expect(picturePlaces(unset)).toEqual([]);
    // Zero and zero is written where there was no fix.
    expect(picturePlaces(corpusExif(0, 0))).toEqual([{ latitude: null, longitude: null, at: [] }]);
    const beyond = corpusExif(91, 0);
    expect(picturePlaces(beyond)).toEqual([{ latitude: null, longitude: null, at: [] }]);
    for (let i = 0; i < corpusExif().length; i++) {
      expect(() => picturePlaces(corpusExif().subarray(0, i))).not.toThrow();
      const b = corpusExif();
      b[i] = 0xff;
      expect(() => picturePlaces(b)).not.toThrow();
    }
  });

  it("reads the places of recordings, and says so where it cannot", async () => {
    const at = (place: string) => corpusMp4({ video: true, place });
    // Also of the short film that a phone puts behind a photo.
    const jpeg = await sharp({
      create: { width: 8, height: 8, channels: 3, background: "#456" },
    })
      .jpeg()
      .toBuffer();
    expect(await send("image/jpeg", join(jpeg, at("+12.5000+072.2500/")))).toMatchObject({
      reason: "place_not_shown",
      places: [PLACE],
    });
    expect(await send("video/mp4", at("+12.5000+072.2500/"))).toMatchObject({
      reason: "place_not_shown",
      places: [PLACE],
    });
    expect(recordingPlaces(at("+1230+07215/"))).toEqual([PLACE]);
    expect(recordingPlaces(at("-123000.0-0721500.0+12.3/"))).toEqual([
      { latitude: -12.5, longitude: -72.25, at: [] },
    ]);
    expect(recordingPlaces(at("near the river"))).toEqual([
      { latitude: null, longitude: null, at: [] },
    ]);
    const fixed = (n: number) => Buffer.from(Int32Array.of(n * 65536).buffer).reverse();
    const loci = corpusBox(
      "loci",
      new Uint8Array(6),
      enc("home\0"),
      new Uint8Array(1),
      fixed(72.25),
      fixed(12.5),
    );
    expect(recordingPlaces(corpusMp4({ udta: loci }))).toEqual([PLACE]);
    const keys = corpusBox(
      "keys",
      enc("mdtacom.apple.quicktime.location.ISO6709"),
      enc("+12.5+072.25+010/"),
    );
    expect(recordingPlaces(corpusMp4({ udta: keys }))).toEqual([PLACE]);
    expect(recordingPlaces(corpusMp4({ udta: corpusBox("gpmd") }))).toHaveLength(1);
  });

  it("a picture inside a ZIP or an e-mail is shown with where it is", async () => {
    const png = withPlace();
    const inner = corpusZip({ "a.txt": "x", "b.png": png });
    const mail = corpusMail([{ name: "photos.zip", type: "application/zip", bytes: inner }]);
    const r = await send("message/rfc822", mail);
    expect(r).toMatchObject({
      reason: "place_not_shown",
      places: [{ ...CORPUS_PLACE, at: [0, 1] }],
    });
    expect(r.inside?.map((x) => [x.at, x.name])).toEqual([
      [[0], "photos.zip"],
      [[0, 0], "a.txt"],
      [[0, 1], "b.png"],
    ]);
    expect(await send("message/rfc822", mail, {}, { placeShown: true })).toMatchObject({
      released: true,
    });
  });
});

describe("PR-EQ-055 HEIC and TIFF", () => {
  it("a HEIC is kept as evidence without a copy for the screen, and refused where one is needed", async () => {
    const b = corpusHeic();
    expect(sniffType(b)).toBe("heic");
    expect(await send("image/heic", b)).toMatchObject({
      released: true,
      viewing: null,
      findings: ["no_viewing_copy"],
      record: { mime: "image/heic", sha256: sha256Hex(b) },
    });
    expect(await send("image/heic", b, { raster: { keepOriginalAsEvidence: false } })).toEqual(
      refused("image_not_convertible"),
    );
    expect(await send("image/heic", corpusHeic(corpusExif()))).toMatchObject({ places: [PLACE] });
    for (const bad of [
      b.subarray(0, b.length - 1),
      join(b, enc("appended")),
      join(b, corpusBox("evil")),
    ])
      expect(await send("image/heic", bad)).toEqual(refused("image_unreadable"));
    // The short film that some phones add, and a ZIP in the same place.
    expect(await send("image/heic", join(b, corpusBox("mpvd", corpusMp4())))).toEqual(
      kept(["no_viewing_copy"]),
    );
    expect(
      await send("image/heic", join(b, corpusBox("free", corpusZip({ "setup.exe": "MZ" })))),
    ).toEqual(refused("polyglot", "zip"));
    expect(await send("image/heic", join(b, corpusBox("free", enc("<script>1</script>"))))).toEqual(
      refused("polyglot", "<script"),
    );
  });

  it("a TIFF gets a PNG of its first page, and says when it has more", async () => {
    const r = await send("image/tiff", corpusTiff(3));
    expect(r).toMatchObject({
      released: true,
      findings: ["more_pages"],
      viewing: { mime: "image/png" },
    });
    expect(await send("image/tiff", corpusTiff())).toEqual(kept());
    // A page list that runs in a circle, and one that leaves the file.
    const circle = corpusTiff();
    circle.set(circle.subarray(4, 8), circle.length - 4);
    const outside = corpusTiff();
    outside.set([0xff, 0xff, 0xff, 0x7f], outside.length - 4);
    for (const b of [circle, outside])
      expect(await send("image/tiff", b)).toEqual(refused("image_unreadable"));
    const huge = corpusTiff();
    new DataView(huge.buffer).setUint16(9 + 2 + 8, 60_000, true);
    new DataView(huge.buffer).setUint16(9 + 2 + 12 + 8, 60_000, true);
    expect(await send("image/tiff", huge)).toEqual(refused("too_large"));
  });
});

describe("PR-EQ-055 text and CSV", () => {
  const text = (b: Uint8Array | string, csv = false) =>
    send(csv ? "text/csv" : "text/plain", typeof b === "string" ? enc(b) : b);

  it("reads UTF-8, UTF-16 with its mark and Windows-1252, and nothing with control characters", async () => {
    expect(await text("தமிழ், हिन्दी\r\n\tLine")).toEqual(kept());
    expect(await text(join(Uint8Array.of(0xff, 0xfe), Buffer.from("Paid ₹ 5", "utf16le")))).toEqual(
      kept(["utf_16"]),
    );
    expect(await text(Uint8Array.of(0x52, 0x73, 0x2e, 0x96, 0x35))).toEqual(kept(["windows_1252"]));
    for (const c of [0, 1, 8, 0x0b, 0x1b, 0x7f])
      expect(await text(Uint8Array.of(0x41, c, 0x42)), String(c)).toEqual(
        refused("text_unreadable"),
      );
    expect(await text(Uint8Array.of(0x41, 0x81))).toEqual(refused("text_unreadable"));
  });

  it("refuses what a browser would open as a page; markup further on is only text", async () => {
    for (const t of [
      "<html>",
      "\ufeff  <!-- x -->",
      "<?xml version='1.0'?>",
      "<?php",
      "<A href=x>",
      "<b>",
      "\n<SCRIPT\n>",
    ])
      expect(await text(t), t).toEqual(refused("polyglot", "markup"));
    // Nor what another program opens as a document of its own.
    for (const t of [
      "\n%PDF-1.7\n1 0 obj << /OpenAction 4 0 R >>",
      `${"x".repeat(1000)}%PDF-1.7`,
      "{\\rtf1\\ansi x}",
      "%!PS-Adobe",
      'ID;PX;N;E\r\nC;Y1;X1;K0;EEXEC("CALC.EXE")\r\nE\r\n',
    ])
      expect(await text(t, true), t).toEqual(refused("polyglot", "other_document"));
    expect(await text("ID;Party;Amount\r\n1;Asha;500\r\n", true)).toEqual(kept());
    expect(await text("ID;Grade\r\nB;A\r\nC;B\r\nE;C\r\n", true)).toEqual(kept());
    expect(await text("ID;Name;City\r\nB;Bina;Goa\r\n", true)).toEqual(kept());
    expect(await text("Paid.\r\n\x1a")).toEqual(kept());
    expect(await text("Paid.\x1a more")).toEqual(refused("text_unreadable"));
    for (const t of ["<asha@example.test> wrote", "a <b> c", "<body text"]) {
      const r = await text(t);
      expect(r.released, t).toBe(t !== "<body text");
    }
  });

  it("says when a cell would run as a formula", async () => {
    for (const t of ["=1+1", "a,=cmd|x", 'a,"=HYPERLINK(1)"', "a\t@SUM(1)", "a;+1+cmd", "a,-2+3"])
      expect(await text(t, true), t).toEqual(kept(["formula_cells"]));
    for (const t of ["a,-500", "a,+91 98", "a,-1,-2.5\n-5,3", "a=b,c", "-5,000"])
      expect(await text(t, true), t).toEqual(kept());
  });

  it("has a largest size of its own, and a long line takes no time", async () => {
    expect(await text(randomless(UPLOAD_TEXT_MAX_BYTES + 1))).toEqual(refused("too_large"));
    for (const x of [",+1", ",-,", ' "', "1,", "-1 "])
      await quick(x, () => text(x.repeat(3_000_000), true));
  });
});

describe("PR-EQ-055 e-mails", () => {
  const mail = (b: Uint8Array | string, route: Partial<UploadRouteInput> = {}, o = {}) =>
    send("message/rfc822", typeof b === "string" ? enc(b) : b, route, o);
  const pdfWithJs = () => ({
    name: "a.pdf",
    type: "application/pdf",
    bytes: uploadCorpus.pdfWithJs().bytes,
  });

  it("each attachment is checked by its content, also under another type or without a scanner", async () => {
    const png = { name: "photo.png", type: "application/octet-stream", bytes: testPng(8, 8) };
    const r = await mail(corpusMail([png]));
    expect(r).toMatchObject({
      released: true,
      inside: [{ at: [0], name: "photo.png", mime: "image/png", refused: null }],
    });
    expect(await mail(corpusMail([{ ...png, name: "photo.pdf" }]))).toMatchObject({
      reason: "inside_refused",
      code: "IPB-SEC-010",
      inside: [{ refused: "type_mismatch" }],
    });
    expect(await mail(corpusMail([png]), {}, { scanInside: undefined })).toMatchObject({
      code: "IPB-SEC-011",
      inside: [{ refused: "inside_not_scanned" }],
    });
    const down = async () => {
      throw new Error("the scanner is away");
    };
    expect(await mail(corpusMail([png]), {}, { scanInside: down })).toMatchObject({
      code: "IPB-SEC-011",
    });
    // A scan of other bytes proves nothing about these.
    const other = async () => scanOf(enc("other"));
    // (Its code is not the one of a place that waits for the person.)
    expect(await mail(corpusMail([png]), {}, { scanInside: other })).toMatchObject({
      code: "IPB-SEC-011",
      inside: [{ refused: "inside_not_scanned" }],
    });
  });

  it("a refused attachment refuses the e-mail, or is reported where the route says so; malware never is", async () => {
    const b = corpusMail([
      pdfWithJs(),
      { name: "signature.p7s", type: "application/pkcs7-signature", bytes: enc("x") },
    ]);
    expect(await mail(b)).toMatchObject({
      code: "IPB-SEC-012",
      inside: [{ refused: "pdf_active_content" }],
    });
    expect(await mail(b, { mail: { attachments: "report" } })).toMatchObject({
      released: true,
      findings: ["attachment_refused"],
      inside: [{ refused: "pdf_active_content" }, { refused: "unsupported_type", mime: null }],
    });
    const bad = corpusMail([{ name: "a.txt", type: "text/plain", bytes: EICAR }]);
    expect(await mail(bad, { mail: { attachments: "report" } })).toMatchObject({
      code: "IPB-SEC-011",
    });
  });

  it("a forwarded e-mail is a file of its own, down to a limit", async () => {
    const wrap = (b: Uint8Array) =>
      corpusMail([{ name: "fw.eml", type: "message/rfc822", bytes: b }]);
    let b = corpusMail([pdfWithJs()]);
    expect(await mail(wrap(b))).toMatchObject({ code: "IPB-SEC-012" });
    b = corpusMail();
    for (let i = 1; i < UPLOAD_MAIL_LIMITS.maxFilesDeep; i++) b = wrap(b);
    expect((await mail(b)).released).toBe(true);
    expect(await mail(wrap(b))).toMatchObject({ code: "IPB-SEC-013" });
  });

  it("is refused past each limit, and when it is no e-mail", async () => {
    const start = "From: a@example.test\r\nTo: b@example.test\r\n";
    expect((await mail(`${start}\r\nHello`)).released).toBe(true);
    for (const [what, b] of [
      ["no header", "Hello\r\n\r\nWorld"],
      ["one header", "Subject: x\r\n\r\nWorld"],
      ["a page first", `<html>\r\n${start}\r\n`],
      ["a zero byte", `${start}\r\na\0b`],
      ["a long line", `${start}\r\n${"a".repeat(UPLOAD_MAIL_LIMITS.maxLineBytes + 1)}`],
      [
        "long headers",
        `${start}${"X-A: b\r\n".repeat(UPLOAD_MAIL_LIMITS.maxHeaderBytes / 8)}\r\nHello`,
      ],
      [
        "many parts",
        `${start}Content-Type: multipart/mixed; boundary=b\r\n\r\n${"--b\r\n\r\nx\r\n".repeat(UPLOAD_MAIL_LIMITS.maxParts + 1)}--b--`,
      ],
      [
        "many parts in several lists",
        `${start}Content-Type: multipart/mixed; boundary=b\r\n\r\n${`--b\r\nContent-Type: multipart/mixed; boundary=c\r\n\r\n${"--c\r\n\r\nx\r\n".repeat(100)}--c--\r\n`.repeat(3)}--b--`,
      ],
      [
        "deep parts",
        `${start}${Array.from({ length: UPLOAD_MAIL_LIMITS.maxNesting + 2 }, (_, i) => `Content-Type: multipart/mixed; boundary=b${i}\r\n\r\n--b${i}\r\n`).join("")}\r\nx`,
      ],
    ] as const)
      expect(await mail(b, { zip: { maxEntries: 1000 } }), what).toEqual(
        refused("mail_unreadable"),
      );
    expect(await mail(randomless(UPLOAD_TEXT_MAX_BYTES + 1))).toEqual(refused("too_large"));
  });
});

describe("PR-EQ-055 e-mails: every part is a file that somebody could save", () => {
  const HEAD = "From: a@example.test\r\nTo: b@example.test\r\n";
  const b64 = (b: Uint8Array | string) => Buffer.from(b).toString("base64");
  const at = (raw: string, route: Partial<UploadRouteInput> = {}) =>
    send("message/rfc822", enc(HEAD + raw), route);
  const report = { mail: { attachments: "report" as const } };
  const OUTLOOK = Buffer.concat([
    Buffer.from("d0cf11e0a1b11ae1", "hex"),
    Buffer.from("__substg1.0_", "utf16le"),
  ]).toString("latin1");
  const mixed = (...parts: string[]) =>
    `Content-Type: multipart/mixed; boundary="b"\r\n\r\n${parts.map((p) => `--b\r\n${p}\r\n`).join("")}--b--\r\n`;

  it("scans each part, also a text that names a file, a text without a name, and one marked as shown", async () => {
    for (const part of [
      `Content-Type: text/plain; name="setup.exe"\r\nContent-Disposition: inline; filename="setup.exe"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(EICAR)}`,
      `Content-Type: text/html; name="invoice.html"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(EICAR)}`,
      `Content-Type: text/plain\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(EICAR)}`,
      `Content-Type: text/html\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n${Buffer.from(EICAR).toString().replace("EICAR", "EI=\r\nC=41R")}`,
      `Content-Type: text/calendar; name="a.txt"; charset=utf-16le\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(EICAR)}`,
    ])
      for (const raw of [part, mixed("\r\nHello", part)])
        for (const route of [{}, report])
          expect(await at(raw, route), raw).toMatchObject({ code: "IPB-SEC-011" });
    // The SHA-256 is the one of the file that a mail program saves.
    const bytes = join(Uint8Array.of(0xff, 0xfe), Buffer.from("Paid", "utf16le"));
    expect(
      await at(
        mixed(
          `Content-Type: text/plain; name="a.txt"\r\nContent-Transfer-Encoding: base64\r\n\r\n${b64(bytes)}`,
        ),
      ),
    ).toMatchObject({ released: true, inside: [{ sha256: sha256Hex(bytes) }] });
  });

  it("a name decides before the sender's type, and two names must agree", async () => {
    const part = (names: string, body = "x", type = "text/plain") =>
      mixed(`Content-Type: ${type}\r\nContent-Disposition: attachment; ${names}\r\n\r\n${body}`);
    for (const names of [
      'filename="run.bat"',
      'filename="page.html"',
      'filename="a.exe "',
      'filename="a.js."',
      'filename="a\u200e.exe"',
      "filename*=utf-8''run%2Ebat",
      'filename*0="run."; filename*1="bat"',
      "filename=\"a.txt\"; filename*=utf-8''run.bat",
      `filename="=?utf-8?B?${b64("run.bat")}?="`,
      'filename="=?utf-8?Q?run=2Ebat?="',
      'filename="=?utf-8?Q?my run=2Ebat?="',
      'filename="=?x-none?X?run=2Ebat?="',
      "filename*=utf-8''run.bat%09",
      "filename*=utf-8''run.bat%C2%A0",
      "filename*=utf-8''run.bat%22",
      'filename="a.{3050F4D8-98B5-11CF-BB82-00AA00BDCE0B}"',
      'filename="run.bat(.txt)"',
      "filename=run.bat(.txt)",
      "filename=run.bat(x.txt",
    ])
      expect(await at(part(names)), names).toMatchObject({
        code: "IPB-SEC-014",
        inside: [{ refused: "unsupported_type" }],
      });
    expect(await at(part("filename*=utf-8''a.txt%09"))).toMatchObject({
      inside: [{ refused: null, mime: "text/plain" }],
    });
    for (const name of ["note(1).txt", '"note (1).txt"', "note(1.txt"])
      expect(await at(part(`filename=${name}`)), name).toMatchObject({
        released: true,
        inside: [{ name: name.replaceAll('"', ""), mime: "text/plain", findings: [] }],
      });
    // The two headers name two files: programs differ in which one they save.
    const two = `Content-Type: text/plain; name="run.bat"\r\nContent-Disposition: attachment; filename="a.txt"\r\n\r\nx`;
    expect(await at(mixed(two))).toMatchObject({ code: "IPB-SEC-014" });
    // Without an ending, the sender's type counts, and the content must be of it.
    expect(await at(part('filename="Re: version 1.2"'))).toMatchObject({
      released: true,
      inside: [{ mime: "text/plain", findings: ["name_unsafe"] }],
    });
    expect(await at(part('filename="scan"', "x", "application/x-zip-compressed"))).toMatchObject({
      inside: [{ mime: "application/zip", refused: "type_mismatch" }],
    });
    expect(await at(part('filename="../../etc/cron.txt"'))).toMatchObject({
      released: true,
      inside: [{ findings: ["name_unsafe"] }],
    });
    expect(await at(part('filename="a.txt"'), { mail: { accept: ["image/png"] } })).toMatchObject({
      inside: [{ refused: "type_not_allowed" }],
    });
  });

  it("refuses what two programs could take apart in two ways", async () => {
    const inner = "Content-Type: text/plain\r\n\r\nx";
    for (const [why, raw] of [
      ["parts", `Content-Type: multipart/mixed\r\n\r\n--b\r\n${inner}\r\n--b--`],
      ["parts", 'Content-Type: multipart/mixed; boundary="b"\r\n\r\nno part'],
      ["parts", `${mixed(inner)}--b\r\n${inner}`],
      ["parts", `${mixed(inner)}Content-Type: text/plain; name=a.exe\r\n\r\nx`],
      ["parts", mixed(inner).replace("\r\n\r\n--b", `\r\n\r\n${inner}\r\n--b`)],
      ["parts", mixed("\r\nx\r--b\r\ny")],
      ["encoding", "Content-Transfer-Encoding: x-uuencode\r\n\r\nx"],
      ["encoding", "Content-Transfer-Encoding: base64\r\n\r\neA==eA=="],
      ["encoding", "Content-Transfer-Encoding: base64\r\n\r\ne-A"],
      [
        "encoding",
        mixed(inner).replace("\r\n\r\n", "\r\nContent-Transfer-Encoding: base64\r\n\r\n"),
      ],
      ["encoded_file", "\r\nHello\r\nbegin 644 a.exe\r\n#0V%T\r\n`\r\nend"],
      ["encoded_file", "\r\n=ybegin line=128 size=1 name=a.exe\r\nx"],
      ["headers", "Content-Type: text/plain\r\nContent-Type: text/html\r\n\r\nx"],
      ["headers", 'Content-Disposition: attachment; filename="a.txt"; filename="b.exe"\r\n\r\nx'],
      ["headers", 'Content-Type: text/plain; name="a\r\n\r\nx'],
      ["headers", "X-A: b\rContent-Type: text/html\r\n\r\nx"],
      ["headers", "Content-Disposition: attachment filename=a.exe\r\n\r\nx"],
      ["headers", "Content-Disposition: attachment; filename*1=run.bat\r\n\r\nx"],
      ["headers", "Content-Disposition: attachment; filename*0=a.; filename*2=bat\r\n\r\nx"],
      ["encoding", "Content-Transfer-Encoding: base64 (x)\r\n\r\neA=="],
      ["encoding", "Content-Transfer-Encoding: base64\r\n\r\neAbbc"],
      ["encoded_file", "\r\nbegin-base64 644 a.exe\r\neA==\r\n===="],
      ["encoded_file", "\r\nbegin 100644 a.exe\r\n#0V%T\r\n`\r\nend"],
      [
        "encoded_file",
        "Content-Transfer-Encoding: quoted-printable\r\n\r\nbegin 644 a.exe\r\n#0V%T\r\n`\r\nend",
      ],
      ["outside_reference", "Content-Type: message/external-body; access-type=url\r\n\r\nx"],
      ["outside_reference", "Content-Type: message/partial; id=1\r\n\r\nx"],
    ] as const)
      expect(await at(raw), `${why}: ${raw}`).toEqual(refused("mail_unreadable", why));
    // The type or the mark of the parts, written so that one program sees parts and another a text.
    const under = (type: string, mark = "b") =>
      `Content-Type: ${type}\r\n\r\n--${mark}\r\n${inner}\r\n--${mark}--\r\n`;
    for (const type of [
      "multipart/mixed x; boundary=b",
      "multipart/mixed, boundary=b",
      "multipart/mixed\u00e9; boundary=b",
      "(x) multipart/mixed; boundary=b",
      "multipart/mixed (x); boundary=b",
      "text",
      "",
    ])
      for (const raw of [under(type), mixed(under(type.replace("=b", "=c"), "c"))])
        expect(await at(raw), type).toEqual(refused("mail_unreadable", "headers"));
    for (const [type, mark] of [
      ['multipart/mixed; boundary=" b"', "b"],
      ['multipart/mixed; boundary="b "', "b"],
      ["multipart/mixed; boundary=b(x)", "b"],
      ['multipart/mixed; boundary="a\\b"', "ab"],
      ['multipart/mixed; boundary="b"c', "bc"],
      ['multipart/mixed; boundary="b"c', "b"],
      ['multipart/mixed; boundary="a\\b"', "a\\b"],
      ['multipart/mixed; boundary="b "', "b "],
      ["multipart/mixed; boundary=b(x)", "b(x)"],
      ['multipart/mixed; boundary="b,\u00e9"', "b,\u00e9"],
      ["multipart/mixed; boundary=b; boundary*=us-ascii''c", "b"],
      ["multipart/mixed; boundary*0=b", "b"],
      ['multipart/mixed; boundary=""', ""],
    ] as const)
      expect(await at(under(type, mark)), type).toEqual(refused("mail_unreadable", "parts"));
    for (const end of ["\ry", "\x0b\r\n", "\x0c\r\n", "\x85\r\n"])
      expect(await at(mixed(`\r\nx\r\n--b${end}`)), end).toEqual(
        refused("mail_unreadable", "parts"),
      );
    // A second end of the parts, and a part of a digest, which is an e-mail without saying so.
    expect(
      await at(mixed(inner, "\r\nx").replace("\r\n--b\r\n\r\nx", "\r\n--b--\r\n\r\nx")),
    ).toEqual(refused("mail_unreadable", "parts"));
    const digest = mixed(
      `\r\n${HEAD}${under("multipart/mixed; boundary=c", "c").replace("\r\n\r\nx", `\r\n\r\n${Buffer.from(EICAR).toString()}`)}`,
    );
    expect(await at(digest.replace("multipart/mixed", "multipart/digest"))).toMatchObject({
      code: "IPB-SEC-011",
      inside: [{ mime: "message/rfc822" }],
    });
    for (const type of [
      'multipart/mixed;\r\n\tcharset="utf-8";\r\n boundary="----=_Part (1)?.x"',
      'Multipart/Mixed; BOUNDARY="----=_Part (1)?.x"; type="text/html";',
    ])
      expect((await at(under(type, "----=_Part (1)?.x"))).released, type).toBe(true);
    // A PDF reader would open this one, and a ZIP may stand behind an e-mail.
    expect(await at("Subject: %PDF-1.7\r\n\r\nx")).toEqual(refused("polyglot", "pdf"));
    const both = join(enc(`${HEAD}\r\nHello\r\n`), corpusZip({ "a.txt": "x" }));
    expect((await send("message/rfc822", both)).released).toBe(false);
    // Ordinary text beside the parts is said, and a sentence that begins with "begin" is none.
    expect(await at(mixed(inner).replace("\r\n\r\n--b", "\r\n\r\nThis is MIME.\r\n--b"))).toEqual(
      kept(["text_before_parts"]),
    );
    expect(await at(`${mixed(inner)}Sent by the office`)).toEqual(kept(["text_after_parts"]));
    expect(await at(mixed(inner).replace("--b--", ""))).toEqual(kept(["no_end"]));
    expect(await at("\r\nbegin 100 days from now\r\nThank you")).toEqual(kept());
  });

  it("the parts that ordinary e-mails carry do not refuse them, and are never offered", async () => {
    const gif = join(enc("GIF89a"), new Uint8Array(20));
    const own = (type: string, body: string, more = "") =>
      mixed(`Content-Type: ${type}\r\n${more}\r\n${body}`);
    for (const [raw, findings] of [
      [own("text/x-amp-html", "<html amp>"), ["html_body"]],
      [own("text/calendar; method=REQUEST", "BEGIN:VCALENDAR"), ["attachment_refused"]],
      [own('application/pkcs7-signature; name="smime.p7s"', "x"), ["attachment_refused"]],
      [
        own("image/gif; name=logo.gif", b64(gif), "Content-Transfer-Encoding: base64\r\n"),
        ["attachment_refused"],
      ],
      [own("message/delivery-status", "Status: 5.0.0"), []],
      [own('text/x-vcard; name="asha.vcf"', "BEGIN:VCARD"), ["attachment_refused"]],
    ] as const)
      expect(await at(raw), raw).toEqual(kept([...findings]));
    expect(await at(own("text/calendar", "x"))).toMatchObject({
      inside: [{ refused: "unsupported_type" }],
    });
    for (const raw of [
      own('text/calendar; name="invite.exe"', "x"),
      own("image/gif; name=logo.gif", "MZ"),
      own("application/x-msdownload", "MZ"),
    ])
      expect(await at(raw), raw).toMatchObject({ code: "IPB-SEC-014" });
    // A ZIP that calls itself one of them is none.
    const calls = own(
      "application/pkcs7-signature; name=a.p7s",
      b64(corpusZip({ "a.txt": "x" })),
      "Content-Transfer-Encoding: base64\r\n",
    );
    expect(await at(calls)).toMatchObject({ code: "IPB-SEC-011" });
    const plain = `${HEAD}\r\nHello`;
    for (const b of [`\ufeff${plain}`, `From a@example.test Thu Dec 24 10:00:00 2026\r\n${plain}`])
      expect((await send("message/rfc822", enc(b))).released, b).toBe(true);
    const box = `From a Thu\n${plain}\r\n\r\nFrom b Fri\r\n${plain}`;
    expect(await send("message/rfc822", enc(box))).toEqual(refused("mail_unreadable", "several"));
  });

  it("where refused attachments are reported, every file is still scanned", async () => {
    const attach = (...files: CorpusZipEntry[]) =>
      corpusMail([{ name: "a.zip", type: "application/zip", bytes: corpusArchive(files) }]);
    const go = (b: Uint8Array, o = {}) => send("message/rfc822", b, report, o);
    const junk = { name: "junk.xyz", data: "x" };
    expect(await go(attach(junk))).toMatchObject({
      released: true,
      inside: [{ refused: "inside_refused" }, { at: [0, 0], refused: "unsupported_type" }],
    });
    // Behind a file that is refused, inside another file, or closed to the scanner.
    expect(await go(attach(junk, { name: "a.txt", data: EICAR }))).toMatchObject({
      code: "IPB-SEC-011",
    });
    const mail = attach(junk, {
      name: "in.eml",
      data: corpusMail([{ name: "a.txt", type: "text/plain", bytes: EICAR }]),
    });
    expect(await go(mail)).toMatchObject({ code: "IPB-SEC-011" });
    for (const b of [
      attach({ name: "a.txt", data: "x", flags: 1 }),
      attach({ name: "../a.txt", data: "x" }),
      attach({ name: "b.zip", data: corpusZip({ "a.txt": "x" }) }),
      corpusMail([{ name: "a.eml", type: "message/rfc822", bytes: enc("no e-mail") }]),
      // A file with others in it, under any name and type, and of a kind that nothing here opens.
      ...["photo.png", "z.jar", "a.docx", "notes.txt"].map((name) =>
        corpusMail([{ name, type: "image/png", bytes: corpusZip({ "a.txt": EICAR }) }]),
      ),
      ...[
        ["smime.p7m", "application/pkcs7-mime", "x"],
        ["winmail.dat", "application/ms-tnef", "x"],
        ["a.bin", "application/octet-stream", "Rar!\x1a\x07\x01\0"],
        ["a.bin", "application/octet-stream", `${"\0".repeat(257)}ustar\0`],
        ["a.bin", "message/rfc822", "x"],
        ["a.p7m", "application/octet-stream", "x"],
        ["a.doc", "application/msword", OUTLOOK],
      ].map(([name, type, body]) =>
        corpusMail([{ name: name!, type: type!, bytes: Buffer.from(body!, "latin1") }]),
      ),
    ])
      expect(await go(b)).toMatchObject({
        code: "IPB-SEC-011",
        inside: expect.arrayContaining([
          expect.objectContaining({ refused: "inside_not_scanned" }),
        ]) as unknown,
      });
    // Where the route takes no ZIP or e-mail as an attachment, nobody opened it.
    const only = { mail: { attachments: "report" as const, accept: ["image/png" as const] } };
    for (const b of [
      attach({ name: "a.txt", data: EICAR }),
      corpusMail([{ name: "a.eml", type: "message/rfc822", bytes: corpusMail() }]),
    ])
      expect(await send("message/rfc822", b, only)).toMatchObject({ code: "IPB-SEC-011" });
    // A text without a name that is a ZIP: a mail program shows it, and saves it as a file.
    const shown = `${HEAD}Content-Transfer-Encoding: base64\r\n\r\n${b64(corpusZip({ "a.txt": "x" }))}`;
    expect(await go(enc(shown))).toMatchObject({ code: "IPB-SEC-011" });
    const word = Buffer.from("d0cf11e0a1b11ae1".padEnd(200, "0"), "hex");
    expect(
      await go(corpusMail([{ name: "a.doc", type: "application/msword", bytes: word }])),
    ).toMatchObject({ released: true, inside: [{ refused: "office_legacy" }] });
    // An Office file with macros was scanned as what it is, so it is only reported.
    expect(
      await go(
        corpusMail([
          {
            name: "a.docm",
            type: "application/octet-stream",
            bytes: uploadCorpus.docxWithMacro().bytes,
          },
        ]),
      ),
    ).toMatchObject({ released: true, inside: [{ refused: "office_macros" }] });
    const png = corpusMail([{ name: "a.png", type: "image/png", bytes: testPng(8, 8) }]);
    expect(await go(png, { scanInside: async () => scanOf(enc("other")) })).toMatchObject({
      code: "IPB-SEC-011",
    });
  });
});

describe("PR-EQ-055 a small file costs little", () => {
  it("parts of e-mails, files and pictures inside count together", async () => {
    let scans = 0;
    const scanInside = async (b: Uint8Array) => {
      scans++;
      return scanOf(b);
    };
    const nest = (n: number): Uint8Array =>
      n === 0
        ? corpusMail(
            Array.from({ length: 40 }, () => ({
              name: "a.txt",
              type: "text/plain",
              bytes: enc("x"),
            })),
          )
        : corpusMail(
            Array.from({ length: 8 }, () => ({
              name: "a.eml",
              type: "message/rfc822",
              bytes: nest(n - 1),
            })),
          );
    expect(await send("message/rfc822", nest(2), {}, { scanInside })).toMatchObject({
      code: "IPB-SEC-013",
    });
    expect(scans).toBeLessThanOrEqual(201);
    const few = { zip: { maxEntries: 3 } };
    const files = (n: number) =>
      corpusMail(
        Array.from({ length: n }, () => ({ name: "a.txt", type: "text/plain", bytes: enc("x") })),
      );
    expect((await send("message/rfc822", files(2), few)).released).toBe(true);
    expect(await send("message/rfc822", files(3), few)).toEqual(refused("archive_too_many"));
    expect(await send("message/rfc822", files(2), { zip: { maxUnpackedBytes: 20 } })).toEqual(
      refused("inflation_limit"),
    );
  });

  it("a very large picture in a few bytes is read through once, without a copy", async () => {
    const large = await sharp({
      create: { width: 6000, height: 5000, channels: 3, background: "#345" },
    })
      .png()
      .toBuffer();
    const widths: number[] = [];
    const probe = media.probe.bind(media);
    const counting = {
      ...media,
      probe,
      reencode: async (r: Parameters<typeof media.reencode>[0]) => {
        widths.push(...r.widths);
        return media.reencode({ ...r, widths: [16] });
      },
      rasteriseSvg: media.rasteriseSvg.bind(media),
    } as unknown as SharpMedia;
    const many = corpusArchive(
      Array.from({ length: 2 }, (_, i) => ({
        name: `${i}.png`,
        data: new Uint8Array(large),
        method: 0,
      })),
    );
    expect((await send("application/zip", many, {}, { media: counting })).released).toBe(true);
    expect(widths).toEqual([16, 16]);
    // Together they may not hold more pixels than the limit.
    const said = {
      ...counting,
      probe: async (...a: Parameters<typeof probe>) => ({
        ...(await probe(...a)),
        width: 50_000,
        height: UPLOAD_ZIP_LIMITS.maxPixels / 50_000,
      }),
    } as unknown as SharpMedia;
    expect(await send("application/zip", many, {}, { media: said })).toMatchObject({
      code: "IPB-SEC-013",
      inside: [{ refused: null }, { refused: "inflation_limit" }],
    });
  });

  it("many short header lines take no time, and there is a limit to them", async () => {
    const lines = (n: number) => enc(`From: a\r\nTo: b\r\n${"a:\n".repeat(n)}\r\nx`);
    const most = UPLOAD_MAIL_LIMITS.maxHeaderLines - 2;
    expect((await send("message/rfc822", lines(most))).released).toBe(true);
    expect(await send("message/rfc822", lines(most + 1))).toEqual(
      refused("mail_unreadable", "headers"),
    );
    const started = Date.now();
    expect((await send("message/rfc822", lines(80_000))).released).toBe(false);
    expect(Date.now() - started).toBeLessThan(1000);
    // Over all parts together.
    const part = `--b\r\n${"a:\n".repeat(1500)}\r\nx\r\n`;
    const all = `From: a\r\nTo: b\r\nContent-Type: multipart/mixed; boundary=b\r\n\r\n`;
    expect((await send("message/rfc822", enc(`${all}${part.repeat(6)}--b--`))).released).toBe(true);
    expect(await send("message/rfc822", enc(`${all}${part.repeat(7)}--b--`))).toEqual(
      refused("mail_unreadable", "headers"),
    );
  });

  it("no text, name or tag makes a check slow", { timeout: 120_000 }, async () => {
    const mail = (what: string, raw: string) =>
      quick(what, () => send("message/rfc822", enc(`From: a@b\nTo: c@d\n${raw}`)));
    await quick("svg", () => polyglotMarkers(enc(`<svg ${"on".repeat(2_000_000)}`)));
    for (const x of ["\n", "\r\n", "begin ", "begin 644 a\n", "--b\n", "--b", "From ", "=\n", "=2"])
      for (const head of [
        `Content-Type: multipart/mixed; boundary=b\n\n`,
        `Content-Transfer-Encoding: quoted-printable\n\n`,
        `\n`,
      ])
        await mail(JSON.stringify(head + x), head + x.repeat(1_000_000 / x.length));
    const words = "=?u?q?".repeat(30_000);
    await mail("words", `X: ${words}\n\nx`);
    await mail("name", `Content-Disposition: attachment; filename="${words}"\n\nx`);
    await quick("csv", () => send("text/csv", enc(`ID;${"\nC".repeat(2_000_000)}`)));
    await quick("places", () =>
      picturePlaces(enc('GPSLatitude="1" GPSLongitude="1" '.repeat(50_000))),
    );
  });
});

describe("PR-EQ-055 recordings", () => {
  it("an MP3 is frames to its end, with the tags programs write", async () => {
    const id3 = join(enc("ID3\x04\0\0\0\0\0\x0a"), new Uint8Array(10));
    const v1 = join(enc("TAG"), new Uint8Array(125));
    const full = corpusMp3();
    for (const b of [
      full,
      join(id3, full),
      join(full, v1),
      join(id3, new Uint8Array(100), full, v1),
      full.subarray(0, full.length - 50),
    ])
      expect(await send("audio/mpeg", b)).toEqual(kept());
    // The words of a song, the tag of another program, and two recordings joined.
    const words = enc("LYRICSBEGINLYR00002hi000021LYRICS200");
    const ape = (t: string) =>
      join(enc(t), new Uint8Array(Uint32Array.of(2000, 32, 0, 0, 0, 0).buffer));
    for (const b of [
      join(full, words, v1),
      join(full, ape("APETAGEX"), v1),
      join(id3, full, v1, id3, full, v1),
      join(full, id3, full),
    ])
      expect(await send("audio/mpeg", b)).toEqual(kept());
    for (const [b, why] of [
      [join(full, enc("hidden"), words), "other_data"],
      [join(full, enc("LYRICSBEGINhi999999LYRICS200")), "other_data"],
      [join(full, id3, enc("hidden")), "other_data"],
      [corpusMp3(2), "frames"],
      [join(full, enc("more")), "other_data"],
      [join(full, new Uint8Array(uploadCorpus.cleanPdf().bytes)), "other_data"],
      [join(full, randomless(200), full), "other_data"],
      [join(enc("ID3\x04\0\0\x7f\x7f\x7f\x7f"), full), "tag"],
    ] as const)
      expect((await send("audio/mpeg", b)).released, why).toBe(false);
    const hidden = join(
      enc("ID3\x04\0\0\0\0\0\x20"),
      enc("<script>alert(1)</script>".padEnd(32)),
      full,
    );
    expect(await send("audio/mpeg", hidden)).toEqual(refused("polyglot", "<script"));
    const pdf = join(enc("ID3\x04\0\0\0\0\0\x20"), enc("%PDF-1.7".padEnd(32)), full);
    expect(await send("audio/mpeg", pdf)).toEqual(refused("polyglot", "pdf"));
    const object = join(enc("ID3\x04\0\0\0\0\0\x0a"), enc("GEOB123456"), full);
    expect(await send("audio/mpeg", object)).toEqual(kept(["attached_object"]));
  });

  it("a WAV is its chunks, and its length is what it says", async () => {
    const b = corpusWav();
    const chunk = (t: string, data: string) =>
      join(enc(t), new Uint8Array(Uint32Array.of(data.length).buffer), enc(data));
    expect(await send("audio/wav", corpusWav(chunk("LIST", "INFO")))).toEqual(kept());
    expect(await send("audio/wav", corpusWav(chunk("LIST", "<script>")))).toEqual(
      refused("polyglot", "<script"),
    );
    const noSound = b.slice();
    noSound.set(enc("dat2"), 36);
    const program = b.slice();
    program[20] = 0x99;
    const open = b.slice();
    open.fill(0xff, 4, 8);
    open.fill(0xff, 40, 44);
    expect(await send("audio/wav", open)).toEqual(kept(["no_length"]));
    const twice = b.slice(36);
    for (const [bad, why] of [
      [corpusWav(twice), "chunks"],
      [join(b, enc("xx")), "length"],
      [b.subarray(0, 900), "length"],
      [noSound, "no_sound"],
      [program, "format"],
    ] as const)
      expect(await send("audio/wav", bad), why).toEqual(refused("recording_unreadable", why));
  });

  it("an MP4 is its boxes, with sound and pictures of its own", async () => {
    const b = corpusMp4({ video: true });
    expect(await send("video/mp4", b)).toEqual(kept());
    expect(await send("video/mp4", corpusMp4())).toEqual(kept(["sound_only"]));
    expect(await send("audio/mp4", b)).toEqual(refused("type_mismatch", "video"));
    expect(await send("video/mp4", corpusMp4({ brand: "qt  " }))).toEqual(refused("type_mismatch"));
    for (const [bad, why] of [
      [join(b, enc("PK\x03\x04 a ZIP behind it")), "boxes"],
      [b.subarray(0, b.length - 1), "boxes"],
      [join(b, corpusBox("evil")), "other_data"],
      [join(b, corpusBox("moov")), "boxes"],
      [corpusMp4({ video: true, outside: true }), "outside_reference"],
    ] as const)
      expect(await send("video/mp4", bad), why).toEqual(refused("recording_unreadable", why));
    const packed = corpusBox("moov", corpusBox("cmov"));
    expect(await send("video/mp4", join(b.subarray(0, 24), corpusBox("mdat"), packed))).toEqual(
      refused("recording_unreadable", "boxes"),
    );
    const program = corpusZip({ "setup.exe": "MZ" });
    expect(await send("video/mp4", join(b, corpusBox("free", program)))).toEqual(
      refused("polyglot", "zip"),
    );
    const page = corpusBox("free", enc("<html><script>1</script>"));
    expect(await send("video/mp4", join(b, page))).toEqual(refused("polyglot", "<html", "<script"));
  });
});

describe("PR-EQ-055 ZIP", () => {
  const png = testPng(8, 8);

  it("names each file with its place, type and SHA-256", async () => {
    const r = await zip([
      { name: "photos/", method: 0 },
      { name: "photos/a.png", data: png },
      { name: "b.txt", data: "x", method: 0 },
    ]);
    expect(r).toMatchObject({
      released: true,
      steps: ["sniffed", "archive_checked"],
      inside: [
        { at: [1], name: "photos/a.png", mime: "image/png", sha256: sha256Hex(png), refused: null },
        { at: [2], name: "b.txt", mime: "text/plain", bytes: 1 },
      ],
    });
  });

  it("a file inside is refused as it would be on its own", async () => {
    for (const [name, data, code] of [
      ["a.pdf", uploadCorpus.pdfWithJs().bytes, "IPB-SEC-012"],
      ["a.docx", uploadCorpus.docxWithMacro().bytes, "IPB-SEC-012"],
      ["a.png", uploadCorpus.polyglotPngHtml().bytes, "IPB-SEC-010"],
      ["a.svg", uploadCorpus.cleanSvg().bytes, "IPB-SEC-012"],
      ["a.png", uploadCorpus.cleanPdf().bytes, "IPB-SEC-010"],
      ["a.txt", EICAR, "IPB-SEC-011"],
      ["a", enc("no ending"), "IPB-SEC-014"],
      ["run.bat", enc("del"), "IPB-SEC-014"],
      ["a.html", enc("<html>"), "IPB-SEC-014"],
    ] as const)
      expect(
        await zip([
          { name: "ok.txt", data: "ok" },
          { name, data },
        ]),
        name,
      ).toMatchObject({
        reason: "inside_refused",
        code,
        inside: [{ refused: null }, { at: [1], name }],
      });
    // Also when the route would change it: what is inside a ZIP stays as it is.
    const flat = { pdf: { onActive: "flatten" as const }, svg: { mode: "sanitise" as const } };
    expect(
      await zip([{ name: "a.pdf", data: uploadCorpus.pdfWithJs().bytes }], flat),
    ).toMatchObject({ code: "IPB-SEC-012" });
    expect(
      await zip([{ name: "a.png", data: png }], { zip: { accept: ["text/plain"] } }),
    ).toMatchObject({ code: "IPB-SEC-014" });
    expect(await zip([{ name: "a.png", data: png }], { maxBytes: 200 })).toMatchObject({
      released: false,
    });
  });

  it("nothing hides behind a PDF in it", async () => {
    const pdf = uploadCorpus.cleanPdf().bytes;
    expect((await zip([{ name: "a.pdf", data: pdf }])).released).toBe(true);
    expect(
      await zip([{ name: "a.pdf", data: join(pdf, corpusZip({ "x.exe": "MZ" })) }]),
    ).toMatchObject({
      inside: [{ refused: "polyglot" }],
    });
  });

  it("two programs read the same files in it", async () => {
    const a: CorpusZipEntry = { name: "a.txt", data: "a" };
    const extra = (name: string) => {
      const n = enc(name);
      return join(Uint8Array.of(0x75, 0x70, n.length + 5, 0, 1, 0, 0, 0, 0), n);
    };
    const b = { ...a, name: "b.txt" };
    for (const [why, files] of [
      ["two_directories", [{ ...a, localName: "b.txt" }]],
      ["two_directories", [{ ...a, otherCrc: 1 }]],
      ["two_directories", [{ ...a, after: "signed", otherCrc: 1 }, b]],
      ["two_directories", [{ ...a, after: "plain", otherCrc: 1 }]],
      ["two_directories", [{ ...a, after: "long", otherCrc: 1 }]],
      ["two_directories", [{ ...a, long: true, otherCrc: 1 }]],
      ["hidden_data", [{ ...a, before: enc("PK\x03\x04") }]],
      ["hidden_data", [a, { ...b, before: enc("hidden") }]],
      ["overlap", [a, { ...b, offset: 0 }]],
      ["empty", [{ name: "folder/", method: 0 }]],
      ["method", [{ ...a, method: 14 }]],
      ["folder", [{ name: "folder/", data: "x" }]],
      ["folder", [a, { name: "folder/", data: "x", size: 0 }]],
      ["size", [{ ...a, method: 0, size: 5 }]],
    ] as Array<[string, CorpusZipEntry[]]>)
      expect(await zip(files), why).toEqual(refused("archive_unreadable", why));
    expect((await zip([])).released).toBe(false);
    // What two directories say before the data and after it is compared field by field.
    const plain = corpusArchive([a, b]);
    for (const [at, what] of [
      [6, "flags"],
      [8, "method"],
      [14, "checksum"],
      [18, "packed size"],
      [22, "size"],
    ] as const) {
      const lies = plain.slice();
      lies[at]! ^= 2;
      expect(await send("application/zip", lies), what).toEqual(
        refused("archive_unreadable", "two_directories"),
      );
    }
    // Programs that stream, that write long sizes, and Java's folders.
    for (const more of [
      { after: "signed" },
      { after: "plain" },
      { after: "long" },
      { long: true },
    ] as const)
      expect(await zip([{ ...a, ...more }, { name: "folder/" }, b]), JSON.stringify(more)).toEqual(
        kept(),
      );
    // Bytes behind the end of the packed data, which no program unpacks.
    const packed = join(new Uint8Array(deflateRawSync(enc("a"))), enc("hidden"));
    expect(await zip([{ ...a, packed }])).toMatchObject({
      inside: [{ refused: "archive_unreadable" }],
    });
    expect(await zip([{ ...a, data: "aa", crc: crc32("ab") }])).toMatchObject({
      code: "IPB-SEC-010",
    });
    expect(await zip([{ ...a, size: 5 }])).toMatchObject({ released: false });
    expect(await zip([{ ...a, extra: extra("evil.txt") }])).toEqual(
      refused("archive_name", "name"),
    );
    expect(await zip([{ ...a, extra: extra("a.txt") }])).toEqual(kept());
    expect(await zip([a], {}, "a comment")).toEqual(kept(["comment"]));
  });

  it("a name stays in its folder, is what it looks like, and is there once", async () => {
    const one = (name: string, more: Partial<CorpusZipEntry> = {}) =>
      zip([{ name, data: "x", ...more }]);
    for (const name of [
      "/a.txt",
      "../a.txt",
      "a/../b.txt",
      "a/./b.txt",
      "a//b.txt",
      "C:\\a.txt",
      "a\\b.txt",
      "a.txt:x.txt",
      "a\0.txt",
      "a\u202etxt.exe.txt",
      "a\u200b.txt",
      "a /b.txt",
      `${"a".repeat(256)}.txt`,
      "a/".repeat(600) + "b.txt",
    ])
      expect(await one(name), JSON.stringify(name)).toEqual(refused("archive_name", "name"));
    // A folder may end in a dot, and a chat program puts a mark before the name.
    expect(await one("ABC Pvt. Ltd./a.txt")).toEqual(kept());
    expect(await one("\u200ephoto.txt")).toEqual(kept(["name_marks"]));
    for (const name of ["किराया\u200dनामा.txt", "a b (1).txt", "..a/b..c.txt"])
      expect((await one(name)).released, name).toBe(true);
    // A link and a device (the attributes of a Unix program).
    // Whatever program the ZIP names: the ones that unpack it do not all look.
    for (const madeBy of [0, 3, 5, 16, 19, 30])
      for (const mode of [0xa000, 0x6000, 0x1000])
        expect(await one("a.txt", { madeBy, attributes: (mode | 0o777) * 65536 })).toEqual(
          refused("archive_name", "link"),
        );
    expect((await one("a.txt", { madeBy: 3, attributes: 0x81a4 * 65536 })).released).toBe(true);
    const x = { data: "x" };
    for (const names of [
      ["a.txt", "A.TXT"],
      ["a.txt", "a.txt"],
      ["a.txt", "a.txt/b.txt"],
      ["a./b.txt", "A/b.txt"],
      ["\u200ea.txt", "a.txt"],
      ["\u00e9.txt", "e\u0301.txt"],
    ])
      expect(await zip(names.map((name) => ({ name, ...x }))), names.join()).toEqual(
        refused("archive_name", "same_name"),
      );
  });

  it("nothing encrypted, nothing above a limit, over every ZIP inside together", async () => {
    for (const flags of [1, 0x41, 0x2001])
      expect(await zip([{ name: "a.txt", data: "x", flags }])).toEqual(
        refused("archive_encrypted"),
      );
    expect(await zip([{ name: "a.txt", data: "x", method: 99 }])).toEqual(
      refused("archive_encrypted"),
    );
    const many = (n: number, p = "") =>
      Array.from({ length: n }, (_, i) => ({ name: `${p}${i}.txt`, data: "x" }));
    expect((await zip(many(200))).released).toBe(true);
    expect(await zip(many(201))).toEqual(refused("archive_too_many"));
    const inner = (files: CorpusZipEntry[]) => ({ name: "inner.zip", data: corpusArchive(files) });
    const deep = { zip: { maxDepth: 2, maxEntries: 5 } };
    expect((await zip([...many(2), inner(many(2, "b"))], deep)).released).toBe(true);
    expect(await zip([...many(2), inner(many(3, "b"))], deep)).toMatchObject({
      code: "IPB-SEC-013",
      inside: [{}, {}, { refused: "archive_too_many" }],
    });
    // One ZIP in a ZIP is too deep unless the route allows it, and a third one here.
    expect(await zip([inner(many(1))])).toMatchObject({
      code: "IPB-SEC-013",
      inside: [{ refused: "archive_too_deep" }],
    });
    expect(await zip([inner([inner(many(1))])], deep)).toMatchObject({ code: "IPB-SEC-013" });
    // Unpacked bytes: what it says, what it is, and together with the ZIP inside.
    const k = (n: number) =>
      new Uint8Array(
        randomBytes(n / 2)
          .toString("hex")
          .split("")
          .map((c) => c.charCodeAt(0)),
      );
    const small = { zip: { maxDepth: 2, maxUnpackedBytes: 5000 } };
    expect((await zip([{ name: "a.txt", data: k(4000) }], small)).released).toBe(true);
    expect(await zip([{ name: "a.txt", data: k(6000) }], small)).toEqual(
      refused("inflation_limit"),
    );
    expect(await zip([{ name: "a.txt", data: k(6000), size: 10 }], small)).toMatchObject({
      released: false,
    });
    expect(
      await zip(
        [{ name: "a.txt", data: k(2000), method: 0 }, inner([{ name: "b.txt", data: k(4000) }])],
        small,
      ),
    ).toMatchObject({ released: false });
    // A bomb: 16 MB of zeros in 16 KB.
    expect(await zip([{ name: "a.txt", data: new Uint8Array(16 * 1024 * 1024) }])).toMatchObject({
      code: "IPB-SEC-013",
    });
  });

  it("the files macOS adds are known by their content", async () => {
    const u32 = (...n: number[]) => join(...n.map((x) => Buffer.from([0, 0, x >> 8, x & 255])));
    const double = (data: Uint8Array) =>
      join(
        Uint8Array.of(0, 5, 0x16, 7, 0, 2, 0, 0),
        new Uint8Array(16),
        Uint8Array.of(0, 1),
        u32(9, 38, 4),
        data,
      );
    const view = join(u32(1), enc("Bud1"), u32(32, 8, 32), new Uint8Array(40));
    const files = [
      { name: "a.txt", data: "x" },
      { name: "__MACOSX/._a.txt", data: double(enc("info")) },
      { name: ".DS_Store", data: view },
    ];
    expect(await zip(files)).toMatchObject({
      released: true,
      findings: ["system_files"],
      inside: [{ mime: "text/plain" }, { mime: null, findings: ["system_file"] }, { mime: null }],
    });
    for (const name of ["._a.txt", ".DS_Store"])
      expect((await zip([{ name, data: "x\0y" }])).released, name).toBe(false);
    // Something behind the parts it lists, and a ZIP under such a name.
    for (const [name, data] of [
      ["._setup.exe", double(enc("infoMZ"))],
      [".DS_Store", join(view, corpusZip({ "setup.exe": "MZ" }))],
    ] as const)
      expect(await zip([{ name, data }]), name).toMatchObject({ code: "IPB-SEC-014" });
  });

  it("many long names take no time", async () => {
    const names = Array.from({ length: 1000 }, (_, i) => `${"a/".repeat(500)}${i}.txt`);
    const files = names.map((name) => ({ name, data: "x" }));
    await quick("names", () => zip(files, { zip: { maxEntries: 1000 } }));
  });
});
