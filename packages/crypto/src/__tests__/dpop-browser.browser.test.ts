// `@infrabyx/crypto/dpop-browser` in Chromium (Finbyx PR-FBX-999, R1-D-506): the key pair is kept in
// IndexedDB as non-extractable CryptoKeys and survives a reload; two tabs that start at once share one
// key; sign-out deletes it and the next proof has a new one; the proofs pass the platform's verifier.
// Runs where Chromium is installed (CI's runners have it); skipped elsewhere.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import ts from "typescript";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chromium, type Browser, type BrowserContext, type Page } from "playwright-core";
import { verifyDpopProof } from "../dpop.js";
import { MemoryReplayStore } from "../regulated-jws.js";

function findChromium(): string | undefined {
  const env = process.env["IPB_CHROMIUM"];
  if (env && existsSync(env)) return env;
  for (const root of ["/opt/pw-browsers", `${process.env["HOME"] ?? ""}/.cache/ms-playwright`]) {
    if (!existsSync(root)) continue;
    for (const d of readdirSync(root)
      .filter((x) => /^chromium-\d+$/.test(x))
      .sort()
      .reverse())
      for (const sub of ["chrome-linux64/chrome", "chrome-linux/chrome"])
        if (existsSync(`${root}/${d}/${sub}`)) return `${root}/${d}/${sub}`;
  }
  return ["/usr/bin/google-chrome", "/usr/bin/chromium"].find(existsSync);
}

const exe = findChromium();
const ORIGIN = "http://localhost:4319"; // a secure context, served by the route below
const API = "https://api.example.test/v1/me";
// The module as a browser loads it: the TypeScript source with its types removed.
const MODULE = ts.transpileModule(
  readFileSync(fileURLToPath(new URL("../dpop-browser.ts", import.meta.url)), "utf8"),
  { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } },
).outputText;
const PAGE = `<!doctype html><html lang="en"><title>dpop</title><script type="module">
import * as m from "/dpop-browser.js"; window.dpop = m.browserDpop(); window.m = m; window.ready = true;
</script></html>`;

let browser: Browser;
let context: BrowserContext;

async function tab(): Promise<Page> {
  const page = await context.newPage();
  await page.goto(`${ORIGIN}/`);
  await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
  return page;
}
type W = {
  dpop: {
    thumbprint(): Promise<string>;
    proof(p: object): Promise<string>;
    signOut(): Promise<void>;
    persistent: boolean;
  };
};
const thumb = (p: Page) => p.evaluate(() => (window as unknown as W).dpop.thumbprint());

describe.skipIf(!exe)("dpop-browser in Chromium (PR-FBX-999)", () => {
  beforeAll(async () => {
    browser = await chromium.launch({ executablePath: exe! });
    context = await browser.newContext();
    await context.route(`${ORIGIN}/**`, (route) => {
      const path = new URL(route.request().url()).pathname;
      if (path === "/dpop-browser.js")
        return route.fulfill({ contentType: "text/javascript", body: MODULE });
      return route.fulfill({ contentType: "text/html", body: PAGE });
    });
  }, 60_000);
  afterAll(async () => browser?.close());

  it("keeps a non-extractable key in IndexedDB across a reload, and its proofs verify", async () => {
    const page = await tab();
    expect(await page.evaluate(() => (window as unknown as W).dpop.persistent)).toBe(true);
    const jkt = await thumb(page);
    const stored = await page.evaluate(
      () =>
        new Promise<{ extractable: boolean; exported: string; type: string }>((resolve, reject) => {
          const r = indexedDB.open("infrabyx-dpop", 1);
          r.onerror = () => reject(r.error);
          r.onsuccess = () => {
            const g = r.result.transaction("keys").objectStore("keys").get("default");
            g.onsuccess = async () => {
              const pair = g.result as CryptoKeyPair;
              const exported = await crypto.subtle.exportKey("jwk", pair.privateKey).then(
                () => "exported",
                (e: Error) => e.name,
              );
              resolve({
                extractable: pair.privateKey.extractable,
                exported,
                type: pair.privateKey.type,
              });
            };
          };
        }),
    );
    expect(stored).toEqual({ extractable: false, exported: "InvalidAccessError", type: "private" });

    await page.reload();
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
    expect(await thumb(page)).toBe(jkt);
    const proof = await page.evaluate(
      (api) => (window as unknown as W).dpop.proof({ htm: "GET", htu: api, accessToken: "at.1" }),
      API,
    );
    expect(
      await verifyDpopProof(proof, {
        method: "GET",
        url: API,
        accessToken: "at.1",
        jkt,
        replay: new MemoryReplayStore(),
      }),
    ).toMatchObject({ ok: true, jkt });
    await page.close();
  });

  it("gives two tabs that start at once the same key, and a new one after sign-out", async () => {
    const a = await tab();
    await a.evaluate(() => (window as unknown as W).dpop.signOut());
    const [b, c] = await Promise.all([tab(), tab()]);
    const [jb, jc] = await Promise.all([thumb(b), thumb(c)]);
    expect(jb).toBe(jc);
    await b.evaluate(() => (window as unknown as W).dpop.signOut());
    const d = await tab();
    const jd = await thumb(d);
    expect(jd).not.toBe(jb);
    for (const p of [a, b, c, d]) await p.close();
  });
});
