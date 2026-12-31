// The daily comparison by itself (step 3; R1-D-784): each difference that it finds, and what it leaves
// alone. The database half is in `payout-comparison.int.test.ts`. Invented data.
import { describe, expect, it } from "vitest";
import { comparePayouts, type PayoutStanding, type PayoutStatementLine } from "../comparison.js";

const TO = "2026-12-20";
const ID = `ipbp_${"a1".repeat(16)}`;
const UTR = "HDFCN52026121200";
const payout = (over: Partial<PayoutStanding> = {}): PayoutStanding => ({
  payoutId: ID,
  amountMinor: 500_00,
  createdOn: "2026-12-12",
  sentOn: "2026-12-12",
  state: "settled",
  since: "2026-12-12",
  utr: UTR,
  lines: [],
  ...over,
});
let n = 0;
const line = (over: Partial<PayoutStatementLine> = {}): PayoutStatementLine => ({
  lineRef: `l${++n}`,
  bookedOn: "2026-12-12",
  direction: "debit",
  amountMinor: 500_00,
  utr: UTR,
  ...over,
});
const credit = (over: Partial<PayoutStatementLine> = {}) =>
  line({ direction: "credit", bookedOn: "2026-12-14", ...over });
const compare = (payouts: PayoutStanding[], lines: PayoutStatementLine[] = []) =>
  comparePayouts({ to: TO, payouts, lines });
const found = (p: PayoutStanding, lines: PayoutStatementLine[] = []) =>
  compare([p], lines).found.map((d) => d.kind);

describe("the daily comparison of payouts", () => {
  it("finds nothing when each payout has its line, and gives the line to keep", () => {
    const one = line({ text: "NEFT TO ASHA RAO" });
    const r = compare([payout()], [one]);
    expect(r).toMatchObject({ found: [], held: 0 });
    const { lineRef, bookedOn, direction, amountMinor } = one;
    expect(r.matched).toEqual([
      { payoutId: ID, line: { lineRef, bookedOn, direction, amountMinor } },
    ]);
    // By the bank's reference in the text, or by our own number.
    expect(found(payout(), [line({ utr: null, text: `NEFT-${UTR}-ANYNAME` })])).toEqual([]);
    const remark = ID.replace("_", "").toUpperCase();
    expect(found(payout({ utr: null }), [line({ utr: null, text: `NEFT/${remark}/x` })])).toEqual(
      [],
    );
  });

  it("tells a debit that no payout explains, and leaves other credits alone", () => {
    const stray = line({ utr: "OTHER00000001", text: "to somebody" });
    const lines = [line(), stray, credit({ utr: "IN000000000001" })];
    expect(compare([payout()], lines).found).toEqual([
      {
        kind: "unknown_debit",
        payoutId: null,
        lineRef: stray.lineRef,
        bookedOn: stray.bookedOn,
        expectedMinor: null,
        foundMinor: 500_00,
      },
    ]);
  });

  it("tells a second debit, also when the first came in a statement of long ago", () => {
    const second = line({ bookedOn: "2026-12-14" });
    expect(compare([payout()], [second, line()]).found).toMatchObject([
      { kind: "paid_twice", lineRef: second.lineRef, payoutId: ID },
    ]);
    const first = line({ bookedOn: "2026-08-01" });
    const old = payout({ createdOn: "2026-08-01", sentOn: "2026-08-01", lines: [first] });
    expect(compare([old], [second]).found).toMatchObject([
      { kind: "paid_twice", lineRef: second.lineRef },
    ]);
    // The line that was kept already is the same line.
    expect(compare([old], [first])).toMatchObject({ found: [], matched: [] });
    // The same number on another day is another line: some banks begin again each month.
    expect(compare([old], [{ ...first, bookedOn: "2026-12-14" }]).found.map((d) => d.kind)).toEqual(
      ["paid_twice"],
    );
  });

  it("tells the first debit that names a payout when it comes too late to be the first", () => {
    const l = line({ bookedOn: "2026-12-18" });
    expect(compare([payout()], [l]).found).toMatchObject([
      { kind: "late_debit", lineRef: l.lineRef, foundMinor: 500_00 },
    ]);
    expect(found(payout({ sentOn: "2026-12-13" }), [l])).toEqual([]);
  });

  it("names the same line in each run, in whatever order the lines come", () => {
    const [nine, ten] = [line({ lineRef: "9" }), line({ lineRef: "10" })];
    const one = compare([payout()], [nine, ten]).found;
    expect(one).toMatchObject([{ kind: "paid_twice", lineRef: "9" }]);
    expect(compare([payout()], [ten, nine]).found).toEqual(one);
    expect(compare([payout({ lines: [nine, ten] })]).found).toEqual(one);
    const back = [credit({ lineRef: "8" }), credit({ lineRef: "7" })];
    const lines = (c: PayoutStatementLine[]) => compare([payout()], [line(), ...c]).found;
    expect(lines(back)).toMatchObject([{ kind: "returned_unnoticed", lineRef: "7" }]);
    expect(lines([...back].reverse())).toEqual(lines(back));
  });

  it("gives a reference that two payouts share to the one of that amount without a debit", () => {
    const other = payout({ payoutId: `ipbp_${"b2".repeat(16)}` });
    expect(compare([payout(), other], [line(), line()]).found).toEqual([]);
  });

  it("tells another amount, and a charge that names a payment is not a second payment", () => {
    expect(compare([payout()], [line({ amountMinor: 501_00 })]).found).toMatchObject([
      { kind: "amount_differs", expectedMinor: 500_00, foundMinor: 501_00 },
    ]);
    const charge = line({ amountMinor: 5_90 });
    for (const lines of [
      [line(), charge],
      [charge, line()],
    ])
      expect(compare([payout()], lines).found).toMatchObject([
        { kind: "unknown_debit", payoutId: ID, lineRef: charge.lineRef, foundMinor: 5_90 },
      ]);
  });

  it("does not believe 'failed' when the bank paid and does not give it back", () => {
    const p = payout({ state: "failed" });
    expect(found(p)).toEqual([]);
    expect(found(p, [line()])).toEqual(["failed_but_paid"]);
    expect(found(p, [line(), credit()])).toEqual([]);
    expect(found(p, [line(), credit({ amountMinor: 1_00 })])).toEqual(["failed_but_paid"]);
    // A charge does not come back, and is told by itself.
    const charge = line({ amountMinor: 5_90 });
    for (const state of ["failed", "reversed"] as const)
      expect(found(payout({ state }), [line(), charge, credit()])).toEqual(["unknown_debit"]);
    // It may still come back.
    expect(found(p, [line({ bookedOn: "2026-12-16" })])).toEqual([]);
  });

  it("misses a line only when it had time to come", () => {
    expect(found(payout())).toEqual(["paid_but_missing"]);
    expect(found(payout({ sentOn: "2026-12-15" }))).toEqual(["paid_but_missing"]);
    expect(found(payout({ sentOn: "2026-12-16" }))).toEqual([]);
  });

  it("looks for the money of a return, five days after the vendor said it, however late", () => {
    const lines = [line({ bookedOn: "2026-10-01" })];
    const p = payout({ state: "reversed", sentOn: "2026-10-01", since: "2026-12-15", lines });
    expect(found(p)).toEqual(["return_missing"]);
    expect(found({ ...p, since: "2026-12-16" })).toEqual([]);
    expect(found(p, [credit()])).toEqual([]);
    for (const state of ["settled", "processing", "unshown", "silent"] as const)
      expect(found(payout({ state }), [line(), credit()])).toEqual(["returned_unnoticed"]);
  });

  it("tells what is open for too long, with what the bank shows, in true words", () => {
    const old = { utr: null };
    const late = { utr: null, createdOn: "2026-12-16", sentOn: "2026-12-16" };
    const ours = line({ utr: null, text: ID });
    for (const [state, nothing, debit] of [
      ["accepted", "open_too_long", "open_too_long"],
      ["processing", "open_too_long", "open_too_long"],
      ["unshown", "never_left", "open_too_long"],
      ["silent", "no_answer", "no_answer"],
    ] as const) {
      expect(compare([payout({ ...old, state })]).found).toMatchObject([
        { kind: nothing, foundMinor: null, lineRef: null },
      ]);
      expect(compare([payout({ ...old, state })], [ours]).found).toMatchObject([
        { kind: debit, foundMinor: 500_00, lineRef: null },
      ]);
      expect(found(payout({ ...late, state }))).toEqual([]);
    }
  });

  it("tells at once what needs a person", () => {
    const today = { utr: null, createdOn: TO, sentOn: TO };
    expect(found(payout({ ...today, state: "mismatch" }))).toEqual(["vendor_mismatch"]);
    expect(found(payout({ ...today, state: "seen_before" }))).toEqual(["seen_before"]);
  });

  it("holds a debit for a payout without a reference, but only one that can be its own", () => {
    const p = payout({ state: "silent", utr: null, createdOn: "2026-12-17", sentOn: "2026-12-17" });
    const debit = (over = {}) =>
      line({ utr: null, text: "no number of ours", bookedOn: "2026-12-18", ...over });
    expect(compare([p], [debit()])).toMatchObject({ found: [], held: 1 });
    // One for each payout; another amount; before it was sent; and never longer than five days.
    expect(compare([p], [debit(), debit()])).toMatchObject({
      found: [{ kind: "unknown_debit" }],
      held: 1,
    });
    // A statement may begin with the newest line.
    const later = { ...p, payoutId: `ipbp_${"c3".repeat(16)}`, createdOn: "2026-12-19" };
    const newestFirst = [debit({ bookedOn: "2026-12-19" }), debit()];
    for (const payouts of [
      [p, later],
      [later, p],
    ])
      expect(compare(payouts, newestFirst)).toMatchObject({ found: [], held: 2 });
    expect(found(p, [debit({ amountMinor: 999_99 })])).toEqual(["unknown_debit"]);
    expect(found(p, [debit({ bookedOn: "2026-12-16" })])).toEqual(["unknown_debit"]);
    expect(found({ ...p, createdOn: "2026-12-15" }, [debit()])).toEqual(["unknown_debit"]);
    for (const state of ["settled", "failed", "reversed"] as const)
      expect(found({ ...p, state }, [debit()])).toEqual(["unknown_debit"]);
  });
});
