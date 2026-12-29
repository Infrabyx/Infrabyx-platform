// Generate src/settings/registry.generated.ts from settings-tree.yaml (IPB-07-36, PL1 decision D-12).
// `--check` fails when the committed file is stale (CI).
import { readFileSync, writeFileSync } from "node:fs";
import { parse } from "yaml";

const root = new URL("../", import.meta.url);
const doc = parse(readFileSync(new URL("settings-tree.yaml", root), "utf8"));
const TIERS = ["PLATFORM", "PLAN", "BRAND", "TENANT", "ENTITY", "USER"];
const TYPES = [
  "bool",
  "int",
  "decimal",
  "string",
  "enum",
  "string[]",
  "enum[]",
  "cidr[]",
  "json",
  "locale",
  "route",
  "time",
  "range",
  "date",
];
const errors = [];
const seen = new Set();

function tsType(k) {
  let t;
  switch (k.type) {
    case "bool":
      t = "boolean";
      break;
    case "int":
    case "decimal":
      t = "number";
      break;
    case "enum":
      t = k.values.map((v) => JSON.stringify(v)).join(" | ");
      break;
    case "enum[]":
      t = `Array<${k.values.map((v) => JSON.stringify(v)).join(" | ")}>`;
      break;
    case "string[]":
    case "cidr[]":
      t = "string[]";
      break;
    case "json":
      t = "JsonValue";
      break;
    default:
      t = "string";
  }
  return k.default === null || k.default === undefined ? `${t} | null` : t;
}

for (const k of doc.keys) {
  if (seen.has(k.key)) errors.push(`duplicate key ${k.key}`);
  seen.add(k.key);
  if (!/^[a-z][a-z0-9_]*(\.([a-z0-9_]+|\{[a-z_]+\}[a-z0-9_]*))+$/.test(k.key))
    errors.push(`bad key ${k.key}`);
  if (!TIERS.includes(k.tier)) errors.push(`${k.key}: bad tier ${k.tier}`);
  if (!TYPES.includes(k.type)) errors.push(`${k.key}: bad type ${k.type}`);
  if ((k.type === "enum" || k.type === "enum[]") && !Array.isArray(k.values))
    errors.push(`${k.key}: enum needs values`);
  if (!k.locked && !Array.isArray(k.change))
    errors.push(`${k.key}: change roles required unless locked`);
  if (!k.source) errors.push(`${k.key}: source required`);
  if (k.mc_deactivate && (!["R2", "R4"].includes(k.mc_deactivate) || k.type !== "bool" || k.mc))
    errors.push(`${k.key}: mc_deactivate is R2 or R4 on a bool key without mc`);
  const items = ["min_items", "max_items", "unique_items"].filter((f) => k[f] !== undefined);
  if (items.length && !["string[]", "enum[]", "cidr[]"].includes(k.type))
    errors.push(`${k.key}: ${items.join(", ")} apply to list types only`);
  for (const f of ["min_items", "max_items"])
    if (k[f] !== undefined && !(Number.isInteger(k[f]) && k[f] >= 0 && k[f] <= 10000))
      errors.push(`${k.key}: ${f} is an integer from 0 to 10000`);
  if (k.min_items !== undefined && k.max_items !== undefined && k.min_items > k.max_items)
    errors.push(`${k.key}: min_items is above max_items`);
  if (k.unique_items !== undefined && typeof k.unique_items !== "boolean")
    errors.push(`${k.key}: unique_items is true or false`);
  if (
    k.effective_mode !== undefined &&
    !["immediate", "next_business_date", "next_open_period"].includes(k.effective_mode)
  )
    errors.push(`${k.key}: bad effective_mode ${k.effective_mode}`);
  if (
    k.min_notice_days !== undefined &&
    !(Number.isInteger(k.min_notice_days) && k.min_notice_days >= 0 && k.min_notice_days <= 366)
  )
    errors.push(`${k.key}: min_notice_days is an integer from 0 to 366`);
  if (k.class !== undefined && !["REGULATORY_FLOOR", "COMMERCIAL", "FIXED"].includes(k.class))
    errors.push(`${k.key}: bad class ${k.class}`);
  if (k.citation !== undefined && !(k.citation.instrument_ref && k.citation.section))
    errors.push(`${k.key}: citation has instrument_ref and section`);
  if (
    k.law_lines !== undefined &&
    (k.default !== undefined ||
      k.citation !== undefined ||
      !Array.isArray(k.law_lines) ||
      !k.law_lines.length ||
      !k.law_lines.every((l) => l.from && l.value !== undefined && l.instrument_ref && l.section))
  )
    errors.push(
      `${k.key}: law_lines take the place of default and citation; each has from, value, instrument_ref and section`,
    );
  // The committed file holds the first line; the registry hands out the one in force.
  else if (k.law_lines) {
    const [l] = k.law_lines;
    k.default = l.value;
    k.citation = { instrument_ref: l.instrument_ref, section: l.section, url: l.url };
  }
  if (k.tighten && !["min", "max", "superset", "subset", true, false].includes(k.tighten))
    errors.push(`${k.key}: bad tighten ${k.tighten}`);
}
const nodes = doc.tree.map((n) => n.n);
if (nodes.join(",") !== Array.from({ length: 20 }, (_, i) => i + 1).join(","))
  errors.push("tree must list nodes 1..20 in order");
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}

const isTemplate = (key) => key.includes("{");
const pattern = (key) =>
  "^" +
  key
    .split(".")
    // `{setting_key}` stands for the key of another setting, dots included.
    .map((seg) =>
      seg.replace(/\{[a-z_]+\}/g, (p) =>
        p === "{setting_key}" ? "([a-z0-9_-]+(?:\\.[a-z0-9_-]+)*)" : "([a-z0-9_-]+)",
      ),
    )
    .join("\\.") +
  "$";
const tsKey = (key) =>
  isTemplate(key) ? "`" + key.replace(/\{[a-z_]+\}/g, "${string}") + "`" : JSON.stringify(key);

const defs = doc.keys.map((k) => {
  const d = {
    key: k.key,
    tier: k.tier,
    type: k.type,
    default: k.default ?? null,
    ...(k.values ? { values: k.values } : {}),
    ...(k.min !== undefined ? { min: k.min } : {}),
    ...(k.max !== undefined ? { max: k.max } : {}),
    ...(k.min_items !== undefined ? { minItems: k.min_items } : {}),
    ...(k.max_items !== undefined ? { maxItems: k.max_items } : {}),
    ...(k.unique_items !== undefined ? { uniqueItems: k.unique_items } : {}),
    locked: Boolean(k.locked),
    ...(k.tighten !== undefined ? { tighten: k.tighten } : {}),
    userOverride: Boolean(k.user_override),
    ...(k.unit_override ? { unitOverride: true } : {}),
    // PR-FBX-15 part (1), owner answer #320 (R1-D-525).
    ...(k.product_override ? { productOverride: true } : {}),
    ...(k.branch_override ? { branchOverride: true } : {}),
    ...(k.client_override ? { clientOverride: true } : {}),
    ...(k.role_override ? { roleOverride: true } : {}),
    change: k.change ?? [],
    ...(k.change_at ? { changeAt: k.change_at } : {}),
    mc: k.mc ?? false,
    ...(k.mc_deactivate ? { mcDeactivate: k.mc_deactivate } : {}),
    ...(k.effective_mode !== undefined ? { effectiveMode: k.effective_mode } : {}),
    ...(k.min_notice_days !== undefined ? { minNoticeDays: k.min_notice_days } : {}),
    // PR-FBX-15 part (3) (R1-D-509); the registry checks them again when it is built.
    ...(k.class !== undefined ? { class: k.class } : {}),
    ...(k.citation !== undefined
      ? {
          citation: {
            instrumentRef: k.citation.instrument_ref,
            section: k.citation.section,
            ...(k.citation.url !== undefined ? { url: k.citation.url } : {}),
          },
        }
      : {}),
    ...(k.floor !== undefined ? { floor: k.floor } : {}),
    // Owner answer #395; the registry checks them when it is built.
    ...(k.law_lines
      ? {
          lawLines: k.law_lines.map((l) => ({
            from: l.from,
            value: l.value,
            citation: {
              instrumentRef: l.instrument_ref,
              section: l.section,
              ...(l.url !== undefined ? { url: l.url } : {}),
            },
          })),
        }
      : {}),
    ...(k.owner !== undefined ? { owner: k.owner } : {}),
    ...(k.checker_role !== undefined ? { checkerRole: k.checker_role } : {}),
    ...(k.checker_levels !== undefined
      ? {
          checkerLevels: k.checker_levels.map((l) => ({
            checkerRoles: l.checker_roles,
            ...(l.checkers !== undefined ? { checkers: l.checkers } : {}),
          })),
        }
      : {}),
    // PR-FBX-1011; the registry checks them when it is built.
    ...(k.approval_actions !== undefined ? { approvalActions: k.approval_actions } : {}),
    ...(k.ui_group !== undefined ? { uiGroup: k.ui_group } : {}),
    ...(k.levels_allowed !== undefined ? { levelsAllowed: k.levels_allowed } : {}),
    ...(k.step_up !== undefined ? { stepUp: k.step_up } : {}),
    ...(k.required !== undefined ? { required: k.required } : {}),
    ...(k.help ? { help: k.help } : {}),
    ...(isTemplate(k.key) ? { pattern: pattern(k.key) } : {}),
    source: k.source,
    ...(k.note ? { note: k.note } : {}),
  };
  return d;
});

const exact = doc.keys.filter((k) => !isTemplate(k.key));
const templ = doc.keys.filter((k) => isTemplate(k.key));
const out = `// GENERATED by scripts/gen-registry.mjs from settings-tree.yaml — do not edit by hand.
import type { SettingDef } from "./types.js";

export type JsonValue = null | boolean | number | string | JsonValue[] | { [k: string]: JsonValue };

export const SETTINGS_TREE_VERSION = ${JSON.stringify(String(doc.version))};

export const SETTINGS_TREE = ${JSON.stringify(doc.tree, null, 2)} as const;

export const CONSOLE_TREE = ${JSON.stringify(doc.console_tree, null, 2)} as const;

export const SETTING_DEFS: readonly SettingDef[] = ${JSON.stringify(defs, null, 2)};

/** Value type per registered key. Templated keys use template-literal index signatures. */
export type SettingValueMap = {
${exact.map((k) => `  ${tsKey(k.key)}: ${tsType(k)};`).join("\n")}
} & {
${templ.map((k) => `  [k: ${tsKey(k.key)}]: ${tsType(k)};`).join("\n")}
};

/** Every key code may read. An unregistered key fails typecheck (IPB-01 §01.5, @IPB-07-AT-05). */
export type SettingKey = keyof SettingValueMap & string;
`;
const file = new URL("src/settings/registry.generated.ts", root);
if (process.argv.includes("--check")) {
  let cur = "";
  try {
    cur = readFileSync(file, "utf8");
  } catch {
    // No file yet: it is stale.
  }
  if (cur !== out) {
    console.error(
      "src/settings/registry.generated.ts is stale; run pnpm --filter @infrabyx/config gen:registry",
    );
    process.exit(1);
  }
  console.log(`settings registry up to date (${defs.length} keys)`);
} else {
  writeFileSync(file, out);
  console.log(`wrote ${defs.length} keys`);
}
