// @infrabyx/returns-kernel: pure writers and checkers for regulatory returns files (ADR-0018; plan
// docs/phases/R1-returns-kernel-plan.md). No I/O, no clock, no randomness, no settings, no logging:
// every date is an input, and the same inputs give the same bytes on every runtime.
export const PACKAGE_NAME = "@infrabyx/returns-kernel";

export { ReturnsKernelError, type ReturnsKernelReason } from "./errors.js";
export {
  CICS,
  calendarDate,
  checkFormatPack,
  loadFormatPacks,
  selectFormatPack,
  type CanonicalDigest,
  type Cic,
  type CommercialFormatPack,
  type CommercialSegmentId,
  type ConsumerFormatPack,
  type FormatPack,
} from "./packs.js";
export type { Finding, FindingSeverity } from "./findings.js";
export { cleanCell, cleanText, excelSort, type CellValue } from "./commercial/cells.js";
export {
  checkCommercialFile,
  checkCommercialLines,
  readCommercialFile,
  type CheckCommercialOptions,
} from "./commercial/check.js";
export {
  commercialFanOut,
  commercialFile,
  type CommercialDataSegment,
  type CommercialFile,
  type CommercialFileInput,
  type CommercialMembers,
  type CommercialRecord,
} from "./commercial/write.js";
export {
  commercialIncremental,
  incrementalReasonsCsv,
  type CommercialIncremental,
  type IncrementalAccount,
  type IncrementalReasonCode,
} from "./commercial/incremental.js";
