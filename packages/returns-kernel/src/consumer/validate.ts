// The consumer record's validation, as the oracle's `validate_consumer` (plan §3.3): an `error`
// is what the oracle marks `REJECT` (the CIC would reject the record), a `warning` its `WARN`
// (field level). Each finding names the record, segment and field tag, never the value
// (owner, R1-D-401 (5)).
import type { CellValue } from "../commercial/cells.js";
import { toDate, type PyDate } from "../cleaning.js";
import type { Finding } from "../findings.js";
import type { ConsumerFormatPack } from "../packs.js";
import { pinMatches } from "./clean.js";

/** The fields of a record the validation reads: a cleaned record, or one read back from a file. */
export interface ConsumerFieldsRead {
  readonly date_reported?: string;
  readonly ids?: readonly (readonly [string, string])[];
  readonly phones?: readonly (readonly [string, string])[];
  readonly [key: string]: unknown;
}

/** Card accounts: the days-past-due and amount-overdue pair rule does not apply (the oracle's list). */
const NO_OVERDUE_RULE = new Set(["10", "16", "31", "35"]);
const PAN = /^[A-Z]{5}\d{4}[A-Z]$/;
const EMAIL = /^[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}$/;
const AMOUNT_TAGS: readonly (readonly [string, number])[] = [
  ["sanctioned", 12],
  ["balance", 13],
  ["overdue", 14],
  ["emi", 40],
  ["written_off_total", 41],
  ["written_off_principal", 42],
  ["settlement_amount", 43],
];

const before = (a: PyDate, b: PyDate) =>
  a.y * 10000 + a.m * 100 + a.d < b.y * 10000 + b.m * 100 + b.d;

/**
 * The findings for one consumer record, in the oracle's order. `reportDate` is the date reported
 * (the reference date); without it the record's own `date_reported` is used, as the oracle does.
 */
export function validateConsumerRecord(
  pack: ConsumerFormatPack,
  r: ConsumerFieldsRead,
  record: number,
  reportDate?: CellValue,
): Finding[] {
  const out: Finding[] = [];
  const add = (severity: Finding["severity"], code: string, segment: string, field?: number) =>
    out.push(
      field === undefined
        ? { code, severity, record, segment }
        : { code, severity, record, segment, field },
    );
  const E = (code: string, segment: string, field?: number) => add("error", code, segment, field);
  const W = (code: string, segment: string, field?: number) => add("warning", code, segment, field);
  const get = (k: string): string => (typeof r[k] === "string" ? (r[k] as string) : "");
  const codes = pack.codes;
  const has = (list: Readonly<Record<string, string>>, v: string) => Object.hasOwn(list, v);

  const rep = toDate(
    reportDate !== undefined && reportDate !== null && reportDate !== ""
      ? reportDate
      : r.date_reported,
  );
  const dob = toDate(get("dob"));
  const opened = toDate(get("date_opened"));
  const paid = toDate(get("date_last_payment"));
  const closed = toDate(get("date_closed"));

  if (!get("name1")) E("name_missing", "PN", 1);
  if (!dob) E("dob_invalid", "PN", 7);
  else if (rep && !before(dob, rep)) E("dob_not_before_reported", "PN", 7);
  if (!["1", "2", "3"].includes(get("gender"))) E("gender_invalid", "PN", 8);
  const ids = r.ids ?? [];
  const phones = r.phones ?? [];
  if (ids.length === 0 && phones.length === 0) E("identifier_missing", "ID");
  else if (ids.length === 0) W("identifier_phone_only", "ID");
  for (const [typ, v] of ids) {
    if (!has(codes.id_types, typ)) W("id_type_unknown", "ID", 1);
    if (typ === "01" && !(PAN.test(v) && "PH".includes(v[3] as string)))
      W("pan_not_individual", "ID", 2);
    if (typ === "06" && !/^\d{12}$/.test(v)) W("uid_invalid", "ID", 2);
    if ([...v].length > 30) W("id_too_long", "ID", 2);
  }
  for (const [p, t] of phones) {
    if (t === "01" && !/^[6-9]\d{9}$/.test(p)) W("mobile_invalid", "PT", 1);
    if ([...p].length < 5 || new Set(p).size === 1) W("telephone_unusable", "PT", 1);
  }
  const email = get("email");
  if (email && !EMAIL.test(email)) W("email_invalid", "EC", 1);
  if (!get("addr1")) E("address_missing", "PA", 1);
  const state = get("state");
  if (!has(codes.states, state)) E("state_invalid", "PA", 6);
  const pin = get("pin");
  if (!/^\d{6}$/.test(pin)) E("pin_invalid", "PA", 7);
  else if (Object.hasOwn(pack.pinPrefix, state) && !pinMatches(pack, state, pin))
    W("pin_state_mismatch", "PA", 7);
  const account = get("account_no");
  if (!account) E("account_number_missing", "TL", 3);
  else if ([...account].length > 25) E("account_number_too_long", "TL", 3);
  const type = get("account_type");
  if (!has(codes.account_types, type)) E("account_type_invalid", "TL", 4);
  if (!has(codes.ownership, get("ownership"))) E("ownership_invalid", "TL", 5);
  if (!opened) E("date_opened_invalid", "TL", 8);
  else if (rep && before(rep, opened)) E("date_opened_after_reported", "TL", 8);
  if (closed && opened && before(closed, opened)) W("date_closed_before_opened", "TL", 10);
  if (closed && rep && before(rep, closed)) W("date_closed_after_reported", "TL", 10);
  if (paid && opened && before(paid, opened)) W("date_last_payment_before_opened", "TL", 9);
  const sanctioned = get("sanctioned");
  if (!sanctioned || sanctioned === "0") E("sanctioned_missing", "TL", 12);
  if (get("balance") === "") E("balance_missing", "TL", 13);
  const dpd = get("dpd");
  const od = get("overdue");
  if (dpd === "" && !get("asset_class")) E("dpd_or_asset_class_missing", "TL", 15);
  if (!NO_OVERDUE_RULE.has(type)) {
    if (od !== "" && od !== "0" && (dpd === "" || dpd === "0") && !closed)
      E("dpd_zero_with_overdue", "TL", 15);
    if (dpd !== "" && dpd !== "0" && (od === "" || od === "0"))
      E("overdue_zero_with_dpd", "TL", 14);
  }
  const ac = get("asset_class");
  if (ac && !has(codes.asset_class, ac)) W("asset_class_unknown", "TL", 26);
  const fs = get("facility_status");
  if (fs && !has(codes.facility_status, fs)) W("facility_status_unknown", "TL", 22);
  if (
    ["02", "03", "04"].includes(fs) &&
    !(get("written_off_total") || get("written_off_principal"))
  )
    E("written_off_missing", "TL", 41);
  if (["03", "04"].includes(fs) && !get("settlement_amount")) W("settlement_missing", "TL", 43);
  // As the oracle: a record read back from a file without the tag is not "blank" here.
  const ct = r.collateral_type;
  if (get("collateral_value") && (ct === "" || ct === "00")) W("collateral_type_missing", "TL", 35);
  for (const [k, tag] of AMOUNT_TAGS) if ([...get(k)].length > 20) W("amount_too_long", "TL", tag);
  return out;
}
