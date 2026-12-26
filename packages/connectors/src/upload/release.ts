// `releaseUpload`: the IPB-02-44 step after the AV scan, one call per upload (PR-FBX-56, R1-D-292).
// For a file that scanned CLEAN it checks the route's allow-list, size limit and the bytes' own type,
// then applies the step its type needs and answers the bytes to store, or a refusal code
// (`UploadRelease`). It never throws for a file; only a malformed route, or a PDF check that cannot
// start its worker, throws.
import {
  assertScannedClean,
  MEDIA_FORMAT_MIME,
  UPLOAD_MAIL_LIMITS,
  UPLOAD_REFUSAL_CODES,
  UPLOAD_TYPE_BY_EXTENSION,
  UPLOAD_TYPES,
  UPLOAD_ZIP_LIMITS,
  UploadRoute,
  type MediaFormat,
  type MediaPort,
  type ScanProof,
  type StoredUpload,
  type UploadInside,
  type UploadKind,
  type UploadPlace,
  type UploadRefusalReason,
  type UploadRelease,
  type UploadRouteInput,
  type UploadStep,
  type UploadType,
} from "@infrabyx/contracts/ports";
import { sha256Hex } from "@infrabyx/crypto";
import { checkHeif } from "./boxes.js";
import { checkOoxml } from "./office.js";
import { checkPdfIsolated, type PdfCheckLimits } from "./pdf-worker.js";
import { picturePlaces, recordingPlaces } from "./place.js";
import { checkRecording } from "./recording.js";
import {
  KIND_SNIFFS,
  polyglotMarkers,
  RASTER_SNIFF,
  RECORDING_SNIFF,
  sniffType,
  trailingBytes,
} from "./sniff.js";
import { checkMail, type MailPart } from "./mail.js";
import { checkText } from "./text.js";
import { DECEPTIVE, hidesZip, MARKS, openArchive, systemFile, type ZipBudget } from "./zip.js";

/** The sanitiser of SVG uploads: `sanitiseSvg` of `@infrabyx/brand` (allow-list, re-serialised). */
export type SvgSanitiser = (svg: Uint8Array) => { svg: string; removed: string[] };

/**
 * A PDF flattener: returns a new PDF without active content (for example by printing it to
 * PDF/A). Its output is checked again, and any active name left is a refusal.
 */
export type PdfFlattener = (pdf: Uint8Array) => Promise<Uint8Array>;

export interface UploadPipelineOptions {
  /** MEDIA (`SharpMedia`): raster re-encoding and SVG rasterising. */
  media: MediaPort;
  /** Needed for an SVG route that sanitises or rasterises; without it SVG is refused. */
  sanitiseSvg?: SvgSanitiser;
  /** Needed for a PDF route that flattens; without it an active PDF is refused. */
  flattenPdf?: PdfFlattener;
  /** The limits of the PDF check's worker (default 640 MiB, 10 seconds, 2 files at once). */
  pdfCheck?: PdfCheckLimits;
  /**
   * The AV scan of one file inside a ZIP or an e-mail, by the same port that scanned the upload.
   * Needed where a file has others inside: without it they are refused (`inside_not_scanned`).
   */
  scanInside?: (bytes: Uint8Array) => Promise<ScanProof>;
}

export interface UploadInput {
  bytes: Uint8Array;
  /** The type the client declared (its `Content-Type`, or the route's mapping of its extension). */
  declaredType: string;
  /** The AV scan of exactly these bytes, as `FileScanPort.scan` returned it. */
  scan: ScanProof;
  /**
   * The person was shown the place that this file names (`places` of the refusal `place_not_shown`)
   * and wants it kept. Set it only on their answer.
   */
  placeShown?: boolean;
}

const RASTER_FORMAT: Readonly<Record<string, MediaFormat>> = {
  "image/png": "png",
  "image/jpeg": "jpeg",
  "image/webp": "webp",
  "image/avif": "avif",
  // Kept in a format that every browser shows, without loss.
  "image/tiff": "png",
};

/** The legacy (OLE compound file) Office types; every other Office type is an OOXML zip. */
const LEGACY_OFFICE: ReadonlySet<string> = new Set([
  "application/msword",
  "application/vnd.ms-excel",
  "application/vnd.ms-powerpoint",
]);

const refuse = (
  reason: UploadRefusalReason,
  findings: string[] = [],
  more: Partial<
    Pick<Extract<UploadRelease, { released: false }>, "code" | "places" | "inside">
  > = {},
): UploadRelease => ({
  released: false,
  code: UPLOAD_REFUSAL_CODES[reason],
  reason,
  findings,
  places: [],
  inside: [],
  ...more,
});

/** Types under another name that mail programs write. */
const OTHER_NAMES: Readonly<Record<string, UploadType>> = {
  "image/jpg": "image/jpeg",
  "image/pjpeg": "image/jpeg",
  "audio/mp3": "audio/mpeg",
  "audio/x-wav": "audio/wav",
  "audio/x-m4a": "audio/mp4",
  "application/x-zip-compressed": "application/zip",
  "application/csv": "text/csv",
};

/** A name as Windows takes it: a dot, white space or a control character at its end is dropped. */
const trimmed = (name: string) =>
  name.replace(/[\u200e\u200f]/g, "").replace(/[.\s\p{Cc}\p{Cf}"']+$/u, "");
const extension = (name: string) =>
  /\.([\p{L}\p{N}_-]{1,32})$/u.exec(trimmed(name))?.[1]?.toLowerCase();

/** The type a file is taken to be by its name; null when the name says another one. */
function typeOfName(name: string): UploadType | null | undefined {
  const ext = extension(name);
  // Without an ending the name says nothing, and "Re: version 1.2" has none. An ending that cannot be
  // read, and a coded name that was not read, may say something to another program.
  if (ext === undefined && !/\.|=\?/.test(trimmed(name))) return undefined;
  if (ext === undefined) return null;
  if (/^\p{N}+$/u.test(ext)) return undefined;
  return Object.hasOwn(UPLOAD_TYPE_BY_EXTENSION, ext) ? UPLOAD_TYPE_BY_EXTENSION[ext]! : null;
}

/** The type of a part of an e-mail: by its names, and only without one by what the e-mail says. */
function typeOfPart(p: MailPart): UploadType | null {
  const named = p.names.map(typeOfName).filter((x) => x !== undefined);
  if (named.length) return named.every((x) => x === named[0]) ? named[0]! : null;
  if (Object.hasOwn(UPLOAD_TYPES, p.mime)) return p.mime as UploadType;
  return Object.hasOwn(OTHER_NAMES, p.mime) ? OTHER_NAMES[p.mime]! : null;
}

/**
 * Parts that ordinary e-mails carry beside their attachments: an invitation, a signature, a card with
 * an address, a moving logo. They are scanned and listed as refused, so that they are never offered as files of their own,
 * and do not refuse the e-mail.
 */
const MAIL_OWN = new Set([
  "text/calendar",
  "application/ics",
  "application/pkcs7-signature",
  "application/x-pkcs7-signature",
  "application/pgp-signature",
  "application/pgp-keys",
  "text/vcard",
  "text/x-vcard",
]);
const MAIL_OWN_NAMES = new Set([undefined, "ics", "p7s", "asc", "sig", "vcf"]);
const mailOwn = (p: MailPart) =>
  (MAIL_OWN.has(p.mime) && p.names.every((n) => MAIL_OWN_NAMES.has(extension(n)))) ||
  (p.mime === "image/gif" &&
    sniffType(p.bytes) === "gif" &&
    p.names.every((n) => [undefined, "gif"].includes(extension(n))));

/** Where a file is among the files around it, and what they may still hold together. */
interface Within {
  zips: number;
  deep: number;
  budget: ZipBudget & { pixels: number };
  /** Every file is scanned even after one was refused, because the e-mail around them may be kept. */
  scanAll: boolean;
}

/** A file inside a ZIP or an e-mail, before it is checked. */
interface Inner {
  at: number;
  name: string;
  type: UploadType | null;
  size: number;
  /** A text that the e-mail shows: scanned, and no file of its own. */
  body?: boolean;
  /** Its refusal does not refuse the e-mail. */
  own?: boolean;
  findings?: string[];
  /** What the e-mail says of it. */
  mime?: string;
  names?: string[];
  bytes: () => Uint8Array | UploadRefusalReason;
}

const PACKED_TYPES =
  /^(?:message\/(?:rfc822|global|news)|application\/(?:(?:x-)?pkcs7-mime|(?:vnd\.)?ms-(?:tnef|outlook|cab-compressed)))$/;
const PACKED_NAMES =
  /^(?:eml|msg|p7m|p7c|dat|zip|zipx|rar|7z|gz|tgz|bz2|xz|cab|tar|iso|jar|ace|arj)$/;
/** RAR, 7z, gzip, bzip2, xz, CAB, TNEF (winmail.dat), and a tar by its mark at 257. */
const PACKED = [
  "526172211a07",
  "377abcaf271c",
  "1f8b",
  "425a68",
  "fd377a585a00",
  "4d534346",
  "789f3e22",
];

/** Whether a file holds others, by its content first and then by its name and type. */
function packs(f: Inner, b: Uint8Array): boolean {
  const bytes = Buffer.from(b.buffer, b.byteOffset, b.byteLength);
  const head = bytes.toString("hex", 0, 8);
  const sniffed = sniffType(b);
  return (
    PACKED.some((m) => head.startsWith(m)) ||
    bytes.toString("latin1", 257, 262) === "ustar" ||
    // An Office file is a ZIP too; it is one when it opens as one.
    (sniffed === "zip" ? !checkOoxml(b).ok : hidesZip(b)) ||
    // An Outlook message has its files in the same kind of container as an old Word document.
    (sniffed === "ole" && bytes.includes(Buffer.from("__substg1.0_", "utf16le"))) ||
    PACKED_TYPES.test(f.mime ?? "") ||
    (f.names ?? [f.name]).some((n) => PACKED_NAMES.test(extension(n) ?? ""))
  );
}

/** Another kind of file that a program would find in these bytes. */
function hidden(b: Uint8Array): string[] {
  const out = hidesZip(b) ? ["zip"] : [];
  if (Buffer.from(b.buffer, b.byteOffset, Math.min(b.length, 1024)).includes("%PDF-"))
    out.push("pdf");
  return out;
}

/**
 * Whether a program would find another file in a picture: markup, a PDF, or the list of a ZIP. The
 * whole of the check that `releaseUpload` makes on a picture kept as evidence, for a product with an
 * upload gate of its own (PR-LDC-88). Not for a PDF, a ZIP or an Office file, which are one.
 */
export function hidesFile(bytes: Uint8Array): boolean {
  return polyglotMarkers(bytes).length > 0 || hidden(bytes).length > 0;
}

const stored = (bytes: Uint8Array, mime: string): StoredUpload => ({
  bytes,
  mime,
  sha256: sha256Hex(bytes),
});

/** Why a scan does not release these bytes; null when it does. */
function scanned(scan: ScanProof, sha256: string): UploadRefusalReason | null {
  try {
    assertScannedClean(scan, sha256, "UPLOAD");
    return null;
  } catch (e) {
    const reason = (e as { meta?: { reason?: string } }).meta?.reason;
    return reason === "hash_mismatch" ? "scan_of_other_bytes" : "not_scanned_clean";
  }
}

/** The pipeline for one set of ports; `release` is called on every upload of every route. */
export class UploadPipeline {
  constructor(private readonly o: UploadPipelineOptions) {}

  async release(input: UploadInput, routeInput: UploadRouteInput): Promise<UploadRelease> {
    const route = UploadRoute.parse(routeInput);
    const budget = {
      entries: route.zip?.maxEntries ?? UPLOAD_ZIP_LIMITS.maxEntries.default,
      left: route.zip?.maxUnpackedBytes ?? UPLOAD_ZIP_LIMITS.maxUnpackedBytes.default,
      pixels: UPLOAD_ZIP_LIMITS.maxPixels,
    };
    return this.check(input, route, { zips: 0, deep: 0, budget, scanAll: false });
  }

  /**
   * Checks the files inside a ZIP or an e-mail, each as a file of its own that is kept as it is: a
   * step that would change one (a PDF flattened, an SVG sanitised) refuses it instead.
   */
  private async insideOf(
    files: Inner[],
    accept: readonly UploadType[],
    route: UploadRoute,
    within: Within,
    report: boolean,
  ): Promise<{ inside: UploadInside[]; places: UploadPlace[]; failed: UploadRelease | null }> {
    const inside: UploadInside[] = [];
    const places: UploadPlace[] = [];
    const inner: UploadRoute = {
      ...route,
      accept: [...accept],
      raster: { keepOriginalAsEvidence: true },
      svg: { ...route.svg, mode: "refuse" },
      pdf: { ...route.pdf, onActive: "refuse" },
    };
    let failed: UploadRelease | null = null;
    for (const f of files) {
      const entry: UploadInside = {
        at: [f.at],
        name: f.name,
        mime: f.type,
        bytes: f.size,
        sha256: "",
        refused: null,
        findings: [],
      };
      let r: UploadRelease;
      let seen = false;
      const bytes = f.size > route.maxBytes ? "too_large" : f.bytes();
      if (typeof bytes === "string") r = refuse(bytes);
      else {
        entry.bytes = bytes.length;
        entry.sha256 = sha256Hex(bytes);
        if (!this.o.scanInside) r = refuse("inside_not_scanned");
        else {
          let scan: ScanProof | null = null;
          try {
            scan = await this.o.scanInside(bytes);
          } catch {
            // A scanner that does not answer has scanned nothing.
          }
          const unscanned = scan && scanned(scan, entry.sha256);
          seen = scan !== null && !unscanned;
          if (!scan || unscanned === "scan_of_other_bytes") r = refuse("inside_not_scanned");
          else if (unscanned) r = refuse(unscanned);
          else if (f.body) {
            if (!packs(f, bytes)) continue;
            r = refuse("inside_not_scanned");
          } else if (within.zips && systemFile(f.name, bytes)) {
            entry.mime = null;
            entry.findings = ["system_file", ...(f.findings ?? [])];
            inside.push(entry);
            continue;
          } else if (f.type)
            r = await this.check(
              { bytes, declaredType: f.type, scan, placeShown: true },
              inner,
              within,
            );
          else r = refuse("unsupported_type");
        }
      }
      entry.findings = [...r.findings, ...(f.findings ?? [])];
      const deeper = r.inside ?? [];
      inside.push(entry, ...deeper.map((x) => ({ ...x, at: [f.at, ...x.at] })));
      places.push(...(r.places ?? []).map((p) => ({ ...p, at: [f.at, ...p.at] })));
      if (r.released) continue;
      entry.refused = r.reason;
      const more = report || within.scanAll;
      // Malware is never reported and kept, nor is a file with others in it that nobody scanned. Where
      // the reason is `inside_refused`, it was opened, and every file in it has been scanned.
      let { code } = r;
      const unopened =
        !seen || (r.reason !== "inside_refused" && typeof bytes !== "string" && packs(f, bytes));
      if (code !== "IPB-SEC-011" && (more || f.own) && unopened) {
        code = "IPB-SEC-011";
        entry.refused = "inside_not_scanned";
      }
      const whole = () => refuse("inside_refused", r.findings, { code, inside });
      if (code === "IPB-SEC-011") return { inside, places, failed: whole() };
      if (report || f.own) continue;
      if (!more) return { inside, places, failed: whole() };
      failed ??= whole();
    }
    return { inside, places, failed };
  }

  private async check(
    input: UploadInput,
    route: UploadRoute,
    within: Within,
  ): Promise<UploadRelease> {
    const { bytes, declaredType } = input;
    const originalSha256 = sha256Hex(bytes);
    // 1. Only a CLEAN scan of exactly these bytes releases (IPB-02-44; `assertScannedClean`).
    const unscanned = scanned(input.scan, originalSha256);
    if (unscanned) return refuse(unscanned);
    // 2. The route's allow-list and size limit.
    if (!(route.accept as readonly string[]).includes(declaredType))
      return refuse("type_not_allowed");
    if (bytes.length > route.maxBytes) return refuse("too_large");
    const kind: UploadKind = UPLOAD_TYPES[declaredType as UploadType];
    // 3. The bytes' own type agrees with the declared one.
    const sniffed = sniffType(bytes);
    if (!KIND_SNIFFS[kind].includes(sniffed)) return refuse("type_mismatch", [sniffed]);
    const done = (
      record: StoredUpload,
      steps: UploadStep[],
      findings: string[] = [],
      viewing: StoredUpload | null = null,
      places: UploadPlace[] = [],
      inside: UploadInside[] = [],
    ): UploadRelease => ({
      released: true,
      kind,
      record,
      viewing,
      originalSha256,
      steps: ["sniffed", ...steps, ...(places.length ? (["place_shown"] as const) : [])],
      findings,
      places,
      inside,
    });
    /** The file kept as it is. A place that it names is shown to the person first. */
    const keep = (
      steps: UploadStep[],
      findings: string[],
      places: UploadPlace[],
      o: { viewing?: StoredUpload; inside?: UploadInside[] } = {},
    ): UploadRelease =>
      places.length && !input.placeShown
        ? refuse("place_not_shown", findings, { places, inside: o.inside ?? [] })
        : done(stored(bytes, declaredType), steps, findings, o.viewing ?? null, places, o.inside);

    switch (kind) {
      case "raster": {
        if (RASTER_SNIFF[declaredType] !== sniffed) return refuse("type_mismatch", [sniffed]);
        // A second reading as markup (IPB-02-AT-16's PNG/HTML polyglot) is refused, never stored.
        const markers = polyglotMarkers(bytes);
        if (markers.length) return refuse("polyglot", markers);
        const findings = trailingBytes(bytes, sniffed) > 0 ? ["trailing_data"] : [];
        const places = picturePlaces(bytes);
        if (route.raster.keepOriginalAsEvidence) {
          const other = hidden(bytes);
          if (other.length) return refuse("polyglot", other);
        }
        if (sniffed === "heic") {
          // The image library has no decoder for HEIC (its patents), so no copy can be made.
          if (!checkHeif(bytes).ok) return refuse("image_unreadable");
          if (!route.raster.keepOriginalAsEvidence) return refuse("image_not_convertible");
          return keep(["kept_original_as_evidence"], [...findings, "no_viewing_copy"], places);
        }
        const format = RASTER_FORMAT[declaredType]!;
        let copy: StoredUpload;
        try {
          const probe = await this.o.media.probe(bytes, declaredType);
          if ((probe.pages ?? 1) > 1) findings.push("more_pages");
          if (within.deep) {
            // A picture inside another file gets no copy; it is only read through to its end.
            within.budget.pixels -= probe.width * probe.height;
            if (within.budget.pixels < 0) return refuse("inflation_limit");
          }
          const [r] = await this.o.media.reencode({
            bytes,
            mime: declaredType,
            widths: [within.deep ? 16 : probe.width],
            formats: [within.deep ? "png" : format],
          });
          if (!r) return refuse("image_unreadable");
          copy = stored(r.bytes, MEDIA_FORMAT_MIME[r.format]);
        } catch (e) {
          const code = (e as { code?: string }).code;
          return refuse(code === "IPB-SEC-013" ? "too_large" : "image_unreadable");
        }
        if (route.raster.keepOriginalAsEvidence)
          return within.deep
            ? keep(["kept_original_as_evidence"], findings, places)
            : keep(["reencoded", "kept_original_as_evidence"], findings, places, { viewing: copy });
        // The new picture has none of the old one's data.
        return done(copy, ["reencoded"], places.length ? [...findings, "place_removed"] : findings);
      }
      case "svg": {
        if (route.svg.mode === "refuse" || !this.o.sanitiseSvg) return refuse("svg_refused");
        let clean: { svg: string; removed: string[] };
        try {
          clean = this.o.sanitiseSvg(bytes);
        } catch {
          return refuse("svg_unreadable");
        }
        const findings = clean.removed.map((r) => r.slice(0, 64));
        if (route.svg.mode === "sanitise")
          return done(
            stored(new TextEncoder().encode(clean.svg), "image/svg+xml"),
            ["svg_sanitised"],
            findings,
          );
        try {
          const [png] = await this.o.media.rasteriseSvg(clean.svg, [route.svg.size]);
          if (!png) return refuse("svg_unreadable");
          return done(
            stored(png.bytes, "image/png"),
            ["svg_sanitised", "svg_rasterised"],
            findings,
          );
        } catch {
          return refuse("svg_unreadable", findings);
        }
      }
      case "pdf": {
        // Kept as evidence with other files: nothing may hide behind it.
        if (within.deep && hidesZip(bytes)) return refuse("polyglot", ["zip"]);
        const first = await checkPdfIsolated(bytes, this.o.pdfCheck);
        if (!first.ok) return refuse(first.reason);
        const activeOf = (c: { active: string[]; reported: string[] }) => [
          ...c.active,
          ...c.reported.filter((n) => (route.pdf.refuseAlso as readonly string[]).includes(n)),
        ];
        const active = activeOf(first);
        if (!active.length)
          return done(stored(bytes, "application/pdf"), ["pdf_checked"], first.reported);
        if (route.pdf.onActive === "refuse") return refuse("pdf_active_content", active);
        if (!this.o.flattenPdf) return refuse("pdf_flatten_unavailable", active);
        let flat: Uint8Array;
        try {
          flat = await this.o.flattenPdf(bytes);
        } catch {
          return refuse("pdf_flatten_failed", active);
        }
        // The flattener's output is checked again; anything active left is a refusal.
        const again =
          sniffType(flat) === "pdf" ? await checkPdfIsolated(flat, this.o.pdfCheck) : null;
        if (!again || !again.ok || activeOf(again).length)
          return refuse("pdf_flatten_failed", active);
        return done(stored(flat, "application/pdf"), ["pdf_checked", "pdf_flattened"], active);
      }
      case "office": {
        if (LEGACY_OFFICE.has(declaredType) !== (sniffed === "ole"))
          return refuse("type_mismatch", [sniffed]);
        if (sniffed === "ole") {
          if (!route.office.allowMacros) return refuse("office_legacy");
          return done(
            stored(bytes, declaredType),
            ["office_checked", "office_macros_allowed"],
            ["legacy_ole"],
          );
        }
        const c = checkOoxml(bytes);
        if (!c.ok) return refuse(c.reason);
        if (/macroEnabled/i.test(declaredType)) c.macros.push("macro_enabled_type");
        if (!c.macros.length) return done(stored(bytes, declaredType), ["office_checked"]);
        if (!route.office.allowMacros) return refuse("office_macros", c.macros);
        return done(
          stored(bytes, declaredType),
          ["office_checked", "office_macros_allowed"],
          c.macros,
        );
      }
      case "text": {
        const c = checkText(bytes, declaredType === "text/csv");
        if (!c.ok) return refuse(c.reason, c.findings);
        return keep(["text_checked"], c.findings, []);
      }
      case "recording": {
        if (RECORDING_SNIFF[declaredType] !== sniffed) return refuse("type_mismatch", [sniffed]);
        const c = checkRecording(bytes, sniffed as "mp3" | "wav" | "mp4");
        if (!c.ok) return refuse("recording_unreadable", c.findings);
        if (c.video && declaredType !== "video/mp4") return refuse("type_mismatch", ["video"]);
        if (!c.video && declaredType === "video/mp4") c.findings.push("sound_only");
        const markers = [...polyglotMarkers(c.rest), ...hidden(bytes)];
        if (markers.length) return refuse("polyglot", markers);
        return keep(["recording_checked"], c.findings, recordingPlaces(c.rest));
      }
      case "mail": {
        if (within.deep >= UPLOAD_MAIL_LIMITS.maxFilesDeep) return refuse("archive_too_deep");
        const c = checkMail(bytes);
        if (!c.ok) return refuse(c.reason, c.findings);
        const other = hidden(bytes);
        if (other.length) return refuse("polyglot", other);
        // Its parts count as the files of a ZIP do, so mails and ZIPs in one another share one limit.
        const { budget } = within;
        budget.entries -= c.parts.length;
        budget.left -= c.parts.reduce((n, p) => n + p.bytes.length, 0);
        if (budget.entries < 0) return refuse("archive_too_many");
        if (budget.left < 0) return refuse("inflation_limit");
        const report = route.mail?.attachments === "report";
        const r = await this.insideOf(
          // The files as a mail program counts them, and then the texts.
          [
            ...c.parts.filter((p) => p.kind === "file"),
            ...c.parts.filter((p) => p.kind === "body"),
          ].map((p, at) => ({
            at,
            name: p.name ?? "",
            type: typeOfPart(p),
            size: p.bytes.length,
            body: p.kind === "body",
            own: mailOwn(p),
            mime: p.mime,
            names: p.names,
            findings: p.names.some((n) => DECEPTIVE.test(n) || MARKS.test(n) || /[\\/:]/.test(n))
              ? ["name_unsafe"]
              : [],
            bytes: () => p.bytes,
          })),
          route.mail?.accept ?? route.accept,
          route,
          { ...within, deep: within.deep + 1, scanAll: within.scanAll || report },
          report,
        );
        if (r.failed) return r.failed;
        const some = r.inside.some((x) => x.refused) ? ["attachment_refused"] : [];
        return keep(["mail_checked"], [...c.findings, ...some], r.places, { inside: r.inside });
      }
      case "archive": {
        const most = route.zip?.maxDepth ?? UPLOAD_ZIP_LIMITS.maxDepth.default;
        if (within.zips >= most || within.deep >= UPLOAD_MAIL_LIMITS.maxFilesDeep)
          return refuse("archive_too_deep");
        const c = openArchive(bytes, within.budget);
        if (!c.ok) return refuse(c.reason, c.findings);
        const accept = (route.zip?.accept ?? route.accept).filter((t) => t !== "application/zip");
        const r = await this.insideOf(
          c.files.map((f) => ({
            at: f.index,
            name: f.name,
            type: typeOfName(f.name) ?? null,
            size: f.size,
            bytes: f.bytes,
          })),
          // A ZIP inside is opened to say that it is too deep, never refused as an unknown type.
          [...accept, "application/zip"],
          route,
          { ...within, zips: within.zips + 1, deep: within.deep + 1 },
          false,
        );
        if (r.failed) return r.failed;
        const system = r.inside.some((x) => x.findings.includes("system_file"))
          ? ["system_files"]
          : [];
        return keep(["archive_checked"], [...c.findings, ...system], r.places, {
          inside: r.inside,
        });
      }
    }
  }
}

/** One call: `new UploadPipeline(options).release(input, route)`. */
export function releaseUpload(
  input: UploadInput,
  route: UploadRouteInput,
  options: UploadPipelineOptions,
): Promise<UploadRelease> {
  return new UploadPipeline(options).release(input, route);
}
