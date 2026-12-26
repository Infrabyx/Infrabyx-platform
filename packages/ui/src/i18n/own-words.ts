// Words of one group of screens, kept out of the base catalogue that every client view carries. A
// product's catalogue wins: it may set any of the keys.
import type { Catalogue, Messages } from "./messages.js";

export type Words<K extends string> = (
  key: K,
  vars?: Readonly<Record<string, string | number>>,
) => string;

export function ownWords<K extends string>(
  t: Messages,
  en: Readonly<Record<K, string>>,
  hi: Catalogue = {},
): Words<K> {
  const own: Catalogue = /^hi\b/.test(t.locale) ? hi : {};
  return (key, vars = {}) => {
    const set = t.t(key, vars);
    if (set !== key) return set;
    const text = own[key] ?? en[key];
    return text.replace(/\{([a-z_]+)\}/g, (m, n: string) => (n in vars ? String(vars[n]) : m));
  };
}
