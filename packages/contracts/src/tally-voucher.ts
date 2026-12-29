// @infrabyx/contracts/tally-voucher — one voucher in TallyPrime's XML (PR-FBX-46, R1-D-178; the file:
// owner answer #396, R1-D-764). The agent (`apps/tally-agent`) sends it and `tallyFile` of
// `@infrabyx/connectors/accounting` writes it into a file, so both carry the same id and the same signs.
//
// The shapes are Tally's own published ones (Tally Help "Sample XML", "Import Data – FAQ", read on 29 Dec
// 2026): the date as yyyymmdd; a debit negative with ISDEEMEDPOSITIVE "Yes", a credit positive with "No";
// REMOTEID is the voucher's id, different for each voucher. Not tried against a real company yet
// [VERIFY with a TallyPrime sandbox company, OWNER-QUESTIONS #128].
import { ACCOUNTING_MAX_PAISE, type JournalEntry } from "./ports/accounting.js";

export class XmlError extends Error {}
const NAME = /^[A-Za-z_][A-Za-z0-9_.:-]{0,127}$/;
export const isXmlName = (s: string): boolean => NAME.test(s);

/** Escapes text or an attribute value. */
export function esc(v: string): string {
  return v
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

export type XmlChild = string | XmlBuilt;
export interface XmlBuilt {
  readonly xml: string;
}

/** `<name a="v">children</name>`; strings are escaped, built elements kept as they are. */
export function el(
  name: string,
  attrs: Readonly<Record<string, string>> | null,
  ...children: readonly XmlChild[]
): XmlBuilt {
  if (!NAME.test(name)) throw new XmlError(`not an element name: ${name}`);
  let a = "";
  for (const [k, v] of Object.entries(attrs ?? {})) {
    if (!NAME.test(k)) throw new XmlError(`not an attribute name: ${k}`);
    a += ` ${k}="${esc(v)}"`;
  }
  const body = children.map((c) => (typeof c === "string" ? esc(c) : c.xml)).join("");
  return { xml: `<${name}${a}>${body}</${name}>` };
}

/** `150000` paise → `"1500.00"`; negative when `negative`. By string arithmetic only (P-04). */
export function paiseToRupees(paise: number, negative = false): string {
  if (!Number.isSafeInteger(paise) || paise < 0 || paise > ACCOUNTING_MAX_PAISE)
    throw new RangeError("an amount is a whole number of paise within the platform's limit");
  const s = String(paise).padStart(3, "0");
  const rupees = `${s.slice(0, -2)}.${s.slice(-2)}`;
  return negative && paise !== 0 ? `-${rupees}` : rupees;
}

/** `2026-11-02` → `20261102`, TallyPrime's date form. */
export const tallyDate = (iso: string): string => iso.replace(/-/g, "");

export const REMOTE_ID = /^ipb:[A-Za-z0-9_.:-]{8,128}:[A-Za-z0-9_./:-]{1,64}$/;
/** The `REMOTEID` of one voucher of a journal. */
export const remoteIdOf = (journalId: string, reference: string): string => {
  const r = `ipb:${journalId}:${reference}`;
  if (!REMOTE_ID.test(r)) throw new RangeError("not a remote id");
  return r;
};

/** One voucher that TallyPrime creates (it never alters or deletes one). */
export function tallyVoucherXml(remoteId: string, entry: JournalEntry): XmlBuilt {
  const lines = entry.lines.map((l) => {
    const amount = paiseToRupees(l.amountPaise, l.side === "debit");
    return el(
      "ALLLEDGERENTRIES.LIST",
      null,
      el("LEDGERNAME", null, l.ledger),
      el("ISDEEMEDPOSITIVE", null, l.side === "debit" ? "Yes" : "No"),
      el("AMOUNT", null, amount),
      ...(l.costCentre
        ? [
            el(
              "CATEGORYALLOCATIONS.LIST",
              null,
              el("CATEGORY", null, "Primary Cost Category"),
              el(
                "COSTCENTREALLOCATIONS.LIST",
                null,
                el("NAME", null, l.costCentre),
                el("AMOUNT", null, amount),
              ),
            ),
          ]
        : []),
    );
  });
  return el(
    "VOUCHER",
    { REMOTEID: remoteId, VCHTYPE: entry.voucherType, ACTION: "Create" },
    el("DATE", null, tallyDate(entry.date)),
    el("VOUCHERTYPENAME", null, entry.voucherType),
    el("REFERENCE", null, entry.reference),
    ...(entry.narration ? [el("NARRATION", null, entry.narration)] : []),
    ...lines,
  );
}

/** The message that imports vouchers into `company`: one TALLYMESSAGE for each voucher. */
export function tallyImportXml(company: string, vouchers: readonly XmlBuilt[]): string {
  return `<?xml version="1.0" encoding="UTF-8"?>${
    el(
      "ENVELOPE",
      null,
      el("HEADER", null, el("TALLYREQUEST", null, "Import Data")),
      el(
        "BODY",
        null,
        el(
          "IMPORTDATA",
          null,
          el(
            "REQUESTDESC",
            null,
            el("REPORTNAME", null, "Vouchers"),
            el("STATICVARIABLES", null, el("SVCURRENTCOMPANY", null, company)),
          ),
          el("REQUESTDATA", null, ...vouchers.map((v) => el("TALLYMESSAGE", null, v))),
        ),
      ),
    ).xml
  }`;
}
