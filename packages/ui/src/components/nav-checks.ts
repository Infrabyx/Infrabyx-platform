// The navigation checks that need `@infrabyx/contracts` (PR-FBX-96): `assertNavTree` throws
// `IpbError` (`IPB-UX-002`) and `navForRoles` reads the product's role catalogue. They are kept out
// of `nav-core.ts` because the client views (`nav-client.tsx`) import that module, and the error
// catalogue and `zod` would otherwise ship to the browser on every page. Only server components
// (`nav.tsx`) import this module; the client size test fails if a client view reaches it.
import { IpbError } from "@infrabyx/contracts/errors";
import {
  catalogueWorkspaces,
  workspacesForRoles,
  type ProductRoleCatalogue,
} from "@infrabyx/contracts/roles";
import { MAX_TOP_LEVEL_NAV } from "./limits.js";
import {
  filterNavTree,
  isNavGroup,
  topLevelCount,
  type NavEntry,
  type NavGroup,
  type NavModule,
  type NavPage,
  type NavTree,
} from "./nav-core.js";

const NODE_ID = /^[A-Za-z][A-Za-z0-9_-]{0,63}$/;

/**
 * The tree a person holding `roles` sees under the product's role catalogue (Finbyx PR-FBX-945;
 * R1-D-463 §3.4). A group whose id is a workspace some catalogue role opens is kept only for a
 * person holding such a role together with its floor (`workspacesForRoles`); every other entry
 * stays as `keep` (default: everything) decides, as `filterNavTree` does. Groups left empty are
 * dropped. Showing a workspace grants nothing: the product's AUTHZ policy still decides each
 * screen and action.
 */
export function navForRoles(
  tree: NavTree,
  roles: readonly string[],
  catalogue: ProductRoleCatalogue,
  keep: (node: NavGroup | NavModule | NavPage) => boolean = () => true,
): NavEntry[] {
  const gated = catalogueWorkspaces(catalogue);
  const open = workspacesForRoles(roles, catalogue);
  return filterNavTree(tree, (node) => {
    if ("modules" in node && gated.has(node.id) && !open.has(node.id)) return false;
    return keep(node);
  });
}

/**
 * Refuses a tree over the ceiling (`IPB-UX-002`) or one whose ids repeat or cannot be used in an
 * `id` attribute (ids name the hint lines and the menu entries).
 */
export function assertNavTree(tree: NavTree, max: number = MAX_TOP_LEVEL_NAV): void {
  const n = topLevelCount(tree);
  if (n > max)
    throw new IpbError("IPB-UX-002", {
      detail: `${n} top-level nav entries (groups count once); at most ${max}`,
    });
  const seen = new Set<string>();
  const visit = (id: string) => {
    if (!NODE_ID.test(id)) throw new TypeError(`nav id "${id}" is not a plain identifier`);
    if (seen.has(id)) throw new TypeError(`nav id "${id}" is used twice`);
    seen.add(id);
  };
  for (const e of tree) {
    visit(e.id);
    for (const m of isNavGroup(e) ? e.modules : [e]) {
      if (m !== e) visit(m.id);
      for (const p of m.pages ?? []) visit(p.id);
    }
  }
}
