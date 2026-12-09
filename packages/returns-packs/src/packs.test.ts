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

  it("ships Commercial 3.10 (37 GS fields), Commercial 3.11 (38) and Consumer 3.75", () => {
    const byId = new Map(
      shippedFormatPacks().map((p) => [(p.data as { id: string }).id, p.data as never]),
    );
    type Seg = { fields: unknown[] };
    const gs = (id: string) =>
      (byId.get(id) as unknown as { segments: Record<string, Seg> }).segments.GS?.fields.length;
    expect(gs("ucrf-commercial-3.10")).toBe(37);
    expect(gs("ucrf-commercial-3.11")).toBe(38);
    expect(byId.has("ucrf-consumer-3.75")).toBe(true);
  });
});
