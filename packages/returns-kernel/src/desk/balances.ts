// The balances sheet a lender fills for the next reference date, as the owner's `cic_balances_sheet.py`
// writes it: every open account of the last file with what was reported, and empty cells for what is new.
import { Decimal } from "decimal.js";
import { excelSort } from "../commercial/cells.js";
import { calendarDate } from "../packs.js";
import type { Cell } from "./cells.js";
import { previousFile } from "./import.js";

const CLASS: Readonly<Record<string, string>> = {
  "0001": "Standard",
  "0002": "Sub-standard",
  "0004": "Loss",
  "0006": "SMA-0",
  "0007": "SMA-1",
  "0008": "SMA-2",
  "0009": "Doubtful 1",
  "0010": "Doubtful 2",
  "0011": "Doubtful 3",
  "0012": "NPA",
};
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
] as const;
const amount = (v: string): Cell => (/^-?\d+$/.test(v) ? new Decimal(v) : v);

export interface BalancesSheetInput {
  readonly previousLines: readonly string[];
  /** YYYY-MM-DD. */
  readonly referenceDate: string;
  /** Printed before the title: the lender's name; empty for none. */
  readonly lender: string;
}

/** The cells of the sheet, row by row: a title, what to fill, a blank row, the headings, the accounts. */
export function balancesSheet(input: BalancesSheetInput): Cell[][] {
  const { accounts, reference: last } = previousFile(input.previousLines);
  const [y = "", m = "", d = ""] = calendarDate(input.referenceDate, "referenceDate").split("-");
  const day = `${d}-${m}-${y}`;
  const before = /^\d{8}$/.test(last)
    ? `${last.slice(0, 2)}-${last.slice(2, 4)}-${last.slice(4)}`
    : "?";
  const out: Cell[][] = [
    [
      `${input.lender ? `${input.lender} - ` : ""}CIC balances for the reference date ${d} ${MONTHS[Number(m) - 1] ?? ""} ${y}`,
    ],
    [
      `Fill the yellow cells from the books as on the reference date. Every account of the last file (reference date ${before}) is listed; do not delete a row. Repaid: enter the date closed and leave the balance blank. New loans: add rows below with the account number and borrower name, and send the borrower's KYC details. Grey columns are for reference only.`,
    ],
    [],
    [
      "Account number",
      "Borrower (from the last file)",
      `Balance as on ${day} (Rs)`,
      `Days past due as on ${day}`,
      "Amount overdue (Rs)",
      "Date closed, if repaid (DD-MM-YYYY)",
      "Remarks",
      "Last reported balance (Rs)",
      "Last reported classification",
      "Last reported overdue (Rs)",
      "Last reported status",
    ],
  ];
  for (const acc of excelSort([...accounts.keys()])) {
    const cr = accounts.get(acc)?.get("CR")?.[0];
    const at = (i: number) => cr?.[i] ?? "";
    // closed in the last file: not carried forward
    if (!cr || !["", "01"].includes(at(25))) continue;
    const cls = at(14);
    out.push([
      acc,
      accounts.get(acc)?.get("BS")?.[0]?.[3] ?? "",
      null,
      null,
      null,
      null,
      null,
      amount(at(10)),
      CLASS[cls] ?? (/^1\d{3}$/.test(cls) ? `${Number(cls.slice(1))} days past due` : cls),
      amount(at(16)),
      at(25) === "01" ? "Open" : "",
    ]);
  }
  return out;
}
