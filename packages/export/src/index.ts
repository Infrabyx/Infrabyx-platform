// @infrabyx/export — tenant exports to the Ecosystem §12.1 archive standard (PL3 plan §7): export
// maps and their registry, the deterministic archive writer with the C-22 signed manifest and the
// offline verifier, export jobs and ledgered downloads, the `export-map-gate` and
// `golden-archive-diff` checks (`infrabyx-export`).
// Migration: `export/0001_init.sql`, applied by `infrabyx-migrate` when this package is installed.
export const PACKAGE_NAME = "@infrabyx/export" as const;
export * from "./archive.js";
export * from "./code-tables.js";
export * from "./csv.js";
export * from "./diff.js";
export * from "./gate.js";
export * from "./golden.js";
export * from "./maps.js";
export * from "./service.js";
export * from "./snapshot.js";
export * from "./zip.js";
export * from "./docx.js";
export {
  PDF_LANG_TAG,
  PDF_MAX_PAGES,
  needsShaping,
  toPdf,
  type PdfBlock,
  type PdfDocument,
  type PdfOptions,
  type PdfQrBlock,
  type PdfQrDocument,
} from "./pdf.js";
export {
  PDF_RUNNING_MAX,
  runningOf,
  type CoverBlock,
  type PaperOrientation,
  type PdfRunningText,
  type StatusBlock,
  type StatusTone,
} from "./paper.js";
export { QR_MAX_CHARS } from "./qr.js";
export * from "./pdf-mark.js";
export * from "./pdf-route.js";
export type { PaperFace, PaperLogo, PaperLook } from "./look.js";
export * from "./pdf-id.js";
export {
  OFFICE_DEFAULT_CREATED,
  OFFICE_DEFAULT_MAX_BYTES,
  OFFICE_MAX_BYTES_LIMIT,
  OfficeExportError,
  type OfficeProperties,
} from "./ooxml.js";
export * from "./xlsx.js";
export * from "./xlsx-read.js";
export * from "./docx-read.js";
export * from "./ods.js";
export * from "./odt.js";
export * from "./register.js";
export * from "./profiles.js";
export * from "./restricted.js";
export * from "./attachments.js";
export * from "./bundle.js";
export * from "./prepared-file.js";
