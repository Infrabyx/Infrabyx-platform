import { canonicalDigest } from "@infrabyx/crypto";
import { describe, expect, it } from "vitest";
import {
  DESK_PACK_MANIFEST,
  PACK_MANIFEST,
  shippedDeskPacks,
  shippedFormatPacks,
} from "./index.js";

describe("@infrabyx/returns-packs", () => {
  it("lists every shipped pack in the manifest, once, with its SHA-256", () => {
    const shipped = shippedFormatPacks();
    expect(PACK_MANIFEST.schema).toBe("infrabyx.returns-packs.manifest/1");
    expect(PACK_MANIFEST.packs.map((p) => p.file).sort()).toEqual(
      shipped.map((p) => p.file).sort(),
    );
    for (const p of shipped) {
      const entry = PACK_MANIFEST.packs.find((m) => m.file === p.file);
      expect(entry, p.file).toBeDefined();
      expect(canonicalDigest(p.data), p.file).toBe(entry?.sha256);
      expect((p.data as { id: string }).id).toBe(entry?.id);
      expect((p.data as { packVersion: string }).packVersion).toBe(entry?.packVersion);
    }
  });

  it("gives a copy: changing it leaves the shipped pack as it was", () => {
    const [first] = shippedFormatPacks();
    (first?.data as { title: string }).title = "changed";
    expect((shippedFormatPacks()[0]?.data as { title: string }).title).not.toBe("changed");
  });

  it("ships Commercial 3.10 (37 GS fields), Commercial 3.11 (38), Consumer 3.74 and 3.75", () => {
    const byId = new Map(
      shippedFormatPacks().map((p) => [(p.data as { id: string }).id, p.data as never]),
    );
    type Seg = { fields: unknown[] };
    const gs = (id: string) =>
      (byId.get(id) as unknown as { segments: Record<string, Seg> }).segments.GS?.fields.length;
    expect(gs("ucrf-commercial-3.10")).toBe(37);
    expect(gs("ucrf-commercial-3.11")).toBe(38);
    expect(byId.has("ucrf-consumer-3.75")).toBe(true);
    expect(byId.has("ucrf-consumer-3.74")).toBe(true);
  });

  it("derives Consumer 3.74 from 3.75 with only 3.75's catalogue changes reversed (its Document History)", () => {
    type Consumer = { codes: Record<string, Record<string, string>>; [k: string]: unknown };
    const byId = new Map(
      shippedFormatPacks().map((p) => [(p.data as { id: string }).id, p.data as Consumer]),
    );
    const c374 = byId.get("ucrf-consumer-3.74") as Consumer;
    const c375 = byId.get("ucrf-consumer-3.75") as Consumer;
    for (const key of ["segments", "segmentOrder", "headerLength", "pinPrefix", "cycles"])
      expect(c374[key], key).toEqual(c375[key]);
    const diff = (name: string) => {
      const a = c374.codes[name] ?? {};
      const b = c375.codes[name] ?? {};
      return {
        only374: Object.keys(a)
          .filter((k) => !(k in b))
          .sort(),
        only375: Object.keys(b)
          .filter((k) => !(k in a))
          .sort(),
        relabelled: Object.keys(a).filter((k) => k in b && a[k] !== b[k]),
      };
    };
    expect(diff("account_types")).toEqual({
      only374: ["40", "41", "42", "43"],
      only375: ["83"],
      relabelled: [],
    });
    expect(diff("ownership")).toEqual({ only374: ["2"], only375: ["6", "7"], relabelled: [] });
    expect(diff("facility_status")).toEqual({ only374: [], only375: ["18", "19"], relabelled: [] });
    for (const name of [
      "address_category",
      "asset_class",
      "id_types",
      "phone_types",
      "states",
      "suit_filed",
    ])
      expect(c374.codes[name], name).toEqual(c375.codes[name]);
    expect(c374.codes.account_types?.["40"]).toBe("Microfinance – Business Loan");
    expect(c374.codes.ownership?.["2"]).toBe(
      "Authorized User (refers to supplementary card holder)",
    );
  });

  it("ships the WD/LD pack transcribed from RBI's Annex I (19 fields) and II (1 to 16, then 18), citing the annex PDFs' SHA-256", () => {
    type Field = { no: number; name: string; max: number };
    type Wdld = {
      kind: string;
      citation: { guideSha256: string; sources: { file: string; sha256: string }[] };
      annexes: Record<"I" | "II", { fields: Field[]; thresholdPaise?: string }>;
      codes: { suit_status: Record<string, string>; asset_class: Record<string, string[]> };
    };
    const wdld = shippedFormatPacks().find((p) => (p.data as { id: string }).id === "rbi-wdld-358")
      ?.data as Wdld;
    expect(wdld.kind).toBe("wdld");
    expect(wdld.citation.guideSha256).toBe(
      "22e907cef7ee9fcb2522a1de85c76da79d8b137183b0f62e1a3ffa8811eb7a6c",
    );
    expect(wdld.citation.sources).toEqual([
      {
        file: "RBI-DOR-2025-26-358-Annex-I.pdf",
        sha256: "e7c6ceeaedfc9c7abcef420d000a2c267a19b692307d0983aac7dfe4bb3ffe3e",
      },
      {
        file: "RBI-DOR-2025-26-358-Annex-II.pdf",
        sha256: "ac73126a8fd3e89d8359743360e076f0f3bd03e828f5f793863760f7edc5b05d",
      },
    ]);
    const I = wdld.annexes.I.fields;
    const II = wdld.annexes.II.fields;
    expect(I.map((f) => f.no)).toEqual(Array.from({ length: 19 }, (_, k) => k + 1));
    expect(II.map((f) => f.no)).toEqual([...Array.from({ length: 16 }, (_, k) => k + 1), 18]);
    expect(I.map((f) => f.max)).toEqual([
      5, 10, 200, 30, 35, 1000, 10, 1000, 8, 2, 5, 5, 1000, 1000, 8, 10, 1000, 21, 10,
    ]);
    expect(II.map((f) => f.max)).toEqual([
      5, 10, 200, 30, 35, 1000, 10, 1000, 8, 2, 1000, 1000, 8, 10, 1000, 21, 10,
    ]);
    expect(I[10]?.name).toBe("Asset Classification");
    expect(II[10]?.name).toBe("Other Member");
    expect(wdld.annexes.I.thresholdPaise).toBe("1000000000");
    expect(wdld.codes.suit_status).toEqual({ "01": "Suit filed", "02": "Non-suit filed" });
    expect(wdld.codes.asset_class).toEqual({
      suit_filed: ["DOUBT", "LOSS", "SUBST", "STD"],
      non_suit_filed: ["DOUBT", "LOSS"],
    });
  });

  it("records the owner's 15 Dec readings of the WD/LD annexes in pack 1.1.0 (R1-D-472)", () => {
    type Wdld = {
      packVersion: string;
      codes: { verify: string };
      annexes: Record<"I" | "II", { notes: string[] }>;
    };
    const wdld = shippedFormatPacks().find((p) => (p.data as { id: string }).id === "rbi-wdld-358")
      ?.data as Wdld;
    expect(wdld.packVersion).toBe("1.1.0");
    expect(PACK_MANIFEST.packs.find((p) => p.id === "rbi-wdld-358")?.packVersion).toBe("1.1.0");
    expect(wdld.codes.verify).toContain("field 11's 'SUBST' governs");
    const I = wdld.annexes.I.notes.join("\n");
    const II = wdld.annexes.II.notes.join("\n");
    expect(I).toContain("unapplied interest");
    expect(I).toContain("'Govt. of India undertaking'");
    expect(I).toContain("exactly 10 characters");
    expect(II).toContain("para 5(15)");
    expect(II).toContain("the product gates Annex II by layer");
    expect(II).toContain("SFTP delivery to the CICs is the product's");
  });
});

describe("the desk packs", () => {
  it("are in a manifest of their own, once, with their SHA-256", () => {
    const shipped = shippedDeskPacks();
    expect(shipped).toHaveLength(2);
    expect(
      shipped.map((p) => {
        const { id, packVersion } = p.data as { id: string; packVersion: string };
        return { file: p.file, id, packVersion, sha256: canonicalDigest(p.data) };
      }),
    ).toEqual(DESK_PACK_MANIFEST.packs);
    // a kernel from before the desk packs reads the other manifest only
    for (const p of shipped) expect(PACK_MANIFEST.packs.map((m) => m.file)).not.toContain(p.file);
  });
});
