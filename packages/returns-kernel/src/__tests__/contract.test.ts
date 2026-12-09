// `@infrabyx/returns-kernel` passes its own contract cases (R1 returns-kernel plan §3.4): the
// reference adapter below is the one a product writes over the package; a product's own pipeline
// gets one of the same shape. A file one byte out, or a finding at another record, fails the case.
import { readFileSync } from "node:fs";
import { canonicalDigest, sha256Hex } from "@infrabyx/crypto";
import {
  RETURNS_KERNEL_GOLDEN,
  defineReturnsKernelSuite,
  returnsKernelContractCases,
  type ReturnsCaseCell,
  type ReturnsCommercialCaseInput,
  type ReturnsKernelUnderTest,
} from "@infrabyx/testing";
import { Decimal } from "decimal.js";
import { expect, it } from "vitest";
import { normCommercialFields } from "../commercial/named.js";
import {
  checkConsumerFile,
  commercialFanOut,
  commercialIncremental,
  consumerFile,
  incrementalReasonsCsv,
  loadFormatPacks,
  selectFormatPack,
  type CellValue,
  type CommercialDataSegment,
  type CommercialFileInput,
  type CommercialFormatPack,
  type ConsumerFormatPack,
} from "../index.js";
import { consumerRecordsFromCsv } from "./csv.js";

const packs = loadFormatPacks(canonicalDigest);
const packById = (id: string) => {
  const p = packs.find((x) => x.id === id);
  if (!p) throw new Error(`no pack ${id}`);
  return p;
};
/**
 * The consumer cases are written with Consumer 3.75's field list on a date reported before it is in
 * force (3.74's table is the owner's to give, R1-D-401 (3)); the adapter lifts the pack's dates.
 */
const always = { from: null, until: null };
const lifted = (id: string): ConsumerFormatPack => ({
  ...(packById(id) as ConsumerFormatPack),
  effective: { cics: { cibil: always, crif: always, equifax: always, experian: always } },
});

const cell = (c: ReturnsCaseCell): CellValue =>
  c === null || typeof c === "string"
    ? c
    : "n" in c
      ? new Decimal(c.n)
      : { date: c.d.slice(0, 10) };

function commercialInput(w: ReturnsCommercialCaseInput): CommercialFileInput {
  return {
    pack: selectFormatPack(packs, "commercial", w.referenceDate),
    createdOn: w.createdOn,
    referenceDate: w.referenceDate,
    cycle: w.cycle,
    records: w.rows.map((r) => ({
      accountKey: r.accountKey,
      segment: r.segment as CommercialDataSegment,
      fields: r.cells.map(cell),
    })),
  };
}

const reference: ReturnsKernelUnderTest = {
  commercialFanOut(w) {
    return Object.values(commercialFanOut({ ...commercialInput(w), members: w.members }));
  },
  commercialIncremental(w) {
    const r = commercialIncremental({
      ...commercialInput(w),
      members: w.members,
      previous: w.previous.bytes,
    });
    return {
      files: Object.values(r.files),
      reasonsCsv: { fileName: r.reasonsFileName, bytes: incrementalReasonsCsv(r) },
      missing: r.missing,
    };
  },
  commercialFields(pack, segment, values) {
    const r = normCommercialFields(
      packById(pack) as CommercialFormatPack,
      segment as CommercialDataSegment,
      values.map(cell),
    );
    return { fields: r.fields, findings: r.findings };
  },
  consumerFile(c) {
    const f = consumerFile({
      pack: lifted(c.pack),
      cic: "cibil",
      member: c.member,
      referenceDate: c.referenceDate,
      createdAt: c.createdAt,
      cycle: c.cycle,
      recordPerLine: c.recordPerLine,
      records: consumerRecordsFromCsv(c.csv),
    });
    return f;
  },
  checkConsumerFile(pack, bytes) {
    return checkConsumerFile(bytes, { pack: lifted(pack) });
  },
};

const cases = returnsKernelContractCases(reference);
defineReturnsKernelSuite("@infrabyx/returns-kernel (reference adapter)", () => reference, cases);

it("the golden data in @infrabyx/testing is generated from these fixtures (scripts/contract-cases.mjs)", () => {
  const sums = readFileSync(new URL("../../test/fixtures/SHA256SUMS", import.meta.url));
  expect(RETURNS_KERNEL_GOLDEN.fixtures).toBe(sha256Hex(new Uint8Array(sums)));
});
