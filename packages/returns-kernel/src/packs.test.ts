import { canonicalDigest } from "@infrabyx/crypto";
import { PACK_MANIFEST, shippedFormatPacks } from "@infrabyx/returns-packs";
import { describe, expect, it } from "vitest";
import {
  ReturnsKernelError,
  calendarDate,
  checkFormatPack,
  loadFormatPacks,
  selectFormatPack,
  type FormatPack,
} from "./index.js";

const refused = (fn: () => unknown, reason: string) => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ReturnsKernelError);
    expect((e as ReturnsKernelError).reason).toBe(reason);
    expect((e as ReturnsKernelError).status).toBe(422);
    return e as ReturnsKernelError;
  }
  throw new Error(`expected a ${reason} refusal`);
};

describe("format packs", () => {
  const packs = loadFormatPacks(canonicalDigest);

  it("loads every shipped pack, checked against the manifest, frozen", () => {
    expect(packs.map((p) => p.id).sort()).toEqual([
      "rbi-wdld-358",
      "ucrf-commercial-3.10",
      "ucrf-commercial-3.11",
      "ucrf-consumer-3.74",
      "ucrf-consumer-3.75",
    ]);
    for (const p of packs) {
      expect(p.sha256).toBe(PACK_MANIFEST.packs.find((m) => m.id === p.id)?.sha256);
      expect(Object.isFrozen(p)).toBe(true);
      expect(Object.isFrozen(p.effective.cics.cibil)).toBe(true);
    }
  });

  it("carries the field counts of each version (GS 37 in 3.10, 38 in 3.11; owner R1-D-401 (3)(b))", () => {
    const counts = (id: string) => {
      const p = packs.find((x) => x.id === id);
      if (p?.kind !== "commercial") throw new Error(id);
      return Object.fromEntries(Object.entries(p.segments).map(([s, v]) => [s, v.fields.length]));
    };
    const base = { HD: 7, BS: 27, AS: 17, RS: 39, CR: 45, SS: 7, CD: 8, TS: 4 };
    expect(counts("ucrf-commercial-3.10")).toEqual({ ...base, GS: 37 });
    expect(counts("ucrf-commercial-3.11")).toEqual({ ...base, GS: 38 });
    const c310 = packs.find((x) => x.id === "ucrf-commercial-3.10");
    if (c310?.kind !== "commercial") throw new Error("3.10");
    expect(c310.segments.CR.fields[33]?.name).toBe("Bank Remark Code");
    expect(c310.segments.GS.fields[34]?.name).toBe("Fax Area Code");
    expect(c310.segments.GS.fields[36]?.workbookLabel).toBe("Filler");
    const c375 = packs.find((x) => x.id === "ucrf-consumer-3.75");
    if (c375?.kind !== "consumer") throw new Error("3.75");
    expect(c375.headerLength).toBe(146);
    expect(c375.segmentOrder).toEqual(["PN", "ID", "PT", "EC", "PA", "TL"]);
  });

  it("refuses a pack whose SHA-256 differs from the manifest's, or which fails the schema", () => {
    const [first] = shippedFormatPacks();
    const entry = PACK_MANIFEST.packs.find((m) => m.file === first?.file);
    const data = first?.data as { title: string; cycles: unknown };
    expect(checkFormatPack(data, entry?.sha256 ?? "", canonicalDigest).id).toBe(entry?.id);
    data.title = "Commercial UCRF 3.10 (edited)";
    expect(
      refused(() => checkFormatPack(data, entry?.sha256 ?? "", canonicalDigest), "pack_invalid")
        .field,
    ).toBe("sha256");
    data.cycles = "ME";
    expect(
      refused(() => checkFormatPack(data, canonicalDigest(data), canonicalDigest), "pack_invalid")
        .field,
    ).toBe("cycles");
    expect(
      refused(
        () => checkFormatPack({ ...(data as object), extra: 1 }, "0".repeat(64), canonicalDigest),
        "pack_invalid",
      ).message,
    ).toMatch(/schema/);
    const [, second] = shippedFormatPacks();
    const backwards = second?.data as { effective: { cics: { crif: object } } };
    backwards.effective.cics.crif = { from: "2027-03-01", until: "2027-02-28" };
    expect(
      refused(
        () => checkFormatPack(backwards, canonicalDigest(backwards), canonicalDigest),
        "pack_invalid",
      ).field,
    ).toBe("effective.cics.crif");
  });

  it("refuses a digest function that is not SHA-256 of canonical JSON", () => {
    refused(() => loadFormatPacks(() => "0".repeat(64)), "pack_invalid");
    refused(() => loadFormatPacks((v) => JSON.stringify(v)), "pack_invalid");
    refused(
      () =>
        loadFormatPacks(() => {
          throw new Error("no hash");
        }),
      "pack_invalid",
    );
  });

  it("chooses the pack in force by reference date and CIC (3.11 from 1 March 2027, [VERIFY])", () => {
    expect(selectFormatPack(packs, "commercial", "2026-11-30").id).toBe("ucrf-commercial-3.10");
    expect(selectFormatPack(packs, "commercial", "2027-02-28", "cibil").id).toBe(
      "ucrf-commercial-3.10",
    );
    expect(selectFormatPack(packs, "commercial", "2027-03-01").id).toBe("ucrf-commercial-3.11");
    expect(selectFormatPack(packs, "consumer", "2027-03-01", "crif").formatVersion).toBe("3.75");
    expect(selectFormatPack(packs, "consumer", "2026-11-30").id).toBe("ucrf-consumer-3.74");
    expect(selectFormatPack(packs, "consumer", "2027-02-28", "experian").formatVersion).toBe(
      "3.74",
    );
  });

  it("refuses when no pack is in force or more than one is", () => {
    const without374 = packs.filter((p) => p.id !== "ucrf-consumer-3.74");
    expect(
      refused(() => selectFormatPack(without374, "consumer", "2026-11-30"), "pack_not_in_force")
        .message,
    ).toMatch(/no consumer pack/);
    const twice = [
      ...packs,
      { ...packs.find((p) => p.id === "ucrf-commercial-3.11"), id: "copy" } as FormatPack,
    ];
    expect(
      refused(() => selectFormatPack(twice, "commercial", "2027-04-01"), "pack_not_in_force")
        .message,
    ).toMatch(/2 commercial packs/);
  });

  it("needs the pack in force at all four CICs when no CIC is named", () => {
    const later = packs.map((p) =>
      p.id === "ucrf-commercial-3.11"
        ? ({
            ...p,
            effective: {
              cics: { ...p.effective.cics, experian: { from: "2027-04-01", until: null } },
            },
          } as FormatPack)
        : p.id === "ucrf-commercial-3.10"
          ? ({
              ...p,
              effective: {
                cics: { ...p.effective.cics, experian: { from: null, until: "2027-03-31" } },
              },
            } as FormatPack)
          : p,
    );
    expect(selectFormatPack(later, "commercial", "2027-03-15", "cibil").id).toBe(
      "ucrf-commercial-3.11",
    );
    expect(selectFormatPack(later, "commercial", "2027-03-15", "experian").id).toBe(
      "ucrf-commercial-3.10",
    );
    refused(() => selectFormatPack(later, "commercial", "2027-03-15"), "pack_not_in_force");
  });

  it("refuses a date that is not a calendar date and an unknown CIC", () => {
    expect(calendarDate("2028-02-29", "d")).toBe("2028-02-29");
    for (const d of ["2027-02-29", "30-11-2026", "2026-11-31", "20261130", ""])
      expect(refused(() => selectFormatPack(packs, "commercial", d), "input_invalid").field).toBe(
        "referenceDate",
      );
    refused(
      () => selectFormatPack(packs, "commercial", "2026-11-30", "transunion" as never),
      "input_invalid",
    );
  });
});
