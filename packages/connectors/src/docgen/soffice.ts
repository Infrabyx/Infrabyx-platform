// A filled `.docx` to ODT with LibreOffice itself (PR-UDF-094; R1-D-755). Gotenberg gives back PDFs
// only, so this runs `soffice` as a process of its own: in a worker whose image holds LibreOffice and
// that has no way to the network (guide), never in an API. The adapter
//   * takes only a `.docx` that is safe to open (`templateSafetyProblems`: no macro, no outside link,
//     no field that reads a file), at most `maxBytes`;
//   * gives each run a new folder with a profile of its own, an empty environment and an end after
//     `timeoutMs`, and removes the folder afterwards;
//   * reads the result back: a text document without macros or outside files, in which no character of
//     the letter's text is missing, its headers, footers and notes included. Otherwise it is refused
//     (IPB-PORT-002), never handed over. The look is not compared.
// Off behind `int.docgen.soffice.enabled`.
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, open, rm, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { PortError } from "@infrabyx/contracts/errors";
import { ODT_MIME } from "./odt.js";
import { readXml, templateSafetyProblems, type OoxmlZip } from "./template-safety.js";

const require = createRequire(import.meta.url);
type Zip = OoxmlZip & { generate(o: { type: "nodebuffer"; compression: "DEFLATE" }): Buffer };
const PizZip = require("pizzip") as new (data?: Uint8Array) => Zip;

const PORT = "DOCGEN";
const ADAPTER = "soffice";

export interface SofficeOdtConverterOptions {
  /** `int.docgen.soffice.enabled` (off by default). */
  enabled: () => Promise<boolean> | boolean;
  /**
   * The program and what stands before its own arguments; default `["soffice"]`. It has to see the
   * folder of the run under the same path.
   */
  command?: readonly [string, ...string[]];
  /** Default 60 seconds; at most five minutes. */
  timeoutMs?: number;
  /** The largest file in and out; default 50 MiB. */
  maxBytes?: number;
  /** Where the folders of the runs are made; default the system's folder for temporary files. */
  workDir?: string;
}

const failed = (reason: string, detail: string) =>
  new PortError("IPB-PORT-002", PORT, { adapter: ADAPTER, detail, meta: { reason } });
const refused = (reason: string, detail: string, meta: object = {}) =>
  new PortError("IPB-PORT-001", PORT, { adapter: ADAPTER, detail, meta: { reason, ...meta } });

/** How often each visible character occurs. */
function characters(text: string): Map<string, number> {
  const n = new Map<string, number>();
  for (const c of text.normalize("NFC").replace(/\s/gu, "")) n.set(c, (n.get(c) ?? 0) + 1);
  return n;
}
const holds = (all: string, part: string): boolean => {
  const got = characters(all);
  return [...characters(part)].every(([c, n]) => (got.get(c) ?? 0) >= n);
};

/** Fields that each program works out again, so that their last value may differ. */
const COUNTED = /^\s*(PAGE|NUMPAGES|SECTIONPAGES|SECTION|PAGEREF|DATE|TIME|PRINTDATE|SAVEDATE)\b/i;

/**
 * The words of a part of the `.docx`: the text of its runs, without the second copy of a text box,
 * which is for old readers, and without the last value of a page number or a date. With `ids`, only
 * the notes with these ids.
 */
function wordsOf(xml: string, ids?: ReadonlySet<string>): string {
  let out = "";
  let text = 0;
  let instr = 0;
  let without = 0;
  const fields: Array<{ instr: string; value: boolean }> = [];
  const skips = (el: string, attrs: ReadonlyArray<readonly [string, string]>) =>
    el === "Fallback" ||
    (el === "fldSimple" && COUNTED.test(attrs.find(([k]) => k === "instr")?.[1] ?? "")) ||
    (ids !== undefined &&
      /^(foot|end)note$/.test(el) &&
      !ids.has(attrs.find(([k]) => k === "id")?.[1] ?? ""));
  const open: boolean[] = [];
  readXml(xml, {
    open(el, attrs) {
      const skip = skips(el, attrs);
      open.push(skip);
      if (skip) without++;
      if (el === "t") text++;
      else if (el === "instrText") instr++;
      else if (el === "fldChar") {
        const type = attrs.find(([k]) => k === "fldCharType")?.[1];
        if (type === "begin") fields.push({ instr: "", value: false });
        else if (type === "separate" && fields.length) fields.at(-1)!.value = true;
        else if (type === "end") fields.pop();
      }
    },
    close(el) {
      if (open.pop()) without--;
      if (el === "t") text--;
      else if (el === "instrText") instr--;
    },
    text(v) {
      if (instr && fields.length) fields.at(-1)!.instr += v;
      else if (text && !without && !fields.some((f) => f.value && COUNTED.test(f.instr))) out += v;
    },
  });
  return out;
}

/** What the letter says: its body with the notes, and each header and footer that is shown. */
function letterOf(zip: Zip): { body: string; edges: string[] } {
  const part = (name: string) => zip.file(name)?.asText() ?? "";
  const main = part("word/document.xml");
  const notes = { footnote: new Set<string>(), endnote: new Set<string>() };
  const shown = new Set<string>();
  let evenPages = false;
  readXml(part("word/settings.xml"), {
    open(el, attrs) {
      if (el === "evenAndOddHeaders")
        evenPages = !/^(0|false|off)$/.test(attrs.find(([k]) => k === "val")?.[1] ?? "");
    },
    close() {},
    text() {},
  });
  // A section's references stand before its `titlePg`, so they are looked at when it ends.
  let refs: Array<{ id: string; type: string }> = [];
  let title = false;
  readXml(main, {
    open(el, attrs) {
      const get = (n: string) => attrs.find(([k]) => k === n)?.[1] ?? "";
      if (el === "footnoteReference") notes.footnote.add(get("id"));
      else if (el === "endnoteReference") notes.endnote.add(get("id"));
      else if (el === "headerReference" || el === "footerReference")
        refs.push({ id: get("id"), type: get("type") });
      else if (el === "titlePg") title = !/^(0|false|off)$/.test(get("val"));
    },
    close(el) {
      if (el !== "sectPr") return;
      for (const r of refs)
        if (r.type === "first" ? title : r.type === "even" ? evenPages : true) shown.add(r.id);
      refs = [];
      title = false;
    },
    text() {},
  });
  const edges: string[] = [];
  readXml(part("word/_rels/document.xml.rels"), {
    open(el, attrs) {
      const get = (n: string) => attrs.find(([k]) => k === n)?.[1] ?? "";
      if (el !== "Relationship" || !shown.has(get("Id"))) return;
      const target = get("Target");
      edges.push(wordsOf(part(target.startsWith("/") ? target.slice(1) : `word/${target}`)));
    },
    close() {},
    text() {},
  });
  return {
    body:
      wordsOf(main) +
      wordsOf(part("word/footnotes.xml"), notes.footnote) +
      wordsOf(part("word/endnotes.xml"), notes.endnote),
    edges,
  };
}

/** An address that leads out of the package. */
const OUTSIDE = /^\s*([a-z][a-z0-9+.-]*:|[/\\])|(^|[/\\])\.\.([/\\]|$)/i;

/** What is wrong with an ODT that was made from this `.docx`; empty when it may be handed over. */
export function odtProblems(odt: Uint8Array, docx: Uint8Array): string[] {
  let z: Zip;
  try {
    z = new PizZip(odt);
  } catch {
    return ["not_a_zip"];
  }
  const names = Object.keys(z.files);
  const content = z.file("content.xml")?.asText();
  // The first entry says what the file is, without compression, so that a reader sees it at once.
  const head = Buffer.from(odt.subarray(30, 38 + ODT_MIME.length)).toString("latin1");
  if (head !== `mimetype${ODT_MIME}` || content === undefined) return ["not_an_odt"];
  const problems = new Set<string>();
  if (names.some((n) => /^(Basic|Scripts)\//i.test(n))) problems.add("macro");
  // `office:scripts` itself is in every file, and empty.
  const read = (xml: string): string => {
    let words = "";
    const well = readXml(xml, {
      open(el, attrs) {
        if (el === "script" || el === "event-listener") problems.add("macro");
        else if (el === "dde-source" || el === "dde-connection") problems.add("outside_file");
        // `a` is a link that a person follows; everything else is loaded when the file is opened.
        else if (el !== "a" && attrs.some(([k, v]) => k === "href" && OUTSIDE.test(v)))
          problems.add("outside_file");
      },
      close() {},
      text(v) {
        words += v;
      },
    });
    if (!well) problems.add("not_an_odt");
    return words;
  };
  const words = read(content);
  const styles = read(z.file("styles.xml")?.asText() ?? "");
  const letter = letterOf(new PizZip(docx));
  if (!holds(words, letter.body) || letter.edges.some((e) => !holds(styles, e)))
    problems.add("text_missing");
  return [...problems];
}

export class SofficeOdtConverter {
  private readonly command: readonly [string, ...string[]];
  private readonly timeoutMs: number;
  private readonly maxBytes: number;

  constructor(private readonly o: SofficeOdtConverterOptions) {
    this.command = o.command ?? ["soffice"];
    this.timeoutMs = Math.min(o.timeoutMs ?? 60_000, 300_000);
    this.maxBytes = o.maxBytes ?? 50 * 1024 * 1024;
  }

  /** The converter's part of `DocxConverter`: put it beside Gotenberg's. */
  readonly convertDocxToOdt = async (docx: Uint8Array): Promise<Uint8Array> => {
    if (!(await this.o.enabled()))
      throw refused("switched_off", "int.docgen.soffice.enabled is off");
    if (docx.byteLength > this.maxBytes) throw refused("too_large", "the file is too large");
    let zip: Zip;
    try {
      zip = new PizZip(docx);
    } catch {
      throw refused("not_a_docx", "this is no .docx file");
    }
    const unsafe = templateSafetyProblems(zip);
    if (unsafe.length)
      throw refused("template_unsafe", "the file is not safe to open", {
        problems: unsafe.slice(0, 20),
      });
    // Written anew from what was checked, so that LibreOffice cannot find another part in the file.
    const checked = zip.generate({ type: "nodebuffer", compression: "DEFLATE" });
    const dir = await mkdtemp(join(this.o.workDir ?? tmpdir(), "ipb-odt-"));
    try {
      await mkdir(join(dir, "out"));
      await writeFile(join(dir, "document.docx"), checked, { mode: 0o600 });
      await this.run(dir);
      const odt = await this.read(join(dir, "out", "document.odt"));
      const problems = odtProblems(odt, checked);
      if (problems.length)
        throw failed("bad_result", `the converted file was refused: ${problems.join(", ")}`);
      return odt;
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  };

  private async read(path: string): Promise<Uint8Array> {
    let f;
    try {
      f = await open(path, "r");
    } catch {
      throw failed("no_result", "LibreOffice made no file");
    }
    try {
      if ((await f.stat()).size > this.maxBytes)
        throw failed("too_large", "the converted file is too large");
      return new Uint8Array(await f.readFile());
    } finally {
      await f.close();
    }
  }

  private run(dir: string): Promise<void> {
    const [program, ...before] = this.command;
    const args = [
      ...before,
      "--headless",
      "--norestore",
      "--nolockcheck",
      "--nodefault",
      "--nologo",
      `-env:UserInstallation=${pathToFileURL(join(dir, "profile")).href}`,
      "--convert-to",
      "odt:writer8",
      "--outdir",
      join(dir, "out"),
      join(dir, "document.docx"),
    ];
    return new Promise((done, fail) => {
      // A group of its own: LibreOffice starts a second program, and both have to end.
      const p = spawn(program, args, {
        cwd: dir,
        env: { PATH: "/usr/local/bin:/usr/bin:/bin", HOME: dir, LANG: "C.UTF-8" },
        stdio: "ignore",
        detached: true,
      });
      let late = false;
      const timer = setTimeout(() => {
        late = true;
        try {
          if (p.pid) process.kill(-p.pid, "SIGKILL");
        } catch {
          p.kill("SIGKILL");
        }
      }, this.timeoutMs);
      p.on("error", () => {
        clearTimeout(timer);
        fail(failed("not_started", "LibreOffice could not be started"));
      });
      p.on("close", (code) => {
        clearTimeout(timer);
        if (late) fail(failed("timeout", "LibreOffice took too long"));
        else if (code !== 0) fail(failed("failed", `LibreOffice ended with ${code}`));
        else done();
      });
    });
  }
}
