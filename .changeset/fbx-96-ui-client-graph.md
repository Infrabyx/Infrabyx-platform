---
"@infrabyx/ui": patch
---

PR-FBX-96 (R1-D-476): `ui` no longer ships `@infrabyx/contracts`' error catalogue and `zod` to the browser. Since
1.5.0 the module switcher's client menu reached `@infrabyx/contracts/errors` through `nav-core` and `shell`, so every
page that imported `@infrabyx/ui` carried about 32 kB gzipped more first-load JavaScript. `assertNavTree` and
`navForRoles` move to a module the client views never import; `ModuleSwitcher` checks the tree on the server
(`IPB-UX-002`, as before) and then renders the client menu; `MAX_TOP_LEVEL_NAV` lives in a module that imports
nothing; and `package.json` declares `"sideEffects": ["*.css"]`, so a client file that imports one name from the
root gets only that. The root export is unchanged: same names, same behaviour. A new size test bundles the client
graph and fails on any module outside `ui`'s own code or on growth beyond `client-size.json`'s allowance.
**Products:** take this version; no code change. Remove any temporary first-load budget raise made for `ui` 1.5 or
1.6. **FinbyxCl: `ui` 1.6.2 lets you restore `apps/public`'s first-load budget to 150 kB** (the platform's own
`apps/public` measured 176.0 kB before and 144.3 kB after, on all 16 routes). Keep `assertNavTree`, `navForRoles`
and anything throwing `IpbError` in server code (guide §7im). Owner accepted as built (#298, R1-D-478).
