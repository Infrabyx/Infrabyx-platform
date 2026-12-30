// A short-lived address for a document that is no stored object (PR-FBX-2002; R1-D-794).
import { DocumentRetrieval } from "@infrabyx/contracts/events";
import { describe, expect, it } from "vitest";
import {
  DocumentAddresses,
  type DocumentAddressRow,
  type DocumentAddressStore,
} from "./document-address.js";
import { sha256Hex } from "./hash.js";

const bytes = new TextEncoder().encode("a text that is sealed in the database");
const target = {
  tenantId: "tnt_a",
  documentId: "doc_1",
  version: 2,
  clientId: "client-a",
  sha256: sha256Hex(bytes),
  mediaType: "text/plain",
};
const setup = () => {
  const rows = new Map<string, DocumentAddressRow>();
  const store: DocumentAddressStore = {
    put: async (r) => void rows.set(r.tokenSha256, r),
    find: async (h) => rows.get(h),
  };
  let at = new Date("2026-12-30T10:00:00Z");
  const addresses = new DocumentAddresses({
    store,
    base: "https://api.example.in/v1/document-files/",
    now: () => at,
  });
  return { rows, store, addresses, wait: (s: number) => (at = new Date(at.getTime() + s * 1000)) };
};
const tokenOf = (url: string) => url.slice(url.lastIndexOf("/") + 1);

describe("DocumentAddresses (PR-FBX-2002)", () => {
  it("gives the address fields of DocumentRetrieval, and keeps the hash of the token only", async () => {
    const { addresses, rows } = setup();
    const a = await addresses.issue(target);
    const answer = { document_id: "doc_1", version: 2, sha256: target.sha256, ...a };
    const parsed = DocumentRetrieval.safeParse({
      ...answer,
      jws: "eyJhbGciOiJFUzI1NiJ9..c2lnbmF0dXJl",
      data_residency: "IN",
    });
    const addressIssues = (parsed.error?.issues ?? []).filter((i) => i.path[0] !== "jws");
    expect(addressIssues).toEqual([]);
    expect(JSON.stringify([...rows])).not.toContain(tokenOf(a.url));
    expect((await addresses.issue(target)).url).not.toBe(a.url);
  });

  it("opens for its own client until it is over, and says no more than no", async () => {
    const { addresses, wait } = setup();
    const token = tokenOf((await addresses.issue(target)).url);
    expect(await addresses.open(token, "client-a")).toMatchObject({ documentId: "doc_1" });
    for (const [t, c] of [
      [token, "client-b"],
      [token, ""],
      [`${token.slice(0, -1)}_`, "client-a"],
      ["../x", "client-a"],
    ] as const)
      expect(await addresses.open(t, c), `${t} ${c}`).toBeNull();
    wait(899);
    expect(await addresses.open(token, "client-a")).not.toBeNull();
    wait(1);
    expect(await addresses.open(token, "client-a")).toBeNull();
  });

  it("serves the shared bytes and no others", async () => {
    const { addresses } = setup();
    const row = await addresses.open(tokenOf((await addresses.issue(target)).url), "client-a");
    if (!row) throw new Error("not opened");
    expect(addresses.answer(row, bytes).headers).toMatchObject({
      "content-type": "text/plain",
      "cache-control": "no-store",
      "content-disposition": "attachment",
    });
    expect(() => addresses.answer(row, new Uint8Array([1]))).toThrow(RangeError);
  });

  it("refuses an address that is not https, a long life and a crooked media type", async () => {
    const { store, addresses } = setup();
    for (const base of ["http://a.example.in/x", "https://u:p@a.example.in", "https://a.in/?x=1"])
      expect(() => new DocumentAddresses({ store, base }), base).toThrow(RangeError);
    expect(() => new DocumentAddresses({ store, base: "https://a.in", ttlSeconds: 901 })).toThrow();
    await expect(addresses.issue({ ...target, mediaType: "text/html\r\nx: y" })).rejects.toThrow();
    await expect(addresses.issue({ ...target, sha256: "x" })).rejects.toThrow();
  });
});
