// A safe expression language for the owner's rule tables (RATIO-M01's numerators, denominators,
// limits and "applies when"; PR-FBX-62, R1-D-346): numbers, "strings", `{item}` (a figure, blank
// as 0), `@name` (a profile value), + - * /, = <> < > <= >=, and IF, AND, OR, MIN, MAX, ABS, TRUE
// and FALSE, as Excel reads them (IF evaluates only the branch it takes; text compares without
// case). Parsed once into a tree and evaluated in decimal; nothing is ever passed to `eval`, and
// any other name is refused at parse time (`rule_pack_invalid`).
import { D, type Dec } from "./decimal.js";
import { RegcalcError } from "./errors.js";

export type ExprValue = Dec | string | boolean;
export type Expr =
  | { k: "num"; v: Dec }
  | { k: "str"; v: string }
  | { k: "bool"; v: boolean }
  | { k: "item"; name: string }
  | { k: "prof"; name: string }
  | { k: "neg"; a: Expr }
  | { k: "bin"; op: "+" | "-" | "*" | "/"; a: Expr; b: Expr }
  | { k: "cmp"; op: "=" | "<>" | "<" | ">" | "<=" | ">="; a: Expr; b: Expr }
  | { k: "fn"; name: "IF" | "AND" | "OR" | "MIN" | "MAX" | "ABS"; args: Expr[] };

const FNS = new Set(["IF", "AND", "OR", "MIN", "MAX", "ABS"]);
const bad = (src: string, why: string) =>
  new RegcalcError("rule_pack_invalid", `${why} in ${JSON.stringify(src)}`, "expression");

/** Parses `src`; refuses any token, name or function outside the language. */
export function parseExpr(src: string): Expr {
  if (typeof src !== "string" || src.length > 2000) throw bad(String(src), "not an expression");
  const toks: string[] = [];
  const re =
    /\s*(\{[a-z][a-z0-9_]*\}|@[a-z][a-z0-9_]*|"[^"]*"|[0-9]+(?:\.[0-9]+)?|<=|>=|<>|[-+*/=<>(),]|[A-Z]+)/y;
  let i = 0;
  while (i < src.length) {
    if (/^\s*$/.test(src.slice(i))) break;
    re.lastIndex = i;
    const m = re.exec(src);
    if (!m) throw bad(src, `unexpected ${JSON.stringify(src.slice(i, i + 10))}`);
    toks.push(m[1]!);
    i = re.lastIndex;
  }
  let p = 0;
  const peek = () => toks[p];
  const take = (t?: string) => {
    const x = toks[p++];
    if (x === undefined || (t !== undefined && x !== t)) throw bad(src, `expected ${t ?? "more"}`);
    return x;
  };
  const primary = (): Expr => {
    const t = take();
    if (t === "(") {
      const e = cmp();
      take(")");
      return e;
    }
    if (t === "-") return { k: "neg", a: primary() };
    if (t === "+") return primary();
    if (t.startsWith("{")) return { k: "item", name: t.slice(1, -1) };
    if (t.startsWith("@")) return { k: "prof", name: t.slice(1) };
    if (t.startsWith('"')) return { k: "str", v: t.slice(1, -1) };
    if (/^[0-9]/.test(t)) return { k: "num", v: new D(t) };
    if (t === "TRUE" || t === "FALSE") return { k: "bool", v: t === "TRUE" };
    if (FNS.has(t)) {
      take("(");
      const args: Expr[] = [];
      if (peek() !== ")") {
        args.push(cmp());
        while (peek() === ",") {
          take(",");
          args.push(cmp());
        }
      }
      take(")");
      const n = args.length;
      if ((t === "IF" && n !== 3) || (t === "ABS" && n !== 1) || n === 0)
        throw bad(src, `${t} takes ${t === "IF" ? 3 : t === "ABS" ? 1 : "1 or more"} arguments`);
      return { k: "fn", name: t as "IF", args };
    }
    throw bad(src, `unknown name ${t}`);
  };
  const term = (): Expr => {
    let a = primary();
    while (peek() === "*" || peek() === "/") a = { k: "bin", op: take() as "*", a, b: primary() };
    return a;
  };
  const add = (): Expr => {
    let a = term();
    while (peek() === "+" || peek() === "-") a = { k: "bin", op: take() as "+", a, b: term() };
    return a;
  };
  const cmp = (): Expr => {
    const a = add();
    const t = peek();
    if (t === "=" || t === "<>" || t === "<" || t === ">" || t === "<=" || t === ">=") {
      take();
      return { k: "cmp", op: t, a, b: add() };
    }
    return a;
  };
  const e = cmp();
  if (p !== toks.length) throw bad(src, `unexpected ${toks[p]}`);
  return e;
}

/** The `{item}` and `@profile` names an expression reads. */
export function exprNames(e: Expr, out = { items: new Set<string>(), profile: new Set<string>() }) {
  if (e.k === "item") out.items.add(e.name);
  else if (e.k === "prof") out.profile.add(e.name);
  else if (e.k === "neg") exprNames(e.a, out);
  else if (e.k === "bin" || e.k === "cmp") {
    exprNames(e.a, out);
    exprNames(e.b, out);
  } else if (e.k === "fn") e.args.forEach((x) => exprNames(x, out));
  return out;
}

export interface ExprScope {
  /** A figure by item code; blank is 0 (Excel's `N()`). */
  item(name: string): Dec | undefined;
  profile(name: string): ExprValue | undefined;
}

const num = (v: ExprValue): Dec => {
  if (typeof v === "boolean") return new D(v ? 1 : 0);
  if (typeof v === "string")
    throw new RegcalcError("input_invalid", "text in arithmetic", "expression");
  return v;
};
const truth = (v: ExprValue): boolean =>
  typeof v === "boolean" ? v : typeof v === "string" ? v !== "" : !v.isZero();

/** Evaluates `e` in decimal; a division by zero is refused (`input_out_of_range`). */
export function evalExpr(e: Expr, s: ExprScope): ExprValue {
  switch (e.k) {
    case "num":
    case "str":
    case "bool":
      return e.v;
    case "item":
      return s.item(e.name) ?? new D(0);
    case "prof": {
      const v = s.profile(e.name);
      if (v === undefined) throw RegcalcError.input(`profile.${e.name}`, "required");
      return v;
    }
    case "neg":
      return num(evalExpr(e.a, s)).neg();
    case "bin": {
      const a = num(evalExpr(e.a, s));
      const b = num(evalExpr(e.b, s));
      if (e.op === "/" && b.isZero())
        throw new RegcalcError("input_out_of_range", "division by zero", "expression");
      return e.op === "+"
        ? a.plus(b)
        : e.op === "-"
          ? a.minus(b)
          : e.op === "*"
            ? a.times(b)
            : a.div(b);
    }
    case "cmp": {
      const a = evalExpr(e.a, s);
      const b = evalExpr(e.b, s);
      let c: number;
      if (typeof a === "string" || typeof b === "string") {
        const x = String(a).toLowerCase();
        const y = String(b).toLowerCase();
        c = x === y ? 0 : x < y ? -1 : 1;
      } else c = num(a).cmp(num(b));
      return { "=": c === 0, "<>": c !== 0, "<": c < 0, ">": c > 0, "<=": c <= 0, ">=": c >= 0 }[
        e.op
      ];
    }
    case "fn": {
      if (e.name === "IF")
        return evalExpr(truth(evalExpr(e.args[0]!, s)) ? e.args[1]! : e.args[2]!, s);
      if (e.name === "AND") return e.args.every((x) => truth(evalExpr(x, s)));
      if (e.name === "OR") return e.args.some((x) => truth(evalExpr(x, s)));
      if (e.name === "ABS") return num(evalExpr(e.args[0]!, s)).abs();
      const xs = e.args.map((x) => num(evalExpr(x, s)));
      return e.name === "MIN" ? D.min(...xs) : D.max(...xs);
    }
  }
}
