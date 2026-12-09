// The few Python behaviours the oracle's output depends on, reproduced exactly (plan §3.3): its
// `str.strip()`, its `float()` of a string, its `datetime.strptime(v, "%d%m%Y")` and its ordering of
// strings by code point. Each is tested against the oracle's own results (test/fixtures).

/** The characters Python's `str.strip()` removes (`str.isspace()`), which JavaScript's `trim` differs from. */
const PY_SPACE = new Set(
  [
    "\t\n\v\f\r\x1c\x1d\x1e\x1f \x85\xa0\u1680",
    "\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a",
    "\u2028\u2029\u202f\u205f\u3000",
  ].join(""),
);

/**
 * A regular expression character class of Python's whitespace (`\s` in a `str` pattern, and what
 * `str.split()` splits on), for building patterns: JavaScript's `\s` differs from it.
 */
export const PY_WS = `[${[...PY_SPACE].map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`).join("")}]`;

/** Python's `str.split()` with no separator: runs of whitespace split, empty parts dropped. */
export function pySplit(s: string): string[] {
  return s.split(new RegExp(`${PY_WS}+`, "u")).filter((x) => x !== "");
}

/** Python's `str.strip()`. */
export function pyStrip(s: string): string {
  const cps = Array.from(s);
  let a = 0;
  let b = cps.length;
  while (a < b && PY_SPACE.has(cps[a] as string)) a++;
  while (b > a && PY_SPACE.has(cps[b - 1] as string)) b--;
  return cps.slice(a, b).join("");
}

const DIGITS = "[0-9](?:_?[0-9])*";
const PY_FLOAT = new RegExp(
  `^[+-]?(?:(?:${DIGITS}(?:\\.(?:${DIGITS})?)?|\\.${DIGITS})(?:[eE][+-]?${DIGITS})?|inf|infinity|nan)$`,
  "i",
);

/**
 * Python's `float(s)` for a string: the value, or `null` where Python raises `ValueError`. ASCII
 * digits only (Python also reads other scripts' digits; a CIC file holds none).
 */
export function pyFloat(s: string): number | null {
  const t = pyStrip(s);
  if (!PY_FLOAT.test(t)) return null;
  const lower = t.toLowerCase().replace(/_/g, "");
  const sign = lower.startsWith("-") ? -1 : 1;
  const body = lower.replace(/^[+-]/, "");
  if (body === "inf" || body === "infinity") return sign * Infinity;
  if (body === "nan") return NaN;
  return Number(lower);
}

const DMY = /^(3[01]|[12][0-9]|0[1-9]|[1-9]| [1-9])(1[0-2]|0[1-9]|[1-9])([0-9]{4})/i;

/**
 * Python's `datetime.strptime(v, "%d%m%Y")`: the date as YYYY-MM-DD, or `null` where Python raises.
 * As Python, the day and month may have one digit ("3011202" is 30 January 1202): the regular
 * expression's first match must consume the whole value, and the date must exist.
 */
export function pyStrptimeDMY(v: string): string | null {
  const m = DMY.exec(v);
  if (!m || m[0].length !== v.length) return null;
  const d = Number(m[1]);
  const mo = Number(m[2]);
  const y = Number(m[3]);
  if (y < 1) return null;
  const leap = (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0;
  const days = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mo - 1] as number;
  if (d > days) return null;
  return `${String(y).padStart(4, "0")}-${String(mo).padStart(2, "0")}-${String(d).padStart(2, "0")}`;
}

/** Python's string ordering: by code point (JavaScript's `<` orders by UTF-16 code unit). */
export function compareCodePoints(a: string, b: string): number {
  const x = Array.from(a);
  const y = Array.from(b);
  for (let i = 0; i < Math.min(x.length, y.length); i++) {
    const d = (x[i] as string).codePointAt(0)! - (y[i] as string).codePointAt(0)!;
    if (d !== 0) return d;
  }
  return x.length - y.length;
}

/** YYYY-MM-DD as the file's DDMMYYYY. */
export function ddmmyyyy(iso: string): string {
  return `${iso.slice(8, 10)}${iso.slice(5, 7)}${iso.slice(0, 4)}`;
}
