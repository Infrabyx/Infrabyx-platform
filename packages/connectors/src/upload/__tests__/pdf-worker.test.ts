// The upload check of a PDF in a worker of its own: memory, time and number at once (PR-LD-26;
// owner, 24 Dec 2026, 08:55 IST; R1-D-597).
import { readFileSync } from "node:fs";
import { deflateSync } from "node:zlib";
import {
  PDF_ACTIVE_NAMES,
  PDF_REPORTED_NAMES,
  UPLOAD_MAX_INFLATED_BYTES,
} from "@infrabyx/contracts/ports";
import { describe, expect, it } from "vitest";
import { checkPdf, PDF_MAX_INFLATED_BYTES, pdfNames, wantedNames } from "../pdf.js";
import { checkPdfIsolated, PDF_CHECK_LIMITS } from "../pdf-worker.js";

const pdf = (data: Uint8Array): Uint8Array =>
  new Uint8Array(
    Buffer.concat([
      Buffer.from("%PDF-1.7\n1 0 obj<</Filter/FlateDecode>>stream\n"),
      data,
      Buffer.from("\nendstream endobj\n%%EOF"),
    ]),
  );
/** A file of about 600 bytes that unpacks to `n` bytes. */
const bomb = (n: number, fill: string | number) =>
  pdf(deflateSync(deflateSync(Buffer.alloc(n, fill), { level: 9 }), { level: 9 }));
/** Time enough for a slow machine, in the tests that are not about the time limit. */
const ROOM = { timeoutMs: PDF_CHECK_LIMITS.timeoutMs.max };
const refused = { ok: false, reason: "inflation_limit" };

describe("checkPdfIsolated (PR-LD-26)", () => {
  it("answers as `checkPdf` does", async () => {
    for (const f of [
      pdf(deflateSync(Buffer.from("<</Type/Page/Annots[]>>"))),
      pdf(deflateSync(Buffer.from("<</S/JavaScript/JS(x)>>"))),
      pdf(deflateSync(Buffer.from("<</S/J#61vaScript>>"))),
      new TextEncoder().encode("%PDF-1.7 <</Encrypt 1 0 R>>"),
      new TextEncoder().encode("%PDF-1.7 <</Filter/LZWDecode>>"),
      new Uint8Array(),
    ])
      expect(await checkPdfIsolated(f, ROOM)).toEqual(checkPdf(f));
  }, 60_000);

  it("leaves the caller's bytes as they are", async () => {
    const f = pdf(deflateSync(Buffer.from("<</Type/Page>>")));
    const before = Buffer.from(f);
    await checkPdfIsolated(f);
    expect(Buffer.from(f).equals(before)).toBe(true);
  });

  it("refuses a file at the time limit, and the process stays free meanwhile", async () => {
    let turns = 0;
    const tick = setInterval(() => turns++, 10);
    const t = performance.now();
    expect(await checkPdfIsolated(bomb(15e6, 1), { timeoutMs: 400 })).toEqual(refused);
    clearInterval(tick);
    expect(performance.now() - t).toBeLessThan(8_000);
    expect(turns).toBeGreaterThan(10);
  }, 30_000);

  it("refuses a file at the memory limit, unpacked bytes included", async () => {
    // 200 MB of zeros pass within the default memory and are refused below their size.
    const f = bomb(200e6, 0);
    expect(await checkPdfIsolated(f, ROOM)).toMatchObject({ ok: true });
    expect(await checkPdfIsolated(bomb(200e6, "41"), { ...ROOM, memoryMb: 100 })).toEqual(refused);
  }, 90_000);

  it("never runs more than the limit at once, and all come to their turn", async () => {
    const f = bomb(15e6, 1);
    const at = performance.now();
    const ends = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const r = await checkPdfIsolated(f, { timeoutMs: 400, atOnce: 1 });
        expect(r).toEqual(refused);
        return performance.now() - at;
      }),
    );
    ends.sort((a, b) => a - b);
    // One after the other: each waits for the whole time limit of those before it.
    ends.forEach((e, i) => expect(e).toBeGreaterThanOrEqual((i + 1) * 390));
  }, 60_000);

  it("holds two at once by default, and an option cannot pass the platform's limits", () => {
    expect(PDF_CHECK_LIMITS).toEqual({
      memoryMb: { default: 640, max: 1024 },
      timeoutMs: { default: 10_000, max: 30_000 },
      atOnce: { default: 2, max: 16 },
    });
  });
});

describe("the values `pdf.ts` states again", () => {
  it("are the contract's", () => {
    expect(PDF_MAX_INFLATED_BYTES).toBe(UPLOAD_MAX_INFLATED_BYTES);
    const all = [...PDF_ACTIVE_NAMES, ...PDF_REPORTED_NAMES];
    const r = checkPdf(
      new TextEncoder().encode(`%PDF-1.7 <<${all.map((n) => `/${n} `).join("")}>>`),
    );
    expect(r).toEqual({
      ok: true,
      active: [...PDF_ACTIVE_NAMES],
      reported: [...PDF_REPORTED_NAMES],
    });
  });

  it("are all the worker needs: it loads no package", () => {
    const text = readFileSync(new URL("../pdf.ts", import.meta.url), "utf8");
    const loaded = [...text.matchAll(/^import (?!type\b).*? from "(.+)";$/gm)].map((m) => m[1]);
    expect(loaded).toEqual(["node:worker_threads", "node:zlib"]);
  });
});

describe("wantedNames", () => {
  it("finds what `pdfNames` finds, in any bytes", () => {
    const wanted = new Set<string>([
      ...PDF_ACTIVE_NAMES,
      ...PDF_REPORTED_NAMES,
      ...["Encrypt", "LZWDecode", "LZW", "Crypt"],
    ]);
    const names = [...wanted];
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2147483648) % n;
    const ends = [..." \t\n\r\f\v/<>[]()%{}\xa0", "\x00", "x", "\x85", ""];
    for (let k = 0; k < 4_000; k++) {
      let s = "";
      for (let j = rnd(6); j >= 0; j--) {
        const n = names[rnd(names.length)]!;
        const c = rnd(n.length);
        const hex = n.charCodeAt(c).toString(16);
        const escaped = `${n.slice(0, c)}#${rnd(2) ? hex : hex.toUpperCase()}${n.slice(c + 1)}`;
        s += `${rnd(5) ? "/" : ""}${rnd(3) ? n : escaped}${ends[rnd(ends.length)]}`;
      }
      const b = Uint8Array.from(Buffer.from(s, "latin1"));
      const got = new Set<string>();
      wantedNames(b, got);
      expect([...got].sort(), JSON.stringify(s)).toEqual(
        [...pdfNames(b)].filter((n) => wanted.has(n)).sort(),
      );
    }
  });
});
