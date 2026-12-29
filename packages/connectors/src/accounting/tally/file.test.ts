// The file for TallyPrime (R1-D-764), read back with the agent's own strict reader.
import { describe, expect, it } from "vitest";
import {
  field,
  findAll,
  parseXml,
  rupeesToPaise,
  TallyClient,
  type FetchLike,
} from "@infrabyx/tally-agent";
import type { JournalBatch, JournalEntry } from "@infrabyx/contracts/ports";
import { tallyFile } from "./file.js";

const entry = (reference: string, over: Partial<JournalEntry> = {}): JournalEntry => ({
  voucherType: "Journal",
  date: "2026-12-31",
  reference,
  narration: 'Interest & charges <December> "₹"',
  lines: [
    { ledger: "Interest receivable", side: "debit", amountPaise: 123_456, costCentre: "पुणे" },
    { ledger: "Interest income", side: "credit", amountPaise: 123_456 },
  ],
  ...over,
});
const batch = (journalId: string, ...entries: JournalEntry[]): JournalBatch => ({
  journalId,
  initiatedBy: { type: "service", id: "svc_books" },
  entries,
});
const text = (b: Uint8Array) => new TextDecoder().decode(b);

describe("tallyFile", () => {
  it("writes balanced vouchers with the signs, dates and ids of the agent", () => {
    const f = tallyFile({
      company: "Sample & Sons",
      batches: [batch("jnl_0001", entry("V/1"), entry("V/2", { date: "2026-12-01" }))],
    });
    const doc = parseXml(text(f.body));
    expect(findAll(doc, "SVCURRENTCOMPANY")[0]!.text).toBe("Sample & Sons");
    const vouchers = findAll(doc, "VOUCHER");
    expect(vouchers.map((v) => v.attrs["REMOTEID"])).toEqual([
      "ipb:jnl_0001:V/1",
      "ipb:jnl_0001:V/2",
    ]);
    expect(vouchers.every((v) => v.attrs["ACTION"] === "Create")).toBe(true);
    expect(field(vouchers[0]!, "DATE")).toBe("20261231");
    expect(field(vouchers[0]!, "NARRATION")).toBe('Interest & charges <December> "₹"');
    const lines = findAll(vouchers[0]!, "ALLLEDGERENTRIES.LIST").map((l) => [
      field(l, "ISDEEMEDPOSITIVE"),
      rupeesToPaise(field(l, "AMOUNT")!),
    ]);
    expect(lines).toEqual([
      ["Yes", -123_456],
      ["No", 123_456],
    ]);
    expect(f).toMatchObject({
      vouchers: 2,
      totalPaise: 246_912,
      from: "2026-12-01",
      to: "2026-12-31",
      ledgers: ["Interest income", "Interest receivable"],
      costCentres: ["पुणे"],
      voucherTypes: ["Journal"],
    });
  });

  it("is the very message that the agent sends", async () => {
    let sent = "";
    const fetch: FetchLike = (_url, init) => {
      sent = init.body;
      return Promise.reject(new Error("no answer"));
    };
    const e = entry("V/1", { narration: "Plain" });
    e.lines[0] = { ...e.lines[0]!, costCentre: "Pune" };
    await new TallyClient({ url: "http://127.0.0.1:9000", fetch }).create(
      "Sample",
      "ipb:jnl_0001:V/1",
      e,
    );
    expect(text(tallyFile({ company: "Sample", batches: [batch("jnl_0001", e)] }).body)).toBe(sent);
  });

  it("gives the same bytes again, and only ASCII", () => {
    const o = { company: "Sample", batches: [batch("jnl_0001", entry("V/1"))] };
    const [a, b] = [tallyFile(o), tallyFile(o)];
    expect(a.sha256).toBe(b.sha256);
    expect(a.body.every((c) => c < 0x7f)).toBe(true);
    expect(text(a.body)).toContain("&#8377;");
  });

  it("writes nothing when one voucher is wrong", () => {
    const off = entry("V/2");
    off.lines[1] = { ...off.lines[1]!, amountPaise: 123_455 };
    const good = batch("jnl_0001", entry("V/1"));
    for (const [company, batches] of [
      ["Sample", [batch("jnl_0001", entry("V/1"), off)]],
      ["Sample", [batch("jnl_0001", entry("V/1"), entry("V/1"))]],
      ["Sample", [good, good]],
      ["Sample", []],
      ["Sample", [{ ...good, initiatedBy: { type: "agent", id: "vidhi" } }]],
      ["", [good]],
      [" Sample", [good]],
      ["Sam\nple", [good]],
    ] as const)
      expect(() => tallyFile({ company, batches })).toThrow(
        expect.objectContaining({ code: expect.stringMatching(/^IPB-(UX-004|SEC-004)$/) }),
      );
  });

  it("refuses a sign that XML cannot carry, and two vouchers with one id", () => {
    for (const bad of ["\ud800", "\ufffe", "\uffff"])
      expect(() =>
        tallyFile({
          company: "Sample",
          batches: [batch("jnl_0001", entry("V/1", { narration: `A${bad}B` }))],
        }),
      ).toThrow(expect.objectContaining({ code: "IPB-UX-004" }));
    // A whole character beyond the first plane is written as one number.
    const f = tallyFile({
      company: "Sample",
      batches: [batch("jnl_0001", entry("V/1", { narration: "\u{1f600}" }))],
    });
    expect(text(f.body)).toContain("&#128512;");
    expect(() =>
      tallyFile({
        company: "Sample",
        batches: [batch("jnl_0001", entry("A:V1")), batch("jnl_0001:A", entry("V1"))],
      }),
    ).toThrow(/same id/);
  });

  it("holds 10,000 vouchers and not one more", () => {
    const many = (n: number) =>
      Array.from({ length: Math.ceil(n / 1000) }, (_, i) =>
        batch(
          `jnl_${String(i).padStart(4, "0")}`,
          ...Array.from({ length: Math.min(1000, n - i * 1000) }, (_x, k) => entry(`V/${k}`)),
        ),
      );
    expect(tallyFile({ company: "Sample", batches: many(10_000) }).vouchers).toBe(10_000);
    expect(() => tallyFile({ company: "Sample", batches: many(10_001) })).toThrow(/10000/);
  });
});
