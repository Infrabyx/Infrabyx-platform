// Derived register columns (PR-FBX-65, R1-D-439): a column with `derived.expr` is computed from
// its row the way the filed template's formula column is (`@infrabyx/regcalc` cell expressions, in
// decimal), on every write and every export, and never entered. `checkDerived` refuses, when a
// definition is registered, an expression outside the language, a reference to a column the sheet
// does not have, a read of a column above its own data class, and a cycle; `deriveRow` computes a row's derived columns in dependency order.
import { dataClassRank } from "@infrabyx/contracts/data-class";
import {
  RegisterError,
  registerSheet,
  type RegisterColumn,
  type RegisterDefinition,
  type RegisterRowProblem,
  type RegisterSheet,
} from "@infrabyx/contracts/registers";
import {
  CellDate,
  CellError,
  D,
  RegcalcError,
  cellExprRefs,
  evalCellExpr,
  parseCellExpr,
  type BusinessCalendar,
  type CellExpr,
  type CellValue,
} from "@infrabyx/regcalc";

/** A constant a template reads from its Settings or Timelines sheet: `@name` in an expression. */
export type RegisterConstant = string | number | boolean;

export interface DeriveOptions {
  /** `TODAY()`: the date (`YYYY-MM-DD`) the row is computed as of. */
  today: string;
  /** Working days for NETWORKDAYS and WORKDAY; without one, Monday to Friday. */
  calendar?: BusinessCalendar;
  /** The register's constants by name. */
  constants?: Readonly<Record<string, RegisterConstant>>;
}

interface Plan {
  /** Derived columns of the sheet in an order where each comes after those it reads. */
  order: { col: RegisterColumn; expr: CellExpr }[];
}

const plans = new WeakMap<RegisterSheet, Plan>();

/** The sheet's derived columns, parsed and ordered; `definition_invalid` problems otherwise. */
function plan(sheet: RegisterSheet): Plan {
  const hit = plans.get(sheet);
  if (hit) return hit;
  const problems: RegisterRowProblem[] = [];
  const keys = new Set(sheet.columns.map((c) => c.key));
  const byKey = new Map(sheet.columns.map((c) => [c.key, c]));
  const parsed = new Map<string, { col: RegisterColumn; expr: CellExpr; reads: string[] }>();
  for (const c of sheet.columns) {
    if (!c.derived) continue;
    try {
      const expr = parseCellExpr(c.derived.expr);
      const reads = [...cellExprRefs(expr).columns];
      const unknown = reads.filter((k) => !keys.has(k));
      // A result is stored at its own column's class: it may not read a column of a higher class,
      // so a REGULATED value never reaches the unsealed `data` through an expression.
      const above = reads.filter((k) => {
        const r = byKey.get(k);
        return r !== undefined && dataClassRank(r.dataClass) > dataClassRank(c.dataClass);
      });
      if (unknown.length)
        problems.push({
          reason: "derived_invalid",
          column: c.key,
          detail: `reads ${unknown.join(", ")}, not a column of ${sheet.name}`,
        });
      else if (above.length)
        problems.push({
          reason: "derived_invalid",
          column: c.key,
          detail: `reads ${above.join(", ")}, of a higher data class than ${c.dataClass}`,
        });
      else parsed.set(c.key, { col: c, expr, reads });
    } catch (e) {
      if (!(e instanceof RegcalcError)) throw e;
      problems.push({ reason: "derived_invalid", column: c.key, detail: e.message });
    }
  }
  // Depth-first order; a column met again while still open is in a cycle.
  const order: Plan["order"] = [];
  const state = new Map<string, "open" | "done">();
  const visit = (k: string, path: string[]) => {
    const p = parsed.get(k);
    if (!p || state.get(k) === "done") return;
    if (state.get(k) === "open") {
      problems.push({
        reason: "derived_invalid",
        column: k,
        detail: `a cycle: ${[...path.slice(path.indexOf(k)), k].join(" → ")}`,
      });
      return;
    }
    state.set(k, "open");
    for (const r of p.reads) visit(r, [...path, k]);
    state.set(k, "done");
    order.push({ col: p.col, expr: p.expr });
  };
  for (const k of parsed.keys()) visit(k, []);
  if (problems.length) throw new RegisterError("definition_invalid", problems);
  const out = { order };
  plans.set(sheet, out);
  return out;
}

/** Refuse (`definition_invalid`) a definition whose derived columns cannot be computed. */
export function checkDerived(def: RegisterDefinition): void {
  const problems: RegisterRowProblem[] = [];
  for (const s of def.sheets)
    try {
      plan(s);
    } catch (e) {
      if (!(e instanceof RegisterError)) throw e;
      problems.push(
        ...(e.problems as RegisterRowProblem[]).map((p) => ({
          ...p,
          column: `${s.name}.${p.column}`,
        })),
      );
    }
  if (problems.length) throw new RegisterError("definition_invalid", problems);
}

/** The names of the constants (`@name`) that the sheet's derived columns read, sorted. */
export const constantsOf = (sheet: RegisterSheet): string[] =>
  [...new Set(plan(sheet).order.flatMap(({ expr }) => [...cellExprRefs(expr).constants]))].sort();

/** Whether the sheet has a derived column. */
export const hasDerived = (sheet: RegisterSheet): boolean => sheet.columns.some((c) => !!c.derived);

// A stored value as the expression sees it.
function cellOf(c: RegisterColumn, v: unknown): CellValue {
  if (v === undefined || v === null || v === "") return null;
  if (typeof v === "boolean") return v;
  if (typeof v === "number") return Number.isFinite(v) ? new D(String(v)) : null;
  if (typeof v === "string" && c.type === "date") return CellDate.of(v) ?? v;
  return typeof v === "string" ? v : null;
}

const constantOf = (v: RegisterConstant): CellValue =>
  typeof v === "number" ? new D(String(v)) : typeof v === "string" ? (CellDate.of(v) ?? v) : v;

// The computed value as the column's type stores it; `undefined` is blank; `null` does not fit.
function storedOf(c: RegisterColumn, v: CellValue): unknown {
  if (v === null || v === "") return undefined;
  const isDec = D.isDecimal(v);
  switch (c.type) {
    case "date":
      return v instanceof CellDate ? v.iso : null;
    case "number":
      return isDec ? (v as InstanceType<typeof D>).toNumber() : null;
    case "integer":
      return isDec && (v as InstanceType<typeof D>).isInteger()
        ? (v as InstanceType<typeof D>).toNumber()
        : null;
    case "boolean":
      return typeof v === "boolean" ? v : null;
    case "text":
    case "enum": {
      const t =
        typeof v === "string"
          ? v
          : v instanceof CellDate
            ? v.iso
            : typeof v === "boolean"
              ? v
                ? "TRUE"
                : "FALSE"
              : (v as InstanceType<typeof D>).toString();
      return c.type === "enum" && !c.enum!.includes(t) ? null : t;
    }
    default:
      return null;
  }
}

/**
 * The row with every derived column of `sheet` computed (blank results dropped), in dependency
 * order. Refuses (`row_invalid`) an Excel error the expression does not catch and a value its
 * column's type cannot hold; an unknown constant is refused (`row_invalid`, `derived_error`).
 */
export function deriveRow(
  def: RegisterDefinition,
  sheetName: string,
  data: Readonly<Record<string, unknown>>,
  o: DeriveOptions,
): Record<string, unknown> {
  const sheet = registerSheet(def, sheetName);
  const { order } = plan(sheet);
  if (!order.length) return { ...data };
  const out: Record<string, unknown> = { ...data };
  for (const { col } of order) delete out[col.key];
  const byKey = new Map(sheet.columns.map((c) => [c.key, c]));
  const problems: RegisterRowProblem[] = [];
  const scope = {
    column: (k: string) => cellOf(byKey.get(k)!, out[k]),
    constant: (name: string) => {
      const v = o.constants?.[name];
      return v === undefined ? undefined : constantOf(v);
    },
    today: o.today,
    ...(o.calendar ? { calendar: o.calendar } : {}),
  };
  for (const { col, expr } of order) {
    try {
      const v = storedOf(col, evalCellExpr(expr, scope));
      if (v === null)
        problems.push({
          reason: "derived_error",
          column: col.key,
          detail: `does not fit ${col.type === "enum" || col.type === "integer" ? "an" : "a"} ${col.type} column`,
        });
      else if (v !== undefined) out[col.key] = v;
    } catch (e) {
      if (e instanceof CellError)
        problems.push({ reason: "derived_error", column: col.key, detail: e.code });
      else if (e instanceof RegcalcError)
        problems.push({ reason: "derived_error", column: col.key, detail: e.message });
      else throw e;
    }
  }
  if (problems.length) throw new RegisterError("row_invalid", problems);
  return out;
}

/** Refuse (`row_invalid`, `derived_given`) a value given for a derived column of `sheet`. */
export function assertNoDerivedGiven(
  sheet: RegisterSheet,
  data: Readonly<Record<string, unknown>>,
): void {
  const given = sheet.columns.filter(
    (c) => c.derived && data[c.key] !== undefined && data[c.key] !== null && data[c.key] !== "",
  );
  if (given.length)
    throw new RegisterError(
      "row_invalid",
      given.map((c) => ({ reason: "derived_given" as const, column: c.key })),
    );
}

/** `registerExport`'s `derive`: each exported row recomputed as of `o.today`, never trusted. */
export const registerDeriver =
  (def: RegisterDefinition, o: DeriveOptions) =>
  (sheet: string, row: Readonly<Record<string, unknown>>): Record<string, unknown> =>
    deriveRow(def, sheet, row, o);

/** The date (`YYYY-MM-DD`) of `at` in `timeZone` (default Asia/Kolkata), for `TODAY()`. */
export function dateIn(at: Date, timeZone = "Asia/Kolkata"): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(at);
}
