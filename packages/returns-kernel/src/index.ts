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
  type CommercialCodeList,
  type CommercialFormatPack,
  type CommercialSegmentId,
  type ConsumerFormatPack,
  type FormatPack,
  type WdldAnnex,
  type WdldFormatPack,
  type WdldRule,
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
  checkCommercialCodes,
  isCommercialCode,
  type CheckCommercialCodesOptions,
} from "./commercial/codes.js";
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
export {
  commercialFieldNames,
  commercialRecordFromFields,
  normCommercialFields,
} from "./commercial/named.js";
export { amount, d8, pyFixed2, toDate, type PyDate } from "./cleaning.js";
export {
  CONSUMER_FIELDS,
  cleanConsumerRecord,
  cleanName,
  consumerColumnField,
  consumerRecordFromRow,
  phone,
  pinMatches,
  splitWords,
  stateCode,
  type ConsumerCleanRecord,
  type ConsumerCorrection,
  type ConsumerCorrectionAction,
  type ConsumerField,
  type ConsumerRecord,
} from "./consumer/clean.js";
export { validateConsumerRecord, type ConsumerFieldsRead } from "./consumer/validate.js";
export {
  consumerFanOut,
  consumerFile,
  consumerHeader,
  consumerRecordText,
  tlv,
  type ConsumerFile,
  type ConsumerFileInput,
  type ConsumerMember,
  type ConsumerMembers,
} from "./consumer/write.js";
export {
  checkConsumerFile,
  readConsumerFile,
  readConsumerText,
  type ConsumerFileHeader,
  type ConsumerFileRead,
  type ConsumerRecordRead,
} from "./consumer/check.js";
export {
  wdldCycle,
  wdldFanOut,
  wdldFile,
  type WdldDirector,
  type WdldDirectorRole,
  type WdldFile,
  type WdldFileInput,
  type WdldGuarantor,
  type WdldMembers,
  type WdldRecord,
  type WdldSuit,
} from "./wdld/write.js";
export * from "./desk/index.js";
