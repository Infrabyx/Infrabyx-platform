// @infrabyx/contracts/custom-fields — the fields a tenant adds to a record type (IPB-07-40,
// `cst.custom_fields.<record_type>`; LawDocs PR-LD-07; R1-D-614). Plain functions without zod or the
// error catalogue: the settings service checks a definition with them, the form components draw it,
// and a product's server checks what was posted, all by the same rules.
import { holdsAadhaarLike, isAadhaarCarrierName, isAadhaarFieldName } from "./aadhaar.js";

export const CUSTOM_FIELD_TYPES = [
  "text",
  "long_text",
  "integer",
  "decimal",
  "date",
  "choice",
  "choices",
  "yes_no",
] as const;
export type CustomFieldType = (typeof CUSTOM_FIELD_TYPES)[number];

/** What the field may hold about a person, lowest first (IPB-07 §07.5, `pii_class`). */
export const CUSTOM_FIELD_PII_CLASSES = ["none", "personal", "sensitive"] as const;
export type CustomFieldPiiClass = (typeof CUSTOM_FIELD_PII_CLASSES)[number];

export interface CustomFieldOption {
  value: string;
  label: string;
  /** The label in another language, by its tag (`{ "hi-IN": "…" }`). */
  labels?: Record<string, string>;
}

/** One entry of the setting `cst.custom_fields.<record_type>`. */
export interface CustomFieldDef {
  /** The name it is stored under; never used again for another field. */
  key: string;
  label: string;
  labels?: Record<string, string>;
  hint?: string;
  hints?: Record<string, string>;
  type: CustomFieldType;
  pii_class: CustomFieldPiiClass;
  required?: boolean;
  /** Text: at most this many characters (`text` 200 and `long_text` 4,000 without it). */
  max_length?: number;
  /** `integer` and `decimal`: a number; `date`: `YYYY-MM-DD`. Both inclusive. */
  min?: number | string;
  max?: number | string;
  /** `choice` and `choices`. */
  options?: CustomFieldOption[];
  /** A help entry of the product's; the form's own applies without it. */
  help_key?: string;
  /** No longer asked. Values already stored stay readable. */
  retired?: boolean;
}

export const MAX_CUSTOM_FIELDS = 50;
export const MAX_CUSTOM_FIELD_OPTIONS = 100;
const TEXT_MAX = { text: 200, long_text: 4000 } as const;
const KEY = /^[a-z][a-z0-9_]{0,39}$/;
const OPTION = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,59}$/;
const LANGUAGE = /^[a-z]{2,3}(-[A-Z]{2})?$/;
const HELP_KEY = /^[a-z0-9][a-z0-9_.-]{0,119}$/;
/** Up to 15 digits before the point and 6 after: what a JavaScript number still holds exactly enough. */
const DECIMAL = /^-?\d{1,15}(\.\d{1,6})?$/;
const FIELD_KEYS = new Set([
  ...["key", "label", "labels", "hint", "hints", "type", "pii_class", "required", "max_length"],
  ...["min", "max", "options", "help_key", "retired"],
]);

/** Words that say a field holds personal data (owner, #353), in English and Hindi. */
const PERSONAL_NAMES: readonly (readonly [string, RegExp])[] = [
  ["PAN", /^pan$|^pan(card|no|num|number)|पैन/],
  ["account", /account|^acct|^(bank|ifsc|iban|upi|vpa)$|खाता|खाते/],
  ["card", /^(?!discard).*card(s|no|num|number|holder)?$|कार्ड/],
  ["phone", /phone|mobile|whatsapp|^(tel|cell)$|फ़ोन|फोन|मोबाइल/],
  ["e-mail", /e?mail(id|address)?$|ईमेल|ई-मेल/],
  ["birth date", /birth|^dob$|^born$|जन्म/],
  [
    "health",
    /health|medical|disease|illness|disab|diagnos|hospital|patient|pregnan|^(blood|hiv)|स्वास्थ्य|बीमारी|रोग|दिव्यांग|विकलांग|रक्त/,
  ],
  ["caste", /^caste(?!r)|^(obc|tribe|tribal)$|जाति/],
  ["religion", /religio|^faith$|धर्म/],
];
/** An example of such a value in the words of a field. */
const PERSONAL_SAMPLES: readonly (readonly [string, RegExp])[] = [
  ["PAN", /(?<![A-Z0-9])[A-Z]{5}\d{4}[A-Z](?![A-Z0-9])|AAAAA ?9999 ?A/],
  ["e-mail", /[^\s@]@[^\s@]+\.[a-z]{2}/i],
  ["phone", /(?<!\d)(?:\+?91[ -]?)?[6-9]\d{4}[ -]?\d{5}(?!\d)/],
  ["card", /(?<!\d)\d{4}([ -]?)\d{4}\1\d{4}\1\d{4}(?!\d)/],
];
const SECRET_NAME =
  /passw|passcode|passphrase|^(otp|cvv|cvc|mpin|tpin)|otp$|पासवर्ड|ओटीपी|^onetime(code|pass)/;

/** The words of a name: `mobileNo`, `mobile_no` and "Mobile no." give the same two. */
const wordsOf = (name: string): string[] =>
  name
    .normalize("NFKC")
    .replace(/\p{Cf}/gu, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/a\/c/g, "account")
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);

/** Passwords, PINs and one-time codes are never kept. A postal "PIN code" is something else. */
function asksForSecret(name: string): boolean {
  const w = wordsOf(name);
  return (
    w.some((x) => SECRET_NAME.test(x)) ||
    /\bone ?time (pass|pin|code)/.test(w.join(" ")) ||
    w.some((x, i) => x === "pin" && !/^(code|codes)$/.test(w[i + 1] ?? ""))
  );
}

/**
 * What personal data a field's own words point to, or null: its key, label, hint, their translations
 * and its options. Indian languages other than Hindi are recognised only by an example value.
 */
export function customFieldLooksPersonal(
  f: Pick<CustomFieldDef, "key" | "label" | "labels" | "hint" | "hints" | "options">,
): string | null {
  const names = [f.key, f.label, ...Object.values(f.labels ?? {})];
  const text = [
    ...names,
    ...(f.hint === undefined ? [] : [f.hint]),
    ...Object.values(f.hints ?? {}),
    ...(f.options ?? []).flatMap((o) => [o.value, o.label, ...Object.values(o.labels ?? {})]),
  ];
  const words = names.flatMap((n) => {
    const w = wordsOf(n);
    return [...w, w.join("")];
  });
  return (
    PERSONAL_NAMES.find(([, re]) => words.some((w) => re.test(w)))?.[0] ??
    PERSONAL_SAMPLES.find(([, re]) => text.some((t) => re.test(t.normalize("NFKC"))))?.[0] ??
    null
  );
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** One line of words: trimmed, no control characters (a NUL cannot be stored). */
const words = (v: unknown, max: number): v is string =>
  // eslint-disable-next-line no-control-regex
  typeof v === "string" && v.length <= max && v.trim() === v && v !== "" && !/[\0-\x1f]/.test(v);

function isDay(v: unknown): v is string {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().startsWith(v);
}

function translated(v: unknown, max: number): boolean {
  return (
    v === undefined ||
    (isObject(v) &&
      Object.keys(v).length <= 20 &&
      Object.entries(v).every(([k, x]) => LANGUAGE.test(k) && words(x, max)))
  );
}

function fieldError(f: unknown): string | null {
  if (!isObject(f)) return "is an object";
  const extra = Object.keys(f).find((k) => !FIELD_KEYS.has(k));
  if (extra !== undefined) return `has an unknown property "${extra.slice(0, 40)}"`;
  if (typeof f["key"] !== "string" || !KEY.test(f["key"]))
    return "needs a key of 1 to 40 small letters, digits and _, starting with a letter";
  if (!words(f["label"], 80)) return "needs a label of 1 to 80 characters";
  if (!translated(f["labels"], 80)) return "labels: a language tag and 1 to 80 characters each";
  if (f["hint"] !== undefined && !words(f["hint"], 200)) return "hint is 1 to 200 characters";
  if (!translated(f["hints"], 200)) return "hints: a language tag and 1 to 200 characters each";
  // No product keeps an Aadhaar number, a password or a one-time code, a tenant's own field included.
  const names = [f["key"], f["label"], ...Object.values((f["labels"] ?? {}) as object)] as string[];
  if (names.some((n) => isAadhaarFieldName(n) || isAadhaarCarrierName(n) || /आधार/.test(n)))
    return "asks for an Aadhaar number, which is not kept";
  if (names.some(asksForSecret)) return "asks for a password, PIN or one-time code: never kept";
  const type = f["type"] as CustomFieldType;
  if (!CUSTOM_FIELD_TYPES.includes(type)) return `type is one of ${CUSTOM_FIELD_TYPES.join(", ")}`;
  if (!CUSTOM_FIELD_PII_CLASSES.includes(f["pii_class"] as CustomFieldPiiClass))
    return `pii_class is one of ${CUSTOM_FIELD_PII_CLASSES.join(", ")}: choose one`;
  for (const k of ["required", "retired"])
    if (f[k] !== undefined && typeof f[k] !== "boolean") return `${k} is true or false`;
  if (
    f["help_key"] !== undefined &&
    !(typeof f["help_key"] === "string" && HELP_KEY.test(f["help_key"]))
  )
    return "help_key is not a help key";
  const cap = type === "text" || type === "long_text" ? TEXT_MAX[type] : 0;
  const len = f["max_length"];
  if (
    len !== undefined &&
    !(cap && Number.isInteger(len) && (len as number) >= 1 && (len as number) <= cap)
  )
    return cap ? `max_length is 1 to ${cap}` : "max_length applies to text only";
  const bound =
    type === "date"
      ? isDay
      : type === "integer"
        ? (v: unknown) => Number.isSafeInteger(v)
        : type === "decimal"
          ? (v: unknown) => typeof v === "number" && DECIMAL.test(String(v))
          : () => false;
  for (const k of ["min", "max"])
    if (f[k] !== undefined && !bound(f[k])) return `${k} does not fit the type ${type}`;
  if (
    f["min"] !== undefined &&
    f["max"] !== undefined &&
    (f["min"] as number) > (f["max"] as number)
  )
    return "min is above max";
  const options = f["options"];
  if (type !== "choice" && type !== "choices")
    return options === undefined ? null : "options apply to choice and choices only";
  if (!Array.isArray(options) || options.length < 1 || options.length > MAX_CUSTOM_FIELD_OPTIONS)
    return `needs 1 to ${MAX_CUSTOM_FIELD_OPTIONS} options`;
  const seen = new Set<string>();
  for (const o of options as unknown[]) {
    if (!isObject(o) || Object.keys(o).some((k) => !["value", "label", "labels"].includes(k)))
      return "an option has a value, a label and labels";
    if (typeof o["value"] !== "string" || !OPTION.test(o["value"]))
      return "an option's value is 1 to 60 letters, digits, _, . and -";
    if (!words(o["label"], 120) || !translated(o["labels"], 120))
      return "an option's label is 1 to 120 characters";
    if (seen.has(o["value"])) return `option "${o["value"]}" is there twice`;
    seen.add(o["value"]);
  }
  return null;
}

/** A field that looks like personal data cannot be filed as `none` (owner, #353). */
function classError(f: CustomFieldDef): string | null {
  if (f.pii_class !== "none") return null;
  const what = customFieldLooksPersonal(f);
  return what && `looks like personal data (${what}): choose the class personal or sensitive`;
}

/** What is wrong with a setting's value, each line starting with the field's key; empty when right. */
export function customFieldErrors(value: unknown): string[] {
  if (!Array.isArray(value)) return ["custom fields are a list"];
  if (value.length > MAX_CUSTOM_FIELDS) return [`at most ${MAX_CUSTOM_FIELDS} fields`];
  const out: string[] = [];
  const seen = new Set<string>();
  value.forEach((f: unknown, i) => {
    const key = isObject(f) && typeof f["key"] === "string" ? f["key"].slice(0, 40) : "";
    const why = fieldError(f) ?? classError(f as CustomFieldDef);
    if (why) out.push(`${key || `field ${i + 1}`}: ${why}`);
    else if (seen.has(key)) out.push(`${key}: is there twice`);
    seen.add(key);
  });
  return out;
}

/**
 * What a change may not do to fields that records may already hold: drop one (retire it instead),
 * give its key another type, or lower its class, which would leave stored personal data unprotected.
 * Both values have passed `customFieldErrors`; `null` is no value.
 */
export function customFieldChangeErrors(
  before: readonly CustomFieldDef[] | null,
  after: readonly CustomFieldDef[] | null,
): string[] {
  const next = new Map((after ?? []).map((f) => [f.key, f]));
  const rank = (f: CustomFieldDef) => CUSTOM_FIELD_PII_CLASSES.indexOf(f.pii_class);
  return (before ?? []).flatMap((b) => {
    const a = next.get(b.key);
    if (!a) return [`${b.key}: is retired, not removed, because records may hold it`];
    if (a.type !== b.type) return [`${b.key}: keeps its type ${b.type}; add another field`];
    if (rank(a) < rank(b)) return [`${b.key}: keeps its class ${b.pii_class}; add another field`];
    return [];
  });
}

/** A JSON value as text, whatever the order of its properties. */
const canon = (v: unknown): string =>
  Array.isArray(v)
    ? `[${v.map(canon).join()}]`
    : isObject(v)
      ? `{${Object.keys(v)
          .sort()
          .filter((k) => v[k] !== undefined)
          .map((k) => `${JSON.stringify(k)}:${canon(v[k])}`)
          .join()}}`
      : JSON.stringify(v ?? null);

/**
 * Whether a change of the setting needs a checker (owner, #353): it adds, changes or takes away a
 * field that holds personal data. What cannot be read as fields counts as personal. The database
 * guard of `@infrabyx/config` (0014) holds the same rule.
 */
export function customFieldsNeedChecker(before: unknown, after: unknown): boolean {
  const personal = (v: unknown): string =>
    v === null || v === undefined
      ? ""
      : Array.isArray(v)
        ? (v as unknown[])
            .filter((f) => !isObject(f) || f["pii_class"] !== "none")
            .map(canon)
            .sort()
            .join("\n")
        : canon(v);
  return personal(before) !== personal(after);
}

export type CustomFieldValue = string | number | boolean | string[];

export type CustomFieldProblem =
  | "required"
  | "wrong_type"
  | "too_long"
  | "below_min"
  | "above_max"
  | "not_an_option"
  | "aadhaar"
  | "unknown_field";

export interface CustomFieldFault {
  key: string;
  problem: CustomFieldProblem;
  /** The bound that was passed, for the message. */
  limit?: number | string;
}

export interface CheckedCustomFields {
  /** What to store: the current values with the changes, in the order of the fields. */
  values: Record<string, CustomFieldValue>;
  /** Empty when everything may be stored. */
  faults: CustomFieldFault[];
  /** The keys in `values` that hold personal data: seal them, and leave them out of logs and search. */
  personal: string[];
  sensitive: string[];
}

export const maxLengthOf = (f: CustomFieldDef): number | undefined =>
  f.type === "text" || f.type === "long_text" ? (f.max_length ?? TEXT_MAX[f.type]) : undefined;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

function valueFault(f: CustomFieldDef, v: unknown): Omit<CustomFieldFault, "key"> | null {
  const isOption = (x: unknown) => f.options?.some((o) => o.value === x) === true;
  const between = (x: number | string): Omit<CustomFieldFault, "key"> | null =>
    f.min !== undefined && x < f.min
      ? { problem: "below_min", limit: f.min }
      : f.max !== undefined && x > f.max
        ? { problem: "above_max", limit: f.max }
        : null;
  switch (f.type) {
    case "text":
    case "long_text": {
      const max = maxLengthOf(f)!;
      if (typeof v !== "string" || v.includes("\0") || (f.type === "text" && /[\r\n]/.test(v)))
        return { problem: "wrong_type" };
      if (v.length > max) return { problem: "too_long", limit: max };
      return holdsAadhaarLike(v) ? { problem: "aadhaar" } : null;
    }
    case "integer":
      if (!Number.isSafeInteger(v)) return { problem: "wrong_type" };
      return holdsAadhaarLike(String(v)) ? { problem: "aadhaar" } : between(v as number);
    case "decimal":
      return typeof v === "number" && DECIMAL.test(String(v))
        ? between(v)
        : { problem: "wrong_type" };
    case "date":
      return isDay(v) ? between(v) : { problem: "wrong_type" };
    case "choice":
      return isOption(v) ? null : { problem: "not_an_option" };
    case "choices":
      return Array.isArray(v) && new Set(v).size === v.length && v.every(isOption)
        ? null
        : { problem: "not_an_option" };
    case "yes_no":
      return typeof v === "boolean" ? null : { problem: "wrong_type" };
  }
}

/**
 * Checks values against the definitions in force. `input` holds the fields being written (`null`
 * clears one) and `current` what the record holds now. A value that does not change is accepted as
 * it is, so that a record from before a rule changed can still be saved; so is a retired field's.
 * Only a field of `input` or a new record's required field can be at fault.
 */
export function checkCustomFieldValues(
  defs: readonly CustomFieldDef[],
  input: Readonly<Record<string, unknown>>,
  current?: Readonly<Record<string, CustomFieldValue>> | null,
): CheckedCustomFields {
  const faults: CustomFieldFault[] = [];
  const known = new Map(defs.map((f) => [f.key, f]));
  for (const key of Object.keys(input))
    if (!known.has(key)) faults.push({ key: key.slice(0, 40), problem: "unknown_field" });
  const out: [string, CustomFieldValue][] = [];
  for (const f of defs) {
    const has = current && Object.hasOwn(current, f.key) ? current[f.key] : undefined;
    const given = Object.hasOwn(input, f.key);
    let v = given ? input[f.key] : has;
    if (v === null || v === "" || (Array.isArray(v) && v.length === 0)) v = undefined;
    if (v !== undefined && same(v, has)) {
      out.push([f.key, has!]);
      continue;
    }
    if (f.retired) {
      if (v !== undefined) faults.push({ key: f.key, problem: "unknown_field" });
      continue;
    }
    if (v === undefined) {
      if (f.required && (given || !current)) faults.push({ key: f.key, problem: "required" });
      continue;
    }
    const fault = valueFault(f, v);
    if (fault) faults.push({ key: f.key, ...fault });
    else out.push([f.key, v as CustomFieldValue]);
  }
  const holding = (c: CustomFieldPiiClass) =>
    out.map(([k]) => k).filter((k) => known.get(k)!.pii_class === c);
  return {
    values: Object.fromEntries(out),
    faults,
    personal: holding("personal"),
    sensitive: holding("sensitive"),
  };
}

/** The name a field is posted under: `cf.<key>`. */
export const customFieldName = (key: string): string => `cf.${key}`;

/**
 * Reads a posted form (`FormData`, `URLSearchParams`) into `checkCustomFieldValues`' input. A field
 * that was not posted is left out, except a choice of several, which a browser posts only when
 * something is ticked: its marker (`cf.<key>.shown`, sent by the form component) says it was there.
 * Text that is not a number stays text, so the check can say so.
 */
export function readCustomFields(
  defs: readonly CustomFieldDef[],
  form: { getAll(name: string): readonly unknown[] },
): Record<string, unknown> {
  const out: [string, unknown][] = [];
  for (const f of defs) {
    if (f.retired) continue;
    const name = customFieldName(f.key);
    const posted = form.getAll(name);
    if (f.type === "choices") {
      if (posted.length || form.getAll(`${name}.shown`).length) out.push([f.key, [...posted]]);
      continue;
    }
    if (!posted.length) continue;
    const raw = posted[posted.length - 1];
    const text = typeof raw === "string" ? raw.trim() : raw;
    if (f.type === "yes_no")
      out.push([f.key, text === "yes" ? true : text === "no" ? false : text === "" ? null : text]);
    else if (f.type === "integer" || f.type === "decimal") {
      const plain = typeof text === "string" ? text.replaceAll(",", "") : "";
      const fits = f.type === "integer" ? /^-?\d{1,15}$/ : DECIMAL;
      out.push([f.key, text === "" ? null : fits.test(plain) ? Number(plain) : text]);
    } else if (f.type === "long_text" && typeof text === "string")
      out.push([f.key, text.replaceAll("\r\n", "\n")]);
    else out.push([f.key, text]);
  }
  return Object.fromEntries(out);
}

/** The words of a field or an option in `language`, else its own `label`. */
export function customFieldLabel(
  f: Pick<CustomFieldDef | CustomFieldOption, "label" | "labels">,
  language: string,
): string {
  const l = f.labels;
  return (l && Object.hasOwn(l, language) ? l[language] : undefined) ?? f.label;
}
