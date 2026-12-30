// The mapping report of an import: one line for each value that is not certain. A line names the row, the
// account and the field, says what is wrong and what a person does about it, and never holds the value
// (R1-D-401 (5)). The words are those of the owner's tool.

/** stop: no file while it is open; confirm: a person says so or gives the value; note: to read. */
export type ImportNeed = "stop" | "confirm" | "note";
/**
 * What closes a line. `none`: it is only read. `source`: only a corrected raw file. `value`: the value.
 * `either`: the value, or a person's word that it stands. `word`: a person's word.
 */
export type ImportTakes = "none" | "source" | "value" | "either" | "word";

type Words = readonly [need: ImportNeed, takes: ImportTakes, finding: string, action: string];
const NOT_IN_FILE = "Account of the previous cycle not in the raw file";
const CARRIED = "Not in the raw file: carried unchanged";
const CLOSED_BEFORE = "Closed in the previous file: not reported again";
const NEW_CLOSED = "New loan opened and closed since the last reference date";
const ONCE = "Reported once as closed (para 10(2)(iii)(a) and (b))";

/** Every finding of an import, by its code. */
export const IMPORT_FINDINGS = {
  // a ledger summary
  ledger_name_matched: [
    "confirm",
    "word",
    "Matched on the ledger name: the account number in the ledger name does not agree",
    "Correct the ledger name in the books so that it carries the account number",
  ],
  ledger_unmatched: [
    "confirm",
    "word",
    "Ledger not matched to any account of the previous cycle",
    "New loan or renamed ledger: prepare the full borrower record (BS, AS, RS, CR) from the KYC file",
  ],
  ledger_twice: [
    "stop",
    "source",
    "Two ledgers match the same account",
    "STOP: check the ledger names",
  ],
  account_closed_before: [
    "note",
    "none",
    CLOSED_BEFORE,
    "Nothing to do unless the account was re-opened",
  ],
  account_absent_nil: [
    "note",
    "none",
    NOT_IN_FILE,
    "Kept at nil and open as before: if repaid, report it closed (status 02 and the date closed)",
  ],
  account_absent: [
    "stop",
    "either",
    NOT_IN_FILE,
    "STOP: balance was not nil - closed, written off or left out of the summary?",
  ],
  account_closed: [
    "note",
    "none",
    "Reported closed",
    "Check: closed by repayment (02). Settlement or write-off needs another status code",
  ],
  // a person's word: the loan is not closed
  closed_date_unread: ["confirm", "either", "Date closed not understood", "Enter it as DD-MM-YYYY"],
  balance_missing: [
    "stop",
    "value",
    "Balance not given",
    "STOP: enter the balance as on the reference date (0 if nil)",
  ],
  balance_not_number: ["confirm", "value", "Balance not a number", "Correct the raw file"],
  balance_credit: [
    "confirm",
    "either",
    "Credit balance in the loan ledger",
    "Confirm with the client: excess repayment or wrong ledger",
  ],
  days_not_number: ["confirm", "value", "Days past due not a number", "Enter whole days"],
  overdue_not_number: ["confirm", "value", "Overdue amount not a number", "Enter rupees"],
  days_on_npa: [
    "note",
    "none",
    "Days past due given for an account classified as NPA",
    "Kept the NPA classification (sub-standard, doubtful or loss); change it only on upgrade after all arrears are paid, or on a move to a lower class",
  ],
  days_without_overdue: [
    "confirm",
    "value",
    "Days past due with nil overdue amount",
    "Enter the amount overdue",
  ],
  overdue_needed: [
    "confirm",
    "value",
    "Overdue amount needed",
    "The raw file gives days, not the amount: enter the overdue amount",
  ],
  days_cleared: [
    "confirm",
    "either",
    "Days past due cleared",
    "No DPD remark this cycle: reported as standard with no overdue; confirm",
  ],
  class_kept: [
    "confirm",
    "either",
    "Asset classification kept from the previous cycle",
    "Confirm the classification",
  ],
  // refused or passed in silence by the tool; ours (R1-D-788)
  ledger_short_matched: [
    "confirm",
    "word",
    "Matched on a part of the account number",
    "Check that the ledger is of this account; write the whole account number in its name",
  ],
  row_unread: [
    "confirm",
    "word",
    "Row with a figure that was not read: a total, or no name or number to know the account by",
    "Say that the row is no loan, or correct the raw file",
  ],
  closed_day_unlikely: [
    "confirm",
    "either",
    "Date closed is after the reference date or before the loan",
    "Check the date closed",
  ],
  remark_unread: [
    "confirm",
    "word",
    "Remark not understood: no days past due were read from it",
    "Say that it changes nothing, or give the days in the raw file",
  ],
  overdue_with_days: [
    "confirm",
    "value",
    "Overdue amount not given, for a loan that may have days past due",
    "Enter the amount overdue, or 0 where no days are past due",
  ],
  overdue_carried: [
    "confirm",
    "either",
    "Overdue amount of the last file kept: the raw file gives none",
    "Enter the amount overdue, or confirm the one written",
  ],
  bucket_npa: [
    "confirm",
    "word",
    "Overdue buckets of an NPA do not add up to its overdue amount (not changed)",
    "Check the buckets in the workbook",
  ],
  closed_before_with_balance: [
    "stop",
    "word",
    "Balance on an account that the last file reported closed: not in the new file",
    "STOP: re-opened, or the ledger of another loan? Correct the raw file, or say why it is left out",
  ],
  ledger_name_differs: [
    "confirm",
    "word",
    "Account number found, but the ledger has another name than the borrower",
    "Check that the ledger is of this account",
  ],
  class_blank: [
    "confirm",
    "either",
    "Asset classification blank in the raw file",
    "Enter the classification code (catalogue), or confirm the one written",
  ],
  overdue_without_days: [
    "confirm",
    "value",
    "Overdue amount without days past due",
    "Enter whole days past due",
  ],
  bucket_differs: [
    "confirm",
    "either",
    "Overdue bucket of the last file does not fit the new days or overdue amount (not changed)",
    "Enter 0, or confirm the one written; a value puts the overdue amount in the bucket of its days",
  ],
  class_unknown: [
    "confirm",
    "either",
    "Asset classification not in the mapping: the raw file's word was not used",
    "Enter the classification code (catalogue), or confirm the one written",
  ],
  class_differs: [
    "confirm",
    "either",
    "Asset classification differs from the raw file (not changed)",
    "Enter the classification code (catalogue), or confirm the one written",
  ],
  status_unknown: [
    "confirm",
    "word",
    "Loan status not known: read as open",
    "Say that the loan runs; closed, settled or written off: correct the raw file",
  ],
  balance_blank: ["confirm", "either", "Balance is blank: written as nil", "Enter the balance"],
  sanctioned_unread: [
    "confirm",
    "value",
    "Amount sanctioned missing or not a number",
    "Enter whole rupees",
  ],
  new_field_copied: [
    "confirm",
    "either",
    "New loan: taken from the other loans, which all have the same",
    "Confirm that it is this borrower's too",
  ],
  // a loan sheet without account numbers
  column_missing: ["confirm", "word", "Column missing from the raw file", "Check the layout"],
  column_needed: [
    "stop",
    "source",
    "Column missing from the raw file",
    "STOP: check the layout; no loan can be read without it",
  ],
  // a total line has no PAN either: a person says that the row is no loan
  pan_missing: ["confirm", "word", "Row without a valid PAN", "Not written: give the PAN"],
  loans_alike: [
    "confirm",
    "word",
    "Same borrower PAN and loan date for more than one loan: matched in account number order",
    "Check that balances belong to the right account",
  ],
  loan_twice: ["stop", "source", "Two raw rows match the same loan", "STOP: check the raw file"],
  loan_date_differs: [
    "confirm",
    "either",
    "Matched on borrower PAN only: loan date differs",
    "Confirm it is the same loan; correct the loan date in the raw file",
  ],
  record_differs: [
    "confirm",
    "either",
    "Raw file differs from the previous record (previous kept)",
    "Decide which is right; correct the raw file or the workbook",
  ],
  loan_closed_before: [
    "note",
    "none",
    CLOSED_BEFORE,
    "Nothing to do unless the loan was re-opened",
  ],
  loan_closed: ["note", "none", "Reported closed", "-"],
  loan_closed_undated: ["confirm", "either", "Reported closed", "Check the date closed"],
  closed_with_balance: ["stop", "either", "Loan marked CLOSED with a balance", "STOP: confirm"],
  loan_absent_nil: ["confirm", "either", CARRIED, "Kept open at nil: report it closed if repaid"],
  loan_absent_npa: [
    "confirm",
    "either",
    CARRIED,
    "Confirm the balance and classification for this date",
  ],
  loan_absent: [
    "stop",
    "either",
    CARRIED,
    "STOP: balance not nil - closed, written off or left out of the raw file?",
  ],
  never_reported: [
    "stop",
    "word",
    "Closed loan not in the previous file and given before the last reference date",
    "STOP: was it ever reported? If not, report it with its history (ask the CIC)",
  ],
  new_number: [
    "confirm",
    "either",
    "New loan: account number given by the tool",
    "Confirm the account number with the client before upload",
  ],
  new_state_read: ["confirm", "either", "State: check", "Correct the state in the raw file"],
  new_state_unknown: [
    "confirm",
    "value",
    "State: not understood",
    "Enter the state code from the UCRF catalogue",
  ],
  new_relation_unknown: [
    "confirm",
    "value",
    "Relationship code not known for this constitution",
    "Enter the relationship code (catalogue)",
  ],
  new_closed: ["note", "none", NEW_CLOSED, ONCE],
  new_closed_undated: [
    "confirm",
    "either",
    NEW_CLOSED,
    `${ONCE}; no repayment date in the raw file: reference date used`,
  ],
  new_field_blank: [
    "confirm",
    "either",
    "New loan: field usually filled is blank",
    "Enter it from the KYC or loan file",
  ],
} as const satisfies Readonly<Record<string, Words>>;
export type ImportFindingCode = keyof typeof IMPORT_FINDINGS;

export interface ImportReportLine {
  readonly code: ImportFindingCode;
  /** The raw file's row, from 1. */
  readonly row: number | null;
  readonly account: string | null;
  /** `CR.10`: the segment, and the field's place after the identifier. */
  readonly field: string | null;
  readonly finding: string;
  readonly action: string;
  readonly need: ImportNeed;
  readonly takes: ImportTakes;
  /** The two raw rows, the accounts or the mapping's column the line is about. */
  readonly rows?: readonly number[];
  readonly accounts?: readonly string[];
  readonly column?: string;
}

export class ImportReport {
  readonly lines: ImportReportLine[] = [];
  add(
    code: ImportFindingCode,
    row: number | null,
    account: string | null,
    field: string | null,
    about: Pick<ImportReportLine, "rows" | "accounts" | "column"> = {},
  ): void {
    const [need, takes, finding, action] = IMPORT_FINDINGS[code];
    this.lines.push({ code, row, account, field, finding, action, need, takes, ...about });
  }
}
