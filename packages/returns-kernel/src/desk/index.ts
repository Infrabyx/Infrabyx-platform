// The returns desk: the calculation of returns, once for the group (PR-OH-53 with LDC-64). Every part is
// `unproven` (`RETURNS_DESK_PROOF`). Nothing here signs in to a portal, files a return or encrypts one.
export {
  applyImportAnswers,
  importAnswerNeedsReason,
  openImportLines,
  type ImportAnswer,
} from "./answers.js";
export { balancesSheet, type BalancesSheetInput } from "./balances.js";
export type { Cell, SheetCell, WorkbookSheets } from "./cells.js";
export {
  consumerPrecheck,
  type ConsumerPrecheck,
  type ConsumerPrecheckFinding,
} from "./consumer.js";
export {
  DNBS02_LEVERAGE,
  DNBS02_SCALES,
  dnbs02Cells,
  dnbs02Key,
  dnbs02Working,
  type Dnbs02Cell,
  type Dnbs02CellResult,
  type Dnbs02CheckCode,
  type Dnbs02CheckResult,
  type Dnbs02Figure,
  type Dnbs02Input,
  type Dnbs02Ledger,
  type Dnbs02LedgerResult,
  type Dnbs02Result,
  type Dnbs02Scale,
  type Dnbs02Target,
} from "./dnbs02.js";
export {
  returnEventState,
  type ReturnEvent,
  type ReturnEventInput,
  type ReturnEventState,
} from "./events.js";
export {
  checkImportMapping,
  importDay,
  importSourceData,
  recordsOfRows,
  type ImportMapping,
  type SegmentRows,
  type SourceImport,
  type SourceImportInput,
} from "./import.js";
export {
  LATE_REPORT_COLUMNS,
  lateReport,
  lateReportRows,
  type LateReportLine,
  type LateReportRow,
} from "./late.js";
export {
  NIL_RETURNS,
  nilRollForward,
  type NilReturn,
  type NilRollForward,
  type NilRollForwardInput,
} from "./nil.js";
export {
  CREDIT_CYCLES,
  RETURN_KINDS,
  bookOf,
  checkDeskPack,
  loadDeskPacks,
  selectDeskPack,
  type CreditCycle,
  type DeskPack,
  type Dnbs02Pack,
  type ReturnBook,
  type ReturnKind,
  type ReturnRule,
  type ReturnRulesPack,
} from "./packs.js";
export { RETURNS_DESK_PROOF, type ReturnsDeskProof } from "./proof.js";
export {
  IMPORT_FINDINGS,
  type ImportFindingCode,
  type ImportNeed,
  type ImportReportLine,
  type ImportTakes,
} from "./report.js";
export {
  broughtForwardStatus,
  creditCycleDates,
  nextCreditDue,
  returnApplicability,
  returnLines,
  type ReturnApplicability,
  type ReturnLine,
  type ReturnLineStatus,
  type ReturnProfile,
  type ReturnsFiled,
} from "./status.js";
export {
  COMMERCIAL_DATA_SEGMENTS,
  readCommercialWorkbook,
  type CommercialWorkbook,
  type CommercialWorkbookIssue,
} from "./workbook.js";
