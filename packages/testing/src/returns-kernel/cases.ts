// Contract cases for the returns kernel (R1 returns-kernel plan §3.4; ComplyCl P11 FR-P11-04): the
// golden fixtures of `@infrabyx/returns-kernel` (the owner's Returns Desk oracle, rounding half up,
// R1-D-401 (2)) as named cases, so that Finbyx and ComplyCl run them in their own CI against what
// they file with. A kernel or pack upgrade that changes a golden output fails there until the
// fixture change is approved.
//
// The product writes an adapter of the shape below over its own pipeline or over the package (the
// package's own adapter is its `contract.test.ts`); the cases cover the methods it has. Inputs cross
// as plain data (a number as `{ n: "<decimal>" }`, a date as `{ d: "<ISO date>" }`, so no float and
// no Decimal library crosses), outputs as bytes. Findings are compared by code and position, never
// by message or value (R1-D-401 (5)).
import { describe, expect, it } from "vitest";
import type { ContractCase } from "../contract.js";
import { RETURNS_KERNEL_GOLDEN } from "./golden-data.js";

type Awaitable<T> = T | Promise<T>;

/** A workbook cell: text, a number as its decimal text, a date, or empty. */
export type ReturnsCaseCell = string | { readonly n: string } | { readonly d: string } | null;

export interface ReturnsCaseFinding {
  readonly code: string;
  readonly severity: "error" | "warning";
  readonly line?: number;
  readonly record?: number;
  readonly segment?: string;
  readonly field?: number;
}

export interface ReturnsCaseFile {
  readonly fileName: string;
  readonly bytes: Uint8Array;
}

/** A commercial workbook: segment rows (field 2 on) of one reference date, and each CIC's member ID. */
export interface ReturnsCommercialCaseInput {
  readonly referenceDate: string;
  readonly createdOn: string;
  readonly cycle: string;
  readonly members: Readonly<Record<"cibil" | "crif" | "equifax" | "experian", string>>;
  readonly rows: readonly {
    readonly accountKey: string;
    readonly segment: string;
    readonly cells: readonly ReturnsCaseCell[];
  }[];
}

/**
 * Consumer rows as the CSV a product would import (headings as the oracle reads them), for one
 * member and date reported. The fixtures' date reported (30 Nov 2026) is before Consumer 3.75 is in
 * force; the cases are written with its field list (`pack`), so an adapter over the package uses
 * that pack whatever its dates.
 */
export interface ReturnsConsumerCaseInput {
  readonly pack: string;
  readonly referenceDate: string;
  readonly createdAt: string;
  readonly cycle: string;
  readonly recordPerLine: boolean;
  readonly member: { readonly id: string; readonly shortName: string };
  readonly csv: string;
}

export interface ReturnsKernelUnderTest {
  /** The commercial file for each of the four CICs, with each file's own checks. */
  commercialFanOut?(
    input: ReturnsCommercialCaseInput,
  ): Awaitable<readonly (ReturnsCaseFile & { readonly findings: readonly ReturnsCaseFinding[] })[]>;
  /** The weekly incremental files against the previous cycle's file, and the reasons CSV. */
  commercialIncremental?(
    input: ReturnsCommercialCaseInput & { readonly previous: ReturnsCaseFile },
  ): Awaitable<{
    readonly files: readonly ReturnsCaseFile[];
    readonly reasonsCsv: ReturnsCaseFile;
    readonly missing: readonly string[];
  }>;
  /** One segment row from its values in the pack's field order (the named-fields level's formatting). */
  commercialFields?(
    pack: string,
    segment: string,
    values: readonly ReturnsCaseCell[],
  ): Awaitable<{
    readonly fields: readonly string[];
    readonly findings: readonly ReturnsCaseFinding[];
  }>;
  /** The consumer file for one member: records with an error left out, identical ones written once. */
  consumerFile?(input: ReturnsConsumerCaseInput): Awaitable<
    ReturnsCaseFile & {
      readonly findings: readonly ReturnsCaseFinding[];
      readonly duplicates: readonly number[];
    }
  >;
  /** A consumer file read back and checked against its header's date reported. */
  checkConsumerFile?(pack: string, file: Uint8Array): Awaitable<readonly ReturnsCaseFinding[]>;
}

const G = RETURNS_KERNEL_GOLDEN;
const utf8 = (s: string) => new TextEncoder().encode(s);
const same = (got: Uint8Array, want: string, what: string) =>
  expect(
    Buffer.from(got).equals(Buffer.from(utf8(want))),
    `${what} differs from the golden file`,
  ).toBe(true);
const byPosition = (f: readonly ReturnsCaseFinding[]) =>
  f.map((x) => [x.record ?? x.line ?? null, x.code, x.severity]);

/** The cases for the methods `kernel` has. */
export function returnsKernelContractCases(
  kernel: ReturnsKernelUnderTest,
): Array<ContractCase<ReturnsKernelUnderTest>> {
  const cases: Array<ContractCase<ReturnsKernelUnderTest>> = [];
  if (kernel.commercialFanOut)
    cases.push({
      name: "CIC commercial: the month-end file of 30 Nov 2026 for each of the four CICs, byte for byte, with its checks",
      async run(k) {
        const got = await k.commercialFanOut!(
          G.commercial.monthEnd.input as ReturnsCommercialCaseInput,
        );
        const want = G.commercial.monthEnd.files;
        expect(got.map((f) => f.fileName).sort()).toEqual(want.map((f) => f.fileName));
        for (const w of want) {
          const f = got.find((x) => x.fileName === w.fileName)!;
          same(f.bytes, w.text, w.fileName);
          expect(byPosition(f.findings), w.fileName).toEqual(
            byPosition(w.findings as readonly ReturnsCaseFinding[]),
          );
        }
      },
    });
  if (kernel.commercialIncremental)
    cases.push({
      name: "CIC commercial: the W1 incremental files of 9 Dec 2026 (reasons (a) to (d), an account missing), byte for byte",
      async run(k) {
        const w = G.commercial.weekly;
        const got = await k.commercialIncremental!({
          ...(w.input as ReturnsCommercialCaseInput),
          previous: { fileName: w.previous.fileName, bytes: utf8(w.previous.text) },
        });
        expect(got.files.map((f) => f.fileName).sort()).toEqual(w.files.map((f) => f.fileName));
        for (const f of w.files)
          same(got.files.find((x) => x.fileName === f.fileName)!.bytes, f.text, f.fileName);
        expect(got.reasonsCsv.fileName).toBe(w.reasonsCsv.fileName);
        same(got.reasonsCsv.bytes, w.reasonsCsv.text, w.reasonsCsv.fileName);
        expect([...got.missing]).toEqual([...w.missing]);
      },
    });
  if (kernel.commercialFields)
    cases.push({
      name: `CIC commercial: ${G.commercial.norm.cases.length} segment rows formatted field by field (dates, whole rupees half up, codes, text, lengths)`,
      async run(k) {
        for (const c of G.commercial.norm.cases) {
          const got = await k.commercialFields!(
            G.commercial.norm.pack,
            c.segment,
            c.values as readonly ReturnsCaseCell[],
          );
          expect([...got.fields], c.segment).toEqual([...c.fields]);
          expect(
            got.findings.map((f) => [f.code, f.severity]),
            c.segment,
          ).toEqual(c.findings.map((f) => [f.code, f.severity]));
        }
      },
    });
  if (kernel.consumerFile)
    for (const c of G.consumer.files)
      cases.push({
        name: `CIC consumer (${c.name}): the TUDF file, byte for byte, with each record's findings and the duplicates`,
        async run(k) {
          const got = await k.consumerFile!({ ...c.input, pack: G.consumer.pack });
          expect(got.fileName).toBe(c.file.fileName);
          same(got.bytes, c.file.text, c.file.fileName);
          expect(byPosition(got.findings)).toEqual(
            byPosition(c.findings as readonly ReturnsCaseFinding[]),
          );
          expect([...got.duplicates]).toEqual([...c.duplicates]);
        },
      });
  if (kernel.checkConsumerFile)
    for (const c of G.consumer.checks)
      cases.push({
        name: `CIC consumer (${c.name}): a file holding rejected records read back and checked, ${c.findings.length} findings`,
        async run(k) {
          const got = await k.checkConsumerFile!(G.consumer.pack, utf8(c.file.text));
          expect(byPosition(got)).toEqual(byPosition(c.findings as readonly ReturnsCaseFinding[]));
        },
      });
  return cases;
}

/** Registers each case as a vitest test under one suite. */
export function defineReturnsKernelSuite(
  name: string,
  factory: () => Awaitable<ReturnsKernelUnderTest>,
  cases: ReadonlyArray<ContractCase<ReturnsKernelUnderTest>>,
): void {
  describe(`returns kernel contract: ${name}`, () => {
    it("covers at least one golden output", () => expect(cases.length).toBeGreaterThan(0));
    for (const c of cases) it(c.name, async () => c.run(await factory()));
  });
}

export { RETURNS_KERNEL_GOLDEN };
