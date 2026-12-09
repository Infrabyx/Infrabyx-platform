// The consumer (TUDF) record's cleaning, as the oracle's `clean_consumer` (`cic_tools.py`; plan
// §3.3): names without titles, dates as DDMMYYYY, catalogue codes, identifiers, telephones, the
// address split into lines, the State code, whole-rupee amounts, days past due capped at 900, the
// interest rate to two places and a closed account's nil balance and overdue. Each change is
// listed as a correction, by field and action, never with the value.
import { Decimal } from "decimal.js";
import { amount, d8, pyFixed2, pyStr, pyStrOr } from "../cleaning.js";
import type { CellValue } from "../commercial/cells.js";
import { ReturnsKernelError } from "../errors.js";
import type { ConsumerFormatPack } from "../packs.js";
import { PY_WS, pySplit, pyStrip } from "../python.js";

/** The fields of one consumer row (one borrower, co-borrower or guarantor of one account). */
export const CONSUMER_FIELDS = [
  "name",
  "dob",
  "gender",
  "pan",
  "voter",
  "passport",
  "dl",
  "ration",
  "uid",
  "ckyc",
  "mobile",
  "landline",
  "email",
  "address",
  "address2",
  "address3",
  "city",
  "state",
  "pin",
  "addr_category",
  "account_no",
  "account_type",
  "ownership",
  "date_opened",
  "date_last_payment",
  "date_closed",
  "sanctioned",
  "balance",
  "overdue",
  "dpd",
  "asset_class",
  "facility_status",
  "suit_filed",
  "written_off_total",
  "written_off_principal",
  "settlement_amount",
  "emi",
  "tenure",
  "interest_rate",
  "payment_frequency",
  "collateral_value",
  "collateral_type",
  "actual_payment",
  "income",
  "occupation",
] as const;
export type ConsumerField = (typeof CONSUMER_FIELDS)[number];

/**
 * One consumer row by named field, as the product holds it. Text, a `Decimal`, a `{ date }` or empty;
 * a JavaScript `number` is refused. `occupation` is accepted and, as in the oracle, not written.
 */
export type ConsumerRecord = Partial<Readonly<Record<ConsumerField, CellValue>>>;

// A raw column heading (letters and digits only, lower case) -> its field: the oracle's COLS.
const COLS: Readonly<Record<string, ConsumerField>> = {
  name: "name",
  borrowername: "name",
  customername: "name",
  fullname: "name",
  dob: "dob",
  dateofbirth: "dob",
  birthdate: "dob",
  gender: "gender",
  sex: "gender",
  pan: "pan",
  panno: "pan",
  pannumber: "pan",
  voterid: "voter",
  voteridnumber: "voter",
  epic: "voter",
  passport: "passport",
  passportnumber: "passport",
  drivinglicence: "dl",
  drivinglicense: "dl",
  dlnumber: "dl",
  rationcard: "ration",
  aadhaar: "uid",
  uid: "uid",
  aadhaarnumber: "uid",
  ckyc: "ckyc",
  ckycnumber: "ckyc",
  mobile: "mobile",
  mobileno: "mobile",
  mobilenumber: "mobile",
  phone: "mobile",
  telephone: "landline",
  landline: "landline",
  email: "email",
  emailid: "email",
  address: "address",
  address1: "address",
  addressline1: "address",
  address2: "address2",
  addressline2: "address2",
  address3: "address3",
  addressline3: "address3",
  city: "city",
  state: "state",
  statecode: "state",
  pin: "pin",
  pincode: "pin",
  postalcode: "pin",
  addresscategory: "addr_category",
  accountno: "account_no",
  accountnumber: "account_no",
  loanaccountno: "account_no",
  loanaccountnumber: "account_no",
  loanno: "account_no",
  lan: "account_no",
  product: "account_type",
  accounttype: "account_type",
  loantype: "account_type",
  producttype: "account_type",
  ownership: "ownership",
  ownershipindicator: "ownership",
  role: "ownership",
  dateopened: "date_opened",
  disbursementdate: "date_opened",
  dateofdisbursement: "date_opened",
  dateopeneddisbursed: "date_opened",
  lastpaymentdate: "date_last_payment",
  dateoflastpayment: "date_last_payment",
  dateclosed: "date_closed",
  closuredate: "date_closed",
  sanctionedamount: "sanctioned",
  loanamount: "sanctioned",
  disbursedamount: "sanctioned",
  highcredit: "sanctioned",
  currentbalance: "balance",
  outstanding: "balance",
  outstandingbalance: "balance",
  principaloutstanding: "balance",
  amountoverdue: "overdue",
  overdueamount: "overdue",
  overdue: "overdue",
  dpd: "dpd",
  dayspastdue: "dpd",
  numberofdayspastdue: "dpd",
  assetclassification: "asset_class",
  assetclass: "asset_class",
  status: "facility_status",
  creditfacilitystatus: "facility_status",
  accountstatus: "facility_status",
  suitfiled: "suit_filed",
  writtenoffamount: "written_off_total",
  writtenoffamounttotal: "written_off_total",
  writtenoffprincipal: "written_off_principal",
  writtenoffamountprincipal: "written_off_principal",
  settlementamount: "settlement_amount",
  emi: "emi",
  emiamount: "emi",
  tenure: "tenure",
  repaymenttenure: "tenure",
  rateofinterest: "interest_rate",
  interestrate: "interest_rate",
  roi: "interest_rate",
  paymentfrequency: "payment_frequency",
  repaymentfrequency: "payment_frequency",
  collateralvalue: "collateral_value",
  valueofcollateral: "collateral_value",
  collateraltype: "collateral_type",
  typeofcollateral: "collateral_type",
  actualpayment: "actual_payment",
  actualpaymentamount: "actual_payment",
  income: "income",
  occupation: "occupation",
};

/** The field a spreadsheet column heading stands for, as the oracle reads headings, if any. */
export function consumerColumnField(heading: string): ConsumerField | undefined {
  const k = heading.toLowerCase().replace(/[^a-z0-9]/g, "");
  return Object.hasOwn(COLS, k) ? COLS[k] : undefined;
}

/**
 * A spreadsheet row (heading to cell) as a consumer record: the columns the oracle knows, blank cells
 * dropped; where two columns name the same field, the later one wins (as the oracle's dictionary).
 */
export function consumerRecordFromRow(row: Readonly<Record<string, CellValue>>): ConsumerRecord {
  const out: Partial<Record<ConsumerField, CellValue>> = {};
  for (const [h, v] of Object.entries(row)) {
    const k = consumerColumnField(h);
    if (k !== undefined && v !== null && v !== undefined && v !== "") out[k] = v;
  }
  return out;
}

const TITLES = new Set([
  "MR",
  "MRS",
  "MS",
  "MISS",
  "DR",
  "SHRI",
  "SRI",
  "SMT",
  "KUM",
  "KUMARI",
  "M/S",
  "LATE",
  "SH",
]);
const RELATIONS = new Set(["S/O", "W/O", "D/O", "C/O"]);

/** A name in upper case without titles, digits or punctuation (the oracle's `clean_name`). */
export function cleanName(v: CellValue | undefined): string {
  const s = pyStrOr(v)
    .toUpperCase()
    .replace(/\./g, " ")
    .replace(/[^A-Z/ ]/gu, " ");
  return pySplit(s)
    .filter((x) => !TITLES.has(x) && (RELATIONS.has(x) || !x.includes("/")))
    .join(" ");
}

/** Text in at most `parts` fields of `size` characters without breaking words; a longer word is cut. */
export function splitWords(s: string, size: number, parts: number): string[] {
  let out = [""];
  for (let w of pySplit(s)) {
    while ([...w].length > size) {
      out.push([...w].slice(0, size).join(""));
      w = [...w].slice(size).join("");
    }
    const last = out[out.length - 1] as string;
    if (!last) out[out.length - 1] = w;
    else if ([...last].length + 1 + [...w].length <= size) out[out.length - 1] = `${last} ${w}`;
    else out.push(w);
  }
  out = out.filter((x) => x).slice(0, parts);
  return [...out, ...Array<string>(parts - out.length).fill("")];
}

const ALIAS: readonly (readonly [string, string])[] = [
  ["ODISHA", "21"],
  ["ORISSA", "21"],
  ["PUDUCHERRY", "34"],
  ["PONDICHERRY", "34"],
  ["UTTARANCHAL", "05"],
  ["NEW DELHI", "07"],
  ["NCT OF DELHI", "07"],
  ["JAMMU AND KASHMIR", "01"],
  ["J&K", "01"],
  ["DAMAN AND DIU", "25"],
  ["DAMAN & DIU", "25"],
  ["DADRA AND NAGAR HAVELI", "25"],
  ["DADRA & NAGAR HAVELI", "25"],
  ["ANDAMAN AND NICOBAR ISLANDS", "35"],
  ["ANDAMAN AND NICOBAR", "35"],
  ["CHATTISGARH", "22"],
  ["TAMILNADU", "33"],
  ["UP", "09"],
  ["MP", "23"],
  ["AP", "28"],
  ["TN", "33"],
  ["WB", "19"],
];
const WS_RUN = new RegExp(`${PY_WS}+`, "gu");
const stateTables = new WeakMap<ConsumerFormatPack, Map<string, string>>();

function stateTable(pack: ConsumerFormatPack): Map<string, string> {
  let t = stateTables.get(pack);
  if (!t) {
    t = new Map(ALIAS);
    const states = Object.entries(pack.codes.states);
    for (const [c, n] of states)
      t.set(n.toUpperCase().replace(/&/g, "AND").replace(WS_RUN, " "), c);
    for (const [c, n] of states) t.set(n.toUpperCase(), c);
    stateTables.set(pack, t);
  }
  return t;
}

/** A State or Union Territory, by name, common short form or code, as its two-digit code, or "". */
export function stateCode(pack: ConsumerFormatPack, v: CellValue | undefined): string {
  const s = pyStrip(pyStrOr(v)).toUpperCase().replace(WS_RUN, " ");
  if (/^\d{1,2}$/.test(s) && Object.hasOwn(pack.codes.states, s.padStart(2, "0")))
    return s.padStart(2, "0");
  const t = stateTable(pack);
  return t.get(s) || t.get(s.replace(/&/g, "AND")) || "";
}

/** Whether a PIN code's first two digits fall in its State's range. */
export function pinMatches(pack: ConsumerFormatPack, state: string, pin: string): boolean {
  const r = Object.hasOwn(pack.pinPrefix, state) ? pack.pinPrefix[state] : undefined;
  return (
    !!r && /^\d{6}$/.test(pin) && r[0] <= Number(pin.slice(0, 2)) && Number(pin.slice(0, 2)) <= r[1]
  );
}

/** A telephone number as digits, without the country code or a leading zero. */
export function phone(v: CellValue | undefined): string {
  const raw = Decimal.isDecimal(v) ? (pyStrOr(v).split(".")[0] as string) : pyStrOr(v);
  let s = raw.replace(/\D/g, "");
  if (s.length === 12 && s.startsWith("91")) s = s.slice(2);
  if (s.length === 11 && s.startsWith("0")) s = s.slice(1);
  return s;
}

// "CREDIT CARD" is tested first, so "Credit Card" is not read as "CAR" (01, auto loan) and a
// "Gold" or "Personal" credit card stays a card (owner, 9 Dec 2026, #256 (b), R1-D-408). The
// oracle as filed tests it after "CAR"; the fixtures come from a copy with the same order as here.
const PRODUCT: readonly (readonly [string, string])[] = [
  ["CREDIT CARD", "10"],
  ["SHORT TERM PERSONAL", "69"],
  ["PERSONAL", "05"],
  ["GOLD", "07"],
  ["HOUSING", "02"],
  ["HOME", "02"],
  ["AGAINST PROPERTY", "03"],
  ["PROPERTY", "03"],
  ["LAP", "03"],
  ["USED CAR", "32"],
  ["TWO WHEELER", "13"],
  ["TWO-WHEELER", "13"],
  ["COMMERCIAL VEHICLE", "17"],
  ["TRACTOR", "34"],
  ["AUTO", "01"],
  ["CAR", "01"],
  ["CONSUMER", "06"],
  ["EDUCATION", "08"],
  ["AGAINST SHARES", "04"],
  ["SECURITIES", "04"],
  ["PROFESSIONAL", "09"],
  ["BUSINESS LOAN UNSECURED", "61"],
  ["UNSECURED BUSINESS", "61"],
  ["BUSINESS LOAN SECURED", "50"],
  ["SECURED BUSINESS", "50"],
  ["BUSINESS", "51"],
  ["AGRI", "27"],
  ["EQUIPMENT", "26"],
  ["OVERDRAFT", "12"],
];
const PICK = {
  gender: {
    F: "1",
    FEMALE: "1",
    "1": "1",
    M: "2",
    MALE: "2",
    "2": "2",
    T: "3",
    TRANSGENDER: "3",
    OTHER: "3",
    "3": "3",
  },
  ownership: {
    INDIVIDUAL: "1",
    BORROWER: "1",
    APPLICANT: "1",
    PRIMARY: "1",
    GUARANTOR: "3",
    JOINT: "4",
    "CO-BORROWER": "4",
    "CO BORROWER": "4",
    "CO-APPLICANT": "4",
    COAPPLICANT: "4",
    DECEASED: "5",
  },
  asset_class: {
    STANDARD: "01",
    STD: "01",
    SUBSTANDARD: "02",
    "SUB-STANDARD": "02",
    "SUB STANDARD": "02",
    SUB: "02",
    DOUBTFUL: "03",
    DBT: "03",
    LOSS: "04",
    LSS: "04",
    SMA: "05",
    "SPECIAL MENTION ACCOUNT": "05",
  },
  facility_status: {
    RESTRUCTURED: "00",
    "WRITTEN OFF": "02",
    "WRITTEN-OFF": "02",
    "WRITE OFF": "02",
    SETTLED: "03",
    "POST WRITE OFF SETTLED": "04",
    SOLD: "05",
    "POST WRITE OFF CLOSED": "13",
    CANCELLED: "18",
  },
  suit_filed: {
    NO: "00",
    N: "00",
    "SUIT FILED": "01",
    YES: "01",
    Y: "01",
    "WILFUL DEFAULT": "02",
    "SUIT FILED WILFUL DEFAULT": "03",
  },
  payment_frequency: {
    WEEKLY: "01",
    FORTNIGHTLY: "02",
    MONTHLY: "03",
    QUARTERLY: "04",
    BULLET: "05",
    DAILY: "06",
    "HALF YEARLY": "07",
    "HALF-YEARLY": "07",
    YEARLY: "08",
    ANNUAL: "08",
    "ON DEMAND": "09",
    "ON-DEMAND": "09",
  },
  collateral_type: { NONE: "00", "NO COLLATERAL": "00", PROPERTY: "01", GOLD: "02", SHARES: "03" },
} as const satisfies Record<string, Record<string, string>>;
type Coded = keyof typeof PICK;
const CODED = Object.keys(PICK) as Coded[];
const IDS: readonly (readonly [ConsumerField, string])[] = [
  ["pan", "01"],
  ["passport", "02"],
  ["voter", "03"],
  ["dl", "04"],
  ["ration", "05"],
  ["uid", "06"],
  ["ckyc", "09"],
];
const AMOUNTS = [
  "sanctioned",
  "balance",
  "overdue",
  "written_off_total",
  "written_off_principal",
  "settlement_amount",
  "emi",
  "collateral_value",
  "actual_payment",
  "income",
] as const;
const DATES = ["dob", "date_opened", "date_last_payment", "date_closed"] as const;

/** A cleaned record, ready to write: each field as the file carries it. */
export interface ConsumerCleanRecord {
  /** The record's position in the input, from 1. */
  readonly record: number;
  readonly member_code: string;
  readonly date_reported: string;
  readonly name1: string;
  readonly name2: string;
  readonly name3: string;
  readonly name4: string;
  readonly name5: string;
  readonly dob: string;
  readonly date_opened: string;
  readonly date_last_payment: string;
  readonly date_closed: string;
  readonly gender: string;
  readonly ownership: string;
  readonly asset_class: string;
  readonly facility_status: string;
  readonly suit_filed: string;
  readonly payment_frequency: string;
  readonly collateral_type: string;
  readonly account_type: string;
  /** (ID type, number) pairs, in the order PAN, passport, voter ID, driving licence, ration card, UID, CKYC. */
  readonly ids: readonly (readonly [string, string])[];
  /** (number, type) pairs: mobile `01`, then landline `02`. */
  readonly phones: readonly (readonly [string, string])[];
  readonly email: string;
  readonly addr1: string;
  readonly addr2: string;
  readonly addr3: string;
  readonly addr4: string;
  readonly addr5: string;
  readonly state: string;
  readonly pin: string;
  readonly addr_category: string;
  readonly account_no: string;
  readonly sanctioned: string;
  readonly balance: string;
  readonly overdue: string;
  readonly written_off_total: string;
  readonly written_off_principal: string;
  readonly settlement_amount: string;
  readonly emi: string;
  readonly collateral_value: string;
  readonly actual_payment: string;
  readonly income: string;
  readonly dpd: string;
  readonly tenure: string;
  readonly interest_rate: string;
}

/** What the cleaning did to a field (the oracle's corrections, without the values). */
export type ConsumerCorrectionAction =
  | "name_cleaned"
  | "date_formatted"
  | "date_blanked"
  | "code_mapped"
  | "code_blanked"
  | "id_cleaned"
  | "phone_cleaned"
  | "amount_rounded"
  | "amount_blanked"
  | "dpd_capped"
  | "closed_nil_balance"
  | "closed_nil_overdue";

export interface ConsumerCorrection {
  readonly record: number;
  readonly field: ConsumerField;
  readonly action: ConsumerCorrectionAction;
}

function checkCell(v: unknown, field: string): void {
  if (v === null || v === undefined || typeof v === "string" || Decimal.isDecimal(v)) {
    if (Decimal.isDecimal(v) && !v.isFinite())
      throw new ReturnsKernelError("input_invalid", "a Decimal must be finite", field);
    return;
  }
  if (typeof v === "object" && typeof (v as { date?: unknown }).date === "string") return;
  throw new ReturnsKernelError(
    "input_invalid",
    typeof v === "number"
      ? "a JavaScript number is refused; pass a Decimal or a string"
      : "must be a string, a Decimal, { date } or null",
    field,
  );
}

const ID_JUNK = /[^A-Z0-9]/g;
const codeText = (v: CellValue | undefined): string => {
  const s = pyStrip(v === undefined || v === null ? "" : pyStr(v)).toUpperCase();
  return /^\d+\.0$/.test(s) ? (s.split(".")[0] as string) : s;
};
const str = (v: CellValue | undefined): string => (v === undefined || v === null ? "" : pyStr(v));

/**
 * Cleans one consumer row as the oracle's `clean_consumer`. `record` is its position (from 1),
 * `memberCode` the TL member code (10 characters at most), `dateReported` DDMMYYYY.
 */
export function cleanConsumerRecord(
  pack: ConsumerFormatPack,
  input: ConsumerRecord,
  record: number,
  memberCode: string,
  dateReported: string,
): { record: ConsumerCleanRecord; corrections: ConsumerCorrection[] } {
  if (typeof input !== "object" || input === null)
    throw new ReturnsKernelError("input_invalid", "must be an object", `records[${record - 1}]`);
  const src: Partial<Record<ConsumerField, CellValue>> = {};
  for (const [k, v] of Object.entries(input)) {
    if (!(CONSUMER_FIELDS as readonly string[]).includes(k))
      throw new ReturnsKernelError("input_invalid", "unknown field", `records[${record - 1}].${k}`);
    checkCell(v, `records[${record - 1}].${k}`);
    if (v !== null && v !== undefined && v !== "") src[k as ConsumerField] = v as CellValue;
  }
  const has = (k: ConsumerField) => src[k] !== undefined;
  const log: ConsumerCorrection[] = [];
  const note = (
    field: ConsumerField,
    before: CellValue | undefined,
    after: string,
    action: ConsumerCorrectionAction,
  ) => {
    if (pyStrip(before === undefined || before === null ? "" : pyStr(before)) !== after)
      log.push({ record, field, action });
  };
  const r: Record<string, unknown> = {
    record,
    member_code: memberCode,
    date_reported: dateReported,
  };

  const nm = cleanName(src.name);
  splitWords(nm, 26, 5).forEach((p, j) => (r[`name${j + 1}`] = p));
  note("name", src.name, nm, "name_cleaned");
  for (const k of DATES) {
    r[k] = d8(src[k]);
    const v = src[k];
    if (v !== undefined && !(typeof v === "object" && v !== null && !Decimal.isDecimal(v)))
      note(k, v, r[k] as string, r[k] ? "date_formatted" : "date_blanked");
  }
  for (const k of CODED) {
    const v = codeText(src[k]);
    const table: Readonly<Record<string, string>> = PICK[k];
    let code = Object.hasOwn(table, v) ? (table[v] as string) : "";
    if (!code && /^\d{1,2}$/.test(v))
      code = v.padStart(k === "gender" || k === "ownership" ? 1 : 2, "0");
    r[k] = code;
    if (v && code !== v) note(k, src[k], code, code ? "code_mapped" : "code_blanked");
  }
  if (!r.ownership) r.ownership = "1";
  {
    const v = codeText(src.account_type);
    r.account_type = /^\d{1,2}$/.test(v)
      ? v.padStart(2, "0")
      : (PRODUCT.find(([t]) => v.includes(t))?.[1] ?? "");
    if (v && r.account_type !== v)
      note(
        "account_type",
        src.account_type,
        r.account_type as string,
        r.account_type ? "code_mapped" : "code_blanked",
      );
  }
  const ids: [string, string][] = [];
  for (const [k, typ] of IDS) {
    const raw = src[k];
    const up = str(raw).toUpperCase();
    const v = (Decimal.isDecimal(raw) ? (up.split(".")[0] as string) : up).replace(ID_JUNK, "");
    if (v) ids.push([typ, v]);
    if (has(k) && v !== str(raw)) note(k, raw, v, "id_cleaned");
  }
  r.ids = ids;
  const phones = (
    [
      [phone(src.mobile), "01"],
      [phone(src.landline), "02"],
    ] as [string, string][]
  ).filter(([p]) => p);
  r.phones = phones;
  if (has("mobile") && phones.length > 0 && phones[0]![0] !== str(src.mobile))
    note("mobile", src.mobile, phones[0]![0], "phone_cleaned");
  r.email = pyStrip(str(src.email));
  const parts = (["address", "address2", "address3", "city"] as const)
    .filter((k) => pyStrOr(src[k]) !== "")
    .map((k) => pyStrip(str(src[k])));
  const adr = pyStrip(
    parts
      .join(" ")
      .replace(/[^A-Za-z0-9 ,./#()&:-]/gu, " ")
      .replace(WS_RUN, " "),
  ).toUpperCase();
  splitWords(adr, 40, 5).forEach((p, j) => (r[`addr${j + 1}`] = p));
  r.state = stateCode(pack, src.state);
  if (has("state") && r.state !== str(src.state))
    note("state", src.state, r.state as string, r.state ? "code_mapped" : "code_blanked");
  r.pin = (str(src.pin).split(".")[0] as string).replace(/\D/g, "");
  {
    const v = pyStrip(str(src.addr_category));
    r.addr_category = /^\d{1,2}$/.test(v) ? v.padStart(2, "0") : adr ? "02" : "";
  }
  {
    const raw = src.account_no;
    const s = Decimal.isDecimal(raw) ? (str(raw).split(".")[0] as string) : str(raw);
    r.account_no = s.replace(WS_RUN, "").toUpperCase();
  }
  for (const k of AMOUNTS) {
    r[k] = amount(src[k], k === "balance");
    if (has(k) && r[k] !== str(src[k]))
      note(k, src[k], r[k] as string, r[k] ? "amount_rounded" : "amount_blanked");
  }
  {
    const v = amount(src.dpd);
    r.dpd = v ? String(Math.min(Number(v), 900)) : "";
    if (v && Number(v) > 900) note("dpd", src.dpd, "900", "dpd_capped");
  }
  r.tenure = amount(src.tenure);
  {
    const v = pyStrip(str(src.interest_rate).replace(/%/g, ""));
    r.interest_rate = /^\d+(\.\d+)?$/.test(v) ? pyFixed2(v) : "";
  }
  if (r.date_closed && r.balance !== "" && r.balance !== "0") {
    note("balance", r.balance as string, "0", "closed_nil_balance");
    r.balance = "0";
  }
  if (r.date_closed && r.overdue !== "" && r.overdue !== "0") {
    note("overdue", r.overdue as string, "0", "closed_nil_overdue");
    r.overdue = "0";
    r.dpd = r.dpd ? "0" : r.dpd;
  }
  return { record: r as unknown as ConsumerCleanRecord, corrections: log };
}
