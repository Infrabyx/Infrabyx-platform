// The rules of the database guard on `config.setting_value` (config/0010; Equator PR-EQ-030,
// R1-D-548): which registered keys are locked and which are under maker-checker. The migration
// identity loads them after the migrations (`infrabyx-migrate --settings`); the application role can
// only read them. A product compares them with its registry in a start-up or health check.
import type { SettingsRegistry } from "./registry.js";
import { markable } from "./two-people.js";
import type { SettingDef } from "./types.js";
import { isCustomFieldsKey } from "./validate.js";

export type SettingRuleKind = "open" | "locked" | "governed" | "governed_off" | "governed_fields";

export interface SettingRule {
  /** The key, or the registry's regular expression of a templated key. */
  key: string;
  isPattern: boolean;
  position: number;
  rule: SettingRuleKind;
  /** Whether a bool key's registered default is on; null for any other type (config/0011). */
  defaultOn: boolean | null;
  /** Further approval actions whose approved request may carry the value, sorted (config/0015). */
  actions: readonly string[];
  /** A tenant's mark "needs two people" counts for it (config/0018). */
  markable: boolean;
}

/** What the guard needs of a database client: `pg`'s `Client`, `PoolClient` or the kernel's `Tx`. */
export interface GuardClient {
  query(text: string, values?: unknown[]): Promise<{ rows: unknown[] }>;
}

export interface SettingGuardStatus {
  /** The stored rules are exactly the registry's. */
  inSync: boolean;
  /** No rules are stored, so the guard refuses nothing. */
  empty: boolean;
  /** Keys whose rule is absent, different or no longer registered. */
  differing: string[];
}

const kindOf = (d: SettingDef): SettingRuleKind =>
  d.locked
    ? "locked"
    : d.mc
      ? isCustomFieldsKey(d.key)
        ? "governed_fields"
        : "governed"
      : d.mcDeactivate
        ? "governed_off"
        : "open";

/**
 * What JavaScript and PostgreSQL read alike: escaped punctuation, `\\d`, `\\w` and plain groups. `\\b`,
 * for one, is a word boundary in one and a backspace in the other, so the rule would never match.
 */
function assertPortable(key: string, pattern: string): void {
  if (/\\[^.\-_/dw]|\(\?(?!:)|^\*/.test(pattern))
    throw new RangeError(`${key}: PostgreSQL would read the pattern ${pattern} differently`);
}

/** Every registered key's rule, in the registry's own order of matching. */
export function settingRules(registry: SettingsRegistry): SettingRule[] {
  const rules = new Map<string, SettingRule>();
  registry.all().forEach((d, position) => {
    if (d.pattern !== undefined) assertPortable(d.key, d.pattern);
    const key = d.pattern ?? d.key;
    // Of two templated keys with one pattern the registry finds the first.
    if (!rules.has(key))
      rules.set(key, {
        key,
        isPattern: d.pattern !== undefined,
        position,
        rule: kindOf(d),
        defaultOn: d.type === "bool" ? d.default === true : null,
        actions: [...(d.approvalActions ?? [])].sort(),
        markable: markable(d),
      });
  });
  return [...rules.values()];
}

/**
 * Make `config.setting_rule` equal to the registry, in one transaction of its own. `client` is one
 * connection (not a pool) as the migration identity. Values already stored are not checked.
 */
export async function syncSettingGuard(
  client: GuardClient,
  registry: SettingsRegistry,
): Promise<{ rules: number }> {
  const rules = settingRules(registry);
  const cols = [
    rules.map((r) => r.key),
    rules.map((r) => r.isPattern),
    rules.map((r) => r.position),
    rules.map((r) => r.rule),
    rules.map((r) => r.defaultOn),
    // Lists of different lengths do not fit one array: each goes as its JSON.
    rules.map((r) => JSON.stringify(r.actions)),
    rules.map((r) => r.markable),
  ];
  await client.query("begin");
  try {
    // One loader at a time; readers keep the rules of before until this commits.
    await client.query("lock table config.setting_rule in share row exclusive mode");
    await client.query("delete from config.setting_rule where key <> all($1::text[])", [cols[0]]);
    await client.query(
      `insert into config.setting_rule (key, is_pattern, position, rule, default_on, actions, markable)
       select u.key, u.is_pattern, u.position, u.rule, u.default_on,
              array(select jsonb_array_elements_text(u.actions::jsonb)), u.markable
         from unnest($1::text[], $2::boolean[], $3::integer[], $4::text[], $5::boolean[], $6::text[],
                     $7::boolean[])
              as u (key, is_pattern, position, rule, default_on, actions, markable)
       on conflict (key) do update
         set is_pattern = excluded.is_pattern, position = excluded.position, rule = excluded.rule,
             default_on = excluded.default_on, actions = excluded.actions,
             markable = excluded.markable, synced_at = now()
       where (setting_rule.is_pattern, setting_rule.position, setting_rule.rule, setting_rule.default_on,
              setting_rule.actions, setting_rule.markable)
             is distinct from (excluded.is_pattern, excluded.position, excluded.rule, excluded.default_on,
              excluded.actions, excluded.markable)`,
      cols,
    );
    // Also proves that PostgreSQL reads every pattern: a bad one fails here, not in a later write.
    await client.query("select count('' ~ key) from config.setting_rule where is_pattern");
    await client.query("commit");
    return { rules: rules.length };
  } catch (e) {
    await client.query("rollback").catch(() => undefined);
    throw e;
  }
}

/** Compare the stored rules with the registry, for a start-up or health check. Reads only. */
export async function settingGuardStatus(
  client: GuardClient,
  registry: SettingsRegistry,
): Promise<SettingGuardStatus> {
  const stored = (await client.query(
    "select key, is_pattern, position, rule, default_on, actions, markable from config.setting_rule",
  )) as {
    rows: Array<{
      key: string;
      is_pattern: boolean;
      position: number;
      rule: string;
      default_on: boolean | null;
      actions: string[];
      markable: boolean;
    }>;
  };
  const line = (r: Omit<SettingRule, "key" | "position">) =>
    `${r.isPattern}|${r.rule}|${r.defaultOn}|${[...r.actions].sort().join(",")}|${r.markable}`;
  const have = new Map(stored.rows.map((r) => [r.key, r]));
  const want = settingRules(registry);
  const differing = want
    .filter((w) => {
      const h = have.get(w.key);
      return (
        !h ||
        line({
          isPattern: h.is_pattern,
          rule: h.rule as SettingRuleKind,
          defaultOn: h.default_on,
          actions: h.actions,
          markable: h.markable,
        }) !== line(w) ||
        (w.isPattern && h.position !== w.position)
      );
    })
    .map((w) => w.key);
  const wanted = new Set(want.map((w) => w.key));
  differing.push(...stored.rows.filter((r) => !wanted.has(r.key)).map((r) => r.key));
  return {
    inSync: differing.length === 0,
    empty: stored.rows.length === 0,
    differing: differing.sort(),
  };
}
