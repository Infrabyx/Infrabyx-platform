// The consumer pre-check: what a credit information company would reject, or warn about, in a consumer
// submission workbook, before the CIBIL conversion utility makes the upload file, as the owner's
// `consumer_precheck.py` (golden: test/desk-fixtures/consumer-precheck.json). The kernel's own cleaning and
// validation do the work; this reads the form and names the row. A finding holds no value.
import type { CellValue } from "../commercial/cells.js";
import { d8, toDate } from "../cleaning.js";
import { cleanConsumerRecord, type ConsumerField } from "../consumer/clean.js";
import { validateConsumerRecord } from "../consumer/validate.js";
import { ReturnsKernelError } from "../errors.js";
import type { ConsumerFormatPack } from "../packs.js";
import { cellText, isBlank, sheetsOf, type Cell, type WorkbookSheets } from "./cells.js";
import { isoDay } from "./dates.js";

export interface ConsumerPrecheckFinding {
  readonly code: string;
  /** The form's row, from 1, and the account as the file would hold it. */
  readonly row: number;
  readonly account: string;
  /** `error`: the record would be rejected. */
  readonly severity: "error" | "warning";
  readonly field: string;
  readonly reason: string;
}
export interface ConsumerPrecheck {
  readonly member: string | null;
  readonly cycle: string | null;
  readonly reportedOn: string | null;
  readonly records: number;
  readonly rejected: number;
  readonly findings: readonly ConsumerPrecheckFinding[];
}

/** The headings of the form, in lower case without signs, that the check reads. */
const HEADINGS: Readonly<Record<string, ConsumerField>> = {
  consumername: "name",
  dateofbirth: "dob",
  gender: "gender",
  incometaxidnumber: "pan",
  passportnumber: "passport",
  voteridnumber: "voter",
  drivinglicensenumber: "dl",
  rationcardnumber: "ration",
  universalidnumber: "uid",
  telephonenomobile: "mobile",
  telephonenoresidence: "landline",
  emailid1: "email",
  addressline1: "address",
  address1: "address",
  statecode1: "state",
  pincode1: "pin",
  addresscategory1: "addr_category",
  currnewaccountno: "account_no",
  accounttype: "account_type",
  ownershipindicator: "ownership",
  dateopeneddisbursed: "date_opened",
  dateoflastpayment: "date_last_payment",
  dateclosed: "date_closed",
  highcreditsanctionedamt: "sanctioned",
  currentbalance: "balance",
  amtoverdue: "overdue",
  noofdayspastdue: "dpd",
  suitfiledwilfuldefault: "suit_filed",
  creditfacilitystatus: "facility_status",
  writtenoffandsettledstatus: "facility_status",
  assetclassification: "asset_class",
  valueofcollateral: "collateral_value",
  typeofcollateral: "collateral_type",
  rateofinterest: "interest_rate",
  repaymenttenure: "tenure",
  emiamount: "emi",
  writtenoffamounttotal: "written_off_total",
  writtenoffprincipalamount: "written_off_principal",
  settlementamt: "settlement_amount",
  paymentfrequency: "payment_frequency",
  actualpaymentamt: "actual_payment",
  income: "income",
  ckyc: "ckyc",
};

const CATALOGUE = "Value is not in the catalogue";
/** The words for each code of `validateConsumerRecord`. */
const WORDS: Readonly<Record<string, readonly [field: string, reason: string]>> = {
  name_missing: ["Name", "Consumer name is required"],
  dob_invalid: ["Date of birth", "Date of birth is required as a valid date"],
  dob_not_before_reported: ["Date of birth", "Date of birth is not before the date reported"],
  gender_invalid: ["Gender", "Gender is required (1 female, 2 male, 3 transgender)"],
  identifier_missing: ["Identification", "No identifier and no telephone number"],
  identifier_phone_only: [
    "Identification",
    "No identity document; the record rests on the telephone number alone",
  ],
  id_type_unknown: ["Identification", CATALOGUE],
  pan_not_individual: ["PAN", "PAN is not in the form of an individual's PAN"],
  uid_invalid: ["UID", "UID is not 12 digits"],
  id_too_long: ["Identification", "ID number is longer than 30 characters"],
  mobile_invalid: ["Mobile", "Mobile number is not a ten-digit number starting with 6 to 9"],
  telephone_unusable: ["Telephone", "Telephone number is not usable"],
  email_invalid: ["E-mail", "E-mail address is not in a valid form"],
  address_missing: ["Address", "Address is required"],
  state_invalid: ["State code", "State code is required and must be in the catalogue"],
  pin_invalid: ["PIN code", "PIN code is required as six digits"],
  pin_state_mismatch: ["PIN code", "PIN code does not belong to the State code"],
  account_number_missing: ["Account number", "Account number is required"],
  account_number_too_long: ["Account number", "Account number is longer than 25 characters"],
  account_type_invalid: ["Account type", "Account type is required and must be in the catalogue"],
  ownership_invalid: [
    "Ownership indicator",
    "Ownership indicator is required and must be in the catalogue",
  ],
  date_opened_invalid: ["Date opened", "Date opened / disbursed is required as a valid date"],
  date_opened_after_reported: ["Date opened", "Date opened is after the date reported"],
  date_closed_before_opened: ["Date closed", "Date closed is before the date opened"],
  date_closed_after_reported: ["Date closed", "Date closed is after the date reported"],
  date_last_payment_before_opened: [
    "Date of last payment",
    "Date of last payment is before the date opened",
  ],
  sanctioned_missing: ["Sanctioned amount", "High credit / sanctioned amount is required"],
  balance_missing: ["Current balance", "Current balance is required"],
  dpd_or_asset_class_missing: [
    "Days past due",
    "Either the number of days past due or the asset classification is required",
  ],
  dpd_zero_with_overdue: [
    "Days past due",
    "Amount overdue is more than zero but days past due is zero",
  ],
  overdue_zero_with_dpd: [
    "Amount overdue",
    "Days past due is more than zero but amount overdue is zero",
  ],
  asset_class_unknown: ["Asset classification", CATALOGUE],
  facility_status_unknown: ["Credit facility status", CATALOGUE],
  written_off_missing: [
    "Written-off amount",
    "Written-off amount is required for the credit facility status given",
  ],
  settlement_missing: ["Settlement amount", "Settlement amount is expected for a settled account"],
  collateral_type_missing: [
    "Type of collateral",
    "Value of collateral is reported without the type of collateral",
  ],
};
const AMOUNTS: Readonly<Record<number, string>> = {
  12: "Sanctioned amount",
  13: "Current balance",
  14: "Amount overdue",
  40: "EMI amount",
  41: "Written-off amount",
  42: "Written-off principal amount",
  43: "Settlement amount",
};

const isoOf = (v: string): string | null => {
  const t = toDate(v);
  return t ? isoDay(t.y, t.m, t.d) : null;
};
const given = (v: Cell | undefined): string => cellText(v).trim();

/** Checks a filled consumer submission form, by the pack of the format it will be converted to. */
export function consumerPrecheck(
  pack: ConsumerFormatPack,
  sheets: WorkbookSheets,
): ConsumerPrecheck {
  const book = sheetsOf(sheets);
  const rows = book.get("DATA SUBMISSION FORM") ?? [...book.values()][0] ?? [];
  const at = rows.findIndex((r) => given(r[0]) === "Consumer Name");
  if (at < 0)
    throw new ReturnsKernelError(
      "input_invalid",
      "no row starts with the heading Consumer Name",
      "sheets",
    );
  const head = (rows[at] ?? []).map((h) =>
    cellText(h)
      .toLowerCase()
      .replace(/[^a-z0-9]/g, ""),
  );
  const top = rows
    .slice(0, at)
    .findLast((r) => /^[A-Z0-9]{8,12}$/.test(given(r[0])) && r.length > 3);
  const list = rows.flatMap((cells, n) =>
    n > at && cells.some((c) => given(c) !== "") ? [{ row: n + 1, cells }] : [],
  );
  // the day reported stands in the form's top, or else in its own column
  const column = head.findIndex((h, i) => h === "datereported" && i > 10);
  const inColumn = list.find((x) => column >= 0 && !isBlank(x.cells[column]))?.cells[column];
  const reportedOn = isoOf(given(top?.[3]) || (inColumn ? given(inColumn).padStart(8, "0") : ""));

  const read = list.map(({ row, cells }, i) => {
    const src: Partial<Record<ConsumerField, CellValue>> = {};
    for (const [k, h] of head.entries()) {
      const field = Object.hasOwn(HEADINGS, h) ? HEADINGS[h] : undefined;
      const v = cells[k];
      if (field && !isBlank(v)) src[field] = v ?? null;
    }
    const reported = d8(reportedOn);
    return { row, record: cleanConsumerRecord(pack, src, i + 1, "", reported).record };
  });
  const main = new Map<string, number>();
  for (const { record: r } of read)
    if (r.ownership === "1") main.set(r.account_no, (main.get(r.account_no) ?? 0) + 1);
  const findings = read.flatMap(({ row, record }): ConsumerPrecheckFinding[] => {
    const account = record.account_no;
    const found = validateConsumerRecord(pack, { ...record }, record.record).map((f) => {
      const [field, reason] =
        f.code === "amount_too_long"
          ? [AMOUNTS[f.field ?? 0] ?? "Amount", "Amount is longer than 20 digits"]
          : (WORDS[f.code] ?? [f.segment ?? "", f.code]);
      return { code: f.code, row, account, severity: f.severity, field, reason };
    });
    const times = main.get(account) ?? 0;
    if (times > 1 && record.ownership === "1")
      found.push({
        code: "account_on_many_rows",
        row,
        account,
        severity: "warning",
        field: "Account number",
        reason: `Account number appears on ${times} rows as the main borrower`,
      });
    return found;
  });
  return {
    member: given(top?.[0]) || null,
    cycle: given(top?.[2]) || null,
    reportedOn,
    records: read.length,
    rejected: new Set(findings.filter((f) => f.severity === "error").map((f) => f.row)).size,
    findings,
  };
}
