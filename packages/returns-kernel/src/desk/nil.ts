// A NIL return carried forward from the last one filed: DNBS-13 (quarter), DNBS-08 (month) and DNBS-09
// (week to a Friday). The filed XML with its days changed and nothing else, after the owner's tool. The file
// is read as tags and texts, never by an XML library: no entity is expanded and no address in it is opened.
// Only for a period with nothing to report; the lender says so, and signs.
import { ReturnsKernelError } from "../errors.js";
import { calendarDate } from "../packs.js";
import { addDays, daysBetween, endOfMonth, weekday } from "./dates.js";

export const NIL_RETURNS = ["DNBS-13", "DNBS-08", "DNBS-09"] as const;
export type NilReturn = (typeof NIL_RETURNS)[number];

export interface NilRollForwardInput {
  readonly return: NilReturn;
  /** The bytes of the last filed XML of the same return. */
  readonly previous: Uint8Array;
  /** The new reference date: a quarter's end, a month's end, or a Friday (YYYY-MM-DD). */
  readonly referenceDate: string;
  /** The day of signing: needed where the file holds one, refused where it does not. */
  readonly signedOn?: string | null;
}
export interface NilRollForward {
  readonly bytes: Uint8Array;
  readonly fileName: string;
  /** The company's code in the file. */
  readonly code: string;
  readonly from: { readonly start: string; readonly end: string };
  readonly to: { readonly start: string; readonly end: string };
  /** Every other element of the return, carried as it was: the person who signs reads through them. */
  readonly carried: readonly string[];
}

interface NilForm {
  /** The number in the file's name. */
  readonly number: string;
  readonly taxonomy: string;
  /** What says NIL; DNBS-09 has no such element. */
  readonly nil?: { readonly element: string; readonly value: "true" | "false" };
  readonly endWords: string;
}
const FORMS: Readonly<Record<NilReturn, NilForm>> = {
  "DNBS-13": {
    number: "R233",
    taxonomy: "dnbs13-entry.xsd",
    nil: { element: "WhetherNBFCHasOverseasExposure", value: "false" },
    endWords: "a quarter ends on 31 March, 30 June, 30 September or 31 December",
  },
  "DNBS-08": {
    number: "R242",
    taxonomy: "in-rbi-CRILC.xsd",
    nil: { element: "WhetherNilReporting", value: "true" },
    endWords: "the reference date is the last day of a month",
  },
  "DNBS-09": {
    number: "RDB",
    taxonomy: "in-rbi-CRILC-RDB.xsd",
    endWords: "the reference date is a Friday",
  },
};
/** Words in the name of an element that a return with nothing to report does not hold. */
const NOT_NIL =
  /borrower|customer|counterpart|party|default|slippage|sma[-_]?\d|smastatus|exposure|credit|transaction|amount|outstanding|limit(?!ed)|fund(ed|based)|loan|facilit|account(?!ing)|panof/i;
/**
 * What the head of a CRILC return may say. DNBS-09 has no element that says NIL and neither form has a golden
 * file, so any other field with something in it is taken for a thing reported.
 */
const HEAD =
  /signatory|official|employee|registration|address|(tele)?phone|mobile|landline|e-?mail|date|year|period|frequency|version|remark|place|city|state|pincode|category|classification|layer|nameof(the)?(reporting|company|nbfc|bank|institution|entity)|code|currency|scale|return|pan$/i;
/** Nothing in a field: blank, nought, or no. */
const NOTHING = /^(0+(\.0+)?|false)?$/;
/** A day in another form than the return's own: it would be carried with the old day. */
const OTHER_DAY =
  /^\d{1,2}[-/. ]([A-Za-z]{3,9}|\d{1,2})[-/., ]+\d{4}$|^\d{4}[/.]\d{1,2}[/.]\d{1,2}$/;
/** The fields a person signs with; a stray sign in one is carried into every later return. */
const SIGNATORY = [
  "NameOfSignatory",
  "DesignationOfSignatory",
  "AuthorisedSignatoryMobileNumber",
  "AuthorisedSignatoryLandlineNumber",
  "EMailIDOfAuthorisedReportingOfficial",
  "EmailAddressOfEmployee",
] as const;

const refuse = (message: string, field: string): never => {
  throw new ReturnsKernelError("input_invalid", message, field);
};
const BOM = [0xef, 0xbb, 0xbf] as const;
const MAX_BYTES = 1_000_000;
const DAY = /^\d{4}-\d{2}-\d{2}$/;

function startFor(form: NilReturn, end: string, old: { start: string; end: string }): string {
  const [y = 0, m = 1] = end.split("-").map(Number);
  const month = `${end.slice(0, 8)}01`;
  const bad = () => refuse(FORMS[form].endWords, "referenceDate");
  if (form === "DNBS-09")
    return weekday(end) === 5 ? addDays(end, daysBetween(old.end, old.start)) : bad();
  if (end !== endOfMonth(y, m)) return bad();
  if (form === "DNBS-08") return month;
  return m % 3 === 0 ? `${y}-${String(m - 2).padStart(2, "0")}-01` : bad();
}

/** A piece of the file: a tag, a comment, or a text with the element it stands in. */
interface Piece {
  text: string;
  readonly kind: "open" | "close" | "empty" | "text" | "other";
  readonly name: string;
  /** The elements around it, by their local names, the root first. */
  readonly path: readonly string[];
}
const local = (name: string) => name.slice(name.indexOf(":") + 1);
const attribute = (tag: string, name: string): string | undefined => {
  for (const [, k = "", v = ""] of tag.matchAll(/(?<=\s)([^\s=<>"']+)\s*=\s*("[^"]*"|'[^']*')/g))
    if (local(k) === name) return v.slice(1, -1);
  return undefined;
};

/** The file cut into its pieces, in one pass; joined again they are the file. Null: not a whole XML text. */
function piecesOf(x: string): Piece[] | null {
  const out: Piece[] = [];
  const path: string[] = [];
  for (let i = 0; i < x.length;) {
    if (x[i] !== "<") {
      const to = x.indexOf("<", i);
      const text = x.slice(i, to < 0 ? undefined : to);
      out.push({ text, kind: "text", name: "", path: [...path] });
      i += text.length;
      continue;
    }
    const [end, kind] = x.startsWith("<!--", i)
      ? (["-->", "other"] as const)
      : x.startsWith("<?", i)
        ? (["?>", "other"] as const)
        : ([">", "tag"] as const);
    const to = x.indexOf(end, i + (end === "-->" ? 4 : 1));
    if (to < 0) return null;
    const text = x.slice(i, to + end.length);
    i += text.length;
    if (kind === "other") {
      out.push({ text, kind, name: "", path: [...path] });
      continue;
    }
    const m = /^<(\/?)([A-Za-z_][\w.-]*(?::[A-Za-z_][\w.-]*)?)(?=[\s/>])[^<]*>$/.exec(text);
    if (!m) return null;
    const name = local(m[2] ?? "");
    if (m[1]) {
      if (path.pop() !== name) return null;
      out.push({ text, kind: "close", name, path: [...path] });
    } else {
      const empty = text.endsWith("/>");
      out.push({ text, kind: empty ? "empty" : "open", name, path: [...path] });
      if (!empty) path.push(name);
    }
    if (path.length > 20) return null;
  }
  return path.length === 0 ? out : null;
}

/** What a filed return must be before, and is again after, it is carried forward. */
function readNil(form: NilReturn, bytes: Uint8Array, field: string) {
  const f = FORMS[form];
  const wrong = () => refuse(`is not a filed ${form} (${f.number}) XML file`, field);
  const notNil = () =>
    refuse("is not a NIL return: prepare this period in the RBI's own form", field);
  if (bytes.length > MAX_BYTES) return refuse("is larger than a NIL return is", field);
  let x: string;
  try {
    // the mark at the start of the file is put back by the caller
    x = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return wrong();
  }
  if (/<!\s*(DOCTYPE|ENTITY)/i.test(x))
    return refuse("holds a document type, which no return has", field);
  const pieces = piecesOf(x);
  if (!pieces || pieces.find((p) => p.kind === "open")?.name !== "xbrl") return wrong();
  const schema = pieces.filter((p) => p.name === "schemaRef" && p.kind !== "close");
  if (
    schema.length !== 1 ||
    attribute(schema[0]?.text ?? "", "href")
      ?.split("/")
      .at(-1) !== f.taxonomy
  )
    return wrong();

  /** The whole text of an element that holds nothing else. */
  const textAt = (i: number): string => {
    const text = pieces[i + 1];
    if (pieces[i]?.kind === "empty" || text?.kind === "close") return "";
    if (text?.kind !== "text" || pieces[i + 2]?.kind !== "close")
      return refuse("holds a comment or a table inside a field", field);
    return text.text;
  };
  const inContext = (name: string) =>
    pieces.flatMap((p, i) =>
      p.kind === "open" && p.name === name && p.path.includes("context") ? [textAt(i).trim()] : [],
    );
  // a context with a member of an axis is a row of a table: a borrower, a country, a transaction
  if (pieces.some((p) => p.name === "scenario" || p.name === "segment")) return notNil();
  const [codes, starts, ends] = ["identifier", "startDate", "endDate"].map(inContext) as [
    string[],
    string[],
    string[],
  ];
  const [code = ""] = codes;
  const [start = ""] = starts;
  const [end = ""] = ends;
  const same = (xs: readonly string[]) => new Set(xs).size === 1;
  if (!same(codes) || !same(starts) || !same(ends) || !/^[A-Za-z0-9._-]{1,40}$/.test(code))
    return refuse("does not hold one period and the company's code", field);
  calendarDate(start, field);
  calendarDate(end, field);
  for (const day of inContext("instant"))
    if (![start, end, addDays(start, -1)].includes(day))
      return refuse("holds a day of another period", field);

  const facts = pieces.flatMap((p, i) =>
    (p.kind === "open" || p.kind === "empty") &&
    p.path.length === 1 &&
    !["schemaRef", "linkbaseRef", "roleRef", "arcroleRef", "context", "unit"].includes(p.name)
      ? [{ name: p.name, tag: p.text, value: textAt(i).trim(), at: i }]
      : [],
  );
  const said = facts.filter((x) => x.name === f.nil?.element);
  // xs:boolean has two forms of each word
  const word = (v: string) => (v === "1" ? "true" : v === "0" ? "false" : v);
  if (f.nil && (said.length === 0 || said.some((v) => word(v.value) !== f.nil?.value)))
    return notNil();
  for (const x of facts) {
    if (x.name === f.nil?.element) continue;
    if (NOTHING.test(x.value)) continue;
    // an amount is the only kind of field with a unit
    if (attribute(x.tag, "unitRef") !== undefined || NOT_NIL.test(x.name)) return notNil();
    if (form !== "DNBS-13" && !HEAD.test(x.name))
      return refuse(`holds the field ${x.name}, which no NIL return is known to have`, field);
    if (OTHER_DAY.test(x.value))
      return refuse(`the field ${x.name} holds a day that is not written YYYY-MM-DD`, field);
  }
  for (const x of facts)
    if (
      (SIGNATORY as readonly string[]).includes(x.name) &&
      (x.value
        ? /[^\p{L}\p{M}\p{N} .,'()&;@_+/-]/u.test(x.value.replace(/&#39;|&#x27;/gi, "'"))
        : // not every office has a landline
          x.name !== "AuthorisedSignatoryLandlineNumber")
    )
      return refuse(`the field ${x.name} is empty or holds a stray sign: correct it first`, field);
  return { pieces, facts, period: { start, end }, code };
}

/** The financial year a day is in, by its first year. */
const yearOf = (day: string) => Number(day.slice(0, 4)) - (day.slice(5) < "04-01" ? 1 : 0);

/** The next NIL return, or a refusal; the result is read and checked again before it is given out. */
export function nilRollForward(input: NilRollForwardInput): NilRollForward {
  const form = input.return;
  if (!NIL_RETURNS.includes(form)) return refuse("is not a return this function makes", "return");
  const end = calendarDate(input.referenceDate, "referenceDate");
  const { pieces, facts, period: old, code } = readNil(form, input.previous, "previous");
  const start = startFor(form, end, old);
  const week = daysBetween(old.start, old.end);
  if (
    startFor(form, old.end, old) !== old.start ||
    old.start > old.end ||
    (form === "DNBS-09" && week !== 6 && week !== 7)
  )
    return refuse("its period is not one of this return", "previous");
  if (old.end >= end) return refuse("is not of an earlier period", "previous");
  const holdsDay = facts.some((x) => x.name === "Date");
  const signed = input.signedOn ?? null;
  if (holdsDay !== (signed !== null))
    return refuse(
      holdsDay ? "the return holds the day of signing" : "the return holds no day of signing",
      "signedOn",
    );
  if (signed !== null && calendarDate(signed, "signedOn") <= end)
    return refuse("the day of signing comes after the reference date", "signedOn");

  const plain = (day: string) => day.replaceAll("-", "");
  const days = new Map([
    [addDays(old.start, -1), addDays(start, -1)],
    [old.start, start],
    [old.end, end],
  ]);
  const names = new Map(
    [...days].flatMap(([a, b]) => [[a, b] as const, [plain(a), plain(b)] as const]),
  );
  const inName = new RegExp(`(?<!\\d)(?:${[...names.keys()].join("|")})(?!\\d)`, "g");
  const setText = (at: number, to: string) => {
    const t = pieces[at + 1];
    if (t?.kind === "text") t.text = t.text.replace(/\S+/, () => to);
  };
  // the names of the contexts, and the days in them
  for (const [i, p] of pieces.entries()) {
    if (p.kind !== "open" && p.kind !== "empty") continue;
    const name = p.name === "context" ? "id" : p.path.length === 1 ? "contextRef" : null;
    if (name)
      p.text = p.text.replace(
        new RegExp(`(\\s${name}\\s*=\\s*)("[^"]*"|'[^']*')`),
        (_, before: string, v: string) => before + v.replace(inName, (d) => names.get(d) ?? d),
      );
    if (p.path.includes("context") && ["startDate", "endDate", "instant"].includes(p.name)) {
      const day = (pieces[i + 1]?.text ?? "").trim();
      setText(i, days.get(day) ?? day);
    }
  }
  // the fields that hold the day of signing or a day of the period, as their whole text; no other text
  const carried: string[] = [];
  for (const x of facts) {
    if (x.name === "Date" && signed !== null) setText(x.at, signed);
    else if (/financial_?year/i.test(x.name)) {
      if (yearOf(old.end) !== yearOf(end))
        return refuse(
          `the field ${x.name} is of another financial year: prepare it anew`,
          "previous",
        );
      carried.push(x.name);
    } else if (DAY.test(x.value) && (x.value === old.start || x.value === old.end))
      setText(x.at, days.get(x.value) ?? x.value);
    else if (x.name !== FORMS[form].nil?.element) carried.push(x.name);
  }

  const body = new TextEncoder().encode(pieces.map((p) => p.text).join(""));
  const bytes = BOM.every((b, i) => input.previous[i] === b)
    ? new Uint8Array([...BOM, ...body])
    : body;
  const made = readNil(form, bytes, "previous");
  if (made.period.start !== start || made.period.end !== end || made.code !== code)
    return refuse("could not be carried forward", "previous");
  return {
    bytes,
    // the RBI's name for DNBS-13; for the other two the same form, which is ours
    fileName: `${FORMS[form].number}_${code}_${end}.xml`,
    code,
    from: old,
    to: { start, end },
    carried,
  };
}
