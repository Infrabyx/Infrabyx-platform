import { canonicalDigest } from "@infrabyx/crypto";
import { describe, expect, it } from "vitest";
import { PACK_MANIFEST, shippedFormatPacks } from "./index.js";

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
});
