// The six messages about a loss guarantee (§6.11; Udofin PR-UDF-1006; R1-D-829): name, key, who
// sends them, a valid message, and what is refused.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  DLG_EVENTS,
  DLG_FORMS,
  dlgIdempotencyKey,
  dlgLoanSetText,
  type DlgEventName,
} from "./index.js";

const spec = readFileSync(
  new URL("../../../../docs/ecosystem/infrabyx-integration-spec-v1.2.md", import.meta.url),
  "utf8",
);
const rows = spec
  .split("\n## 6.11 ")[1]!
  .split("\n## ")[0]!
  .split("\n")
  .filter((l) => l.startsWith("| `"))
  .map((l) => l.split("|").map((c) => c.trim()));
const at = "2026-12-31T10:00:00+05:30";
const H = "a".repeat(64);
const declaration = {
  as_of: "2026-12-01",
  certified_on: "2026-12-10",
  certificate_ref: "crt_1",
  certificate_sha256: H,
};

type Case = [key: string, good: Record<string, unknown>, bad: Record<string, unknown>[]];
const CASES: Record<DlgEventName, Case> = {
  DLGArrangementRegistered: [
    "dlg_id=dlg_1|version=1",
    {
      dlg_id: "dlg_1",
      version: 1,
      reason: "ENTERED",
      forms: [{ form: "FIXED_DEPOSIT", amount_paise: 5_000_000, ends_on: "2028-01-31" }],
      dlg_set_id: "set_1",
      loan_count: 2,
      loans_sha256: H,
      loan_ids: ["ln_1", "ln_2"],
      cap_base: "AMOUNT_DISBURSED",
      cap_pct: "4.50",
      cap_paise: 5_000_000,
      starts_on: "2027-01-01",
      ends_on: "2028-01-01",
      auditor_declaration: declaration,
    },
    [
      { version: 0 },
      { reason: "CHANGED" },
      { forms: [] },
      { forms: [{ form: "CORPORATE_GUARANTEE", amount_paise: 1 }] },
      { forms: [{ form: "CASH", amount_paise: 0 }] },
      { loan_ids: ["ln_1", "ln_1"] },
      { loan_ids: ["ln_1"] },
      { loan_count: 0 },
      { loans_sha256: "x" },
      { cap_base: "SANCTIONED" },
      { cap_pct: 4.5 },
      { cap_pct: "4.5 %" },
      { cap_pct: "101" },
      { ends_on: "2027-01-01" },
      { auditor_declaration: undefined },
      { auditor_declaration: { ...declaration, certified_on: "2026-11-30" } },
      { note: "call 9876543210" },
    ],
  ],
  DLGInvocationRaised: [
    "invocation_id=inv_1",
    {
      invocation_id: "inv_1",
      dlg_id: "dlg_1",
      loans: [{ loan_id: "ln_1", amount_paise: 100, overdue_days: 95 }],
      amount_paise: 100,
      invoked_at: at,
    },
    [
      { loans: [] },
      { loans: [{ loan_id: "ln_1", amount_paise: 1.5, overdue_days: 95 }] },
      { loans: [{ loan_id: "A Name", amount_paise: 1, overdue_days: 95 }] },
      { loans: [{ loan_id: "ln_1", amount_paise: 1, overdue_days: -1 }] },
      { amount_paise: 0 },
      { dlg_id: undefined },
      { invoked_at: "2026-12-31" },
      { borrower: "a@b.example" },
    ],
  ],
  DLGInvocationSettled: [
    "invocation_id=inv_1",
    { invocation_id: "inv_1", amount_paise: 100, method: "CASH", settled_on: "2026-12-31" },
    [{ method: "NEFT" }, { amount_paise: 0 }, { settled_on: at }, { utr: "UTR 1" }],
  ],
  DLGPortfolioCoverage: [
    "dlg_set_id=set_1|month=2026-12",
    {
      dlg_set_id: "set_1",
      month: "2026-12",
      disbursed_paise: 100,
      cap_paise: 5,
      cover_paise: 5,
      invoked_paise: 0,
      remaining_paise: 5,
    },
    [{ month: "2026-13" }, { remaining_paise: -1 }, { cover_paise: undefined }],
  ],
  DLGDisclosurePublished: [
    "lsp_id=lsp_1|month=2026-12",
    {
      lsp_id: "lsp_1",
      month: "2026-12",
      url: "https://example.com/guarantees/2026-12",
      document_sha256: H,
      published_at: at,
    },
    [
      { url: "http://example.com/x" },
      { url: "https://me:word@example.com/x" },
      { document_sha256: undefined },
      { month: "12-2026" },
    ],
  ],
  DLGRecoveryShared: [
    "dlg_id=dlg_1|receipt_ref=rcp_1",
    {
      dlg_id: "dlg_1",
      loan_id: "ln_1",
      receipt_ref: "rcp_1",
      recovered_paise: 100,
      share_paise: 40,
      shared_on: "2026-12-31",
    },
    [{ share_paise: 0.5 }, { receipt_ref: undefined }, { shared_on: "31-12-2026" }],
  ],
};

describe("the messages about a loss guarantee (PR-UDF-1006)", () => {
  it("has every message of §6.11 and no other", () => {
    expect(rows.map((r) => /`(\w+)`/.exec(r[1]!)![1])).toEqual(Object.keys(DLG_EVENTS));
  });

  it.each(Object.entries(CASES))("%s", (name, [key, good, bad]) => {
    const e = DLG_EVENTS[name as DlgEventName];
    expect(e.type).toBe(`in.infrabyx.dlg.${name}.v1`);
    expect(e.regulated).toBe(false);
    const row = rows.find((r) => r[1]!.includes(`\`${name}\``))!;
    expect(row[6]!.replace(/[()]/g, "").split(", ")).toEqual([...e.idempotency]);
    expect(e.schema.safeParse(good).error).toBeUndefined();
    expect(dlgIdempotencyKey(name as DlgEventName, good)).toBe(key);
    for (const change of bad)
      expect(e.schema.safeParse({ ...good, ...change }).success, JSON.stringify(change)).toBe(
        false,
      );
  });

  it("lets what the law does not allow through, so that a person sees it", () => {
    const [, a] = CASES.DLGArrangementRegistered;
    const [, i] = CASES.DLGInvocationRaised;
    expect(
      DLG_EVENTS.DLGArrangementRegistered.schema.safeParse({ ...a, cap_pct: "6" }).success,
    ).toBe(true);
    const late = { ...i, loans: [{ loan_id: "ln_1", amount_paise: 100, overdue_days: 130 }] };
    expect(DLG_EVENTS.DLGInvocationRaised.schema.safeParse(late).success).toBe(true);
  });

  it("gives both sides the same text to hash for a set, in any order", () => {
    expect(dlgLoanSetText(["ln_2", "ln_10", "ln_1"])).toBe("ln_1\nln_10\nln_2");
    expect(dlgLoanSetText(["ln_1", "ln_10", "ln_2", "ln_2"])).toBe("ln_1\nln_10\nln_2");
  });

  it("takes the three forms of para 23", () => {
    const [, good] = CASES.DLGInvocationSettled;
    for (const method of DLG_FORMS)
      expect(DLG_EVENTS.DLGInvocationSettled.schema.safeParse({ ...good, method }).success).toBe(
        true,
      );
  });
});
