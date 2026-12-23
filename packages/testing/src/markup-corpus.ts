// Ways of hiding a link, an image or a script from a check of HTML or SVG that a person outside the
// product wrote (R1-D-592), as contract cases for every place that takes such text: the check must
// refuse it, or what it lets through must not hold the hidden part. Each entry is something a browser
// reads differently from JavaScript's `\s`, a lenient decoder or a plain text search.
import { expect } from "vitest";
import type { ContractCase } from "./contract.js";

export interface MarkupCase {
  name: string;
  markup: string;
}

const HOST = "hidden.example.test";
/** What must never be left inside a tag, as written and after decoding the references used here. */
const HIDDEN = /<[^>]*(?:hidden\.example|onerror\s*=)/i;
const SCRIPT = /(?:href|src)\s*=\s*["']?javascript:/i;
const decode = (s: string) =>
  s.replace(/&#x0*9;|&#0*9;|&tab;|&newline;|[\t\n\r]/gi, "").replace(/&colon;/gi, ":");

export const HOSTILE_HTML: readonly MarkupCase[] = [
  {
    name: "a link behind a no-break space",
    markup: `<a title=\u00a0" href=https://${HOST}/ x">x</a>`,
  },
  {
    name: "an image behind a no-break space",
    markup: `<img alt=\u00a0" src=https://${HOST}/p.png x">`,
  },
  {
    name: "a script behind a no-break space",
    markup: `<img alt=\u00a0" src=x onerror=alert(1) x">`,
  },
  {
    name: "an image behind a byte order mark",
    markup: `<img alt=\ufeff" src=https://${HOST}/p.png x">`,
  },
  {
    name: "an image behind a line separator",
    markup: `<img alt=\u2028" src=https://${HOST}/p.png x">`,
  },
  {
    name: "an image with no space before its source",
    markup: `<img alt="x"src="https://${HOST}/p.png">`,
  },
  {
    name: "a scheme split by a tab reference",
    markup: '<a href="java&#x09;script:alert(1)">x</a>',
  },
  { name: "a scheme split by a line break", markup: '<a href="java\nscript:alert(1)">x</a>' },
  { name: "a scheme in named references", markup: '<a href="javascript&colon;alert(1)">x</a>' },
];

export const HOSTILE_SVG: readonly MarkupCase[] = [
  {
    name: "a style sheet inside a description",
    markup: `<desc><style/><text>{} *{background:url(https://${HOST}/x)}</text><style>a{}</style></desc>`,
  },
  {
    name: "a style sheet inside a title",
    markup: `<title><style></style><text>{} *{background:url(https://${HOST}/x)}</text></title>`,
  },
  {
    name: "an import split by CDATA",
    markup: `<style>@im<![CDATA[x]]>port "https://${HOST}/a.css";</style>`,
  },
  {
    name: "an import split by an element",
    markup: `<style>@im<title>x</title>port "https://${HOST}/a.css";</style>`,
  },
  {
    name: "an import split by a comment",
    markup: `<style>@im<!--x-->port "https://${HOST}/a.css";</style>`,
  },
  { name: "an escaped import", markup: `<style>@\\69mport "https://${HOST}/a.css";</style>` },
  { name: "an escaped address", markup: `<rect style="fill:u\\72l(https://${HOST}/#a)"/>` },
  {
    name: "an image set",
    markup: `<rect style="background:image-set(&quot;https://${HOST}/a.png&quot; 1x)"/>`,
  },
  {
    name: "a font file",
    markup: `<style>@font-face{font-family:a;src:src("https://${HOST}/a.woff")}</style>`,
  },
  {
    name: "a reference behind a no-break space",
    markup: `<use href="\u00a0https://${HOST}/a.svg#a"/>`,
  },
].map((c) => ({ ...c, markup: `<svg xmlns="http://www.w3.org/2000/svg">${c.markup}</svg>` }));

/**
 * The cases for one entry point. `clean` returns what the product would store or show, or `null` when
 * it refuses the text. Run them with `for (const c of markupCorpusCases(...)) it(c.name, () => c.run(clean))`.
 */
export function markupCorpusCases(
  kind: "html" | "svg",
): ContractCase<(markup: string) => string | null | Promise<string | null>>[] {
  return (kind === "html" ? HOSTILE_HTML : HOSTILE_SVG).map((c) => ({
    name: `hides nothing: ${c.name}`,
    async run(clean) {
      const out = await clean(c.markup);
      if (out === null) return;
      if (kind === "svg") {
        // A logo has no reason to name another host, in whatever form; nor markup inside its texts.
        expect(out).not.toContain(HOST);
        expect(out).not.toMatch(/<(title|desc|style)\b[^>]*>[^<]*<(?!\/\1)/i);
        return;
      }
      expect(out).not.toMatch(HIDDEN);
      expect(decode(out)).not.toMatch(SCRIPT);
    },
  }));
}
