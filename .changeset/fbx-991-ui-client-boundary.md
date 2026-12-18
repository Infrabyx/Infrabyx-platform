---
"@infrabyx/ui": patch
---

Signed-in staff pages render in Next.js again (FinbyxCl PR-FBX-991; R1-D-491). Since 1.8.0 the top bar's
`CreateMenu` and `AccountMenu` handed the translator, an object with a function, to the client menu, and Next.js
refuses a function from a server component, so every page with either menu answered 500. They, and
`ModuleSwitcher`, now send the catalogue's templates as data (`messagesData`, `messagesFrom` in
`@infrabyx/ui/i18n`). `BusinessDatePicker` called `displayIso` from a client module on the server, which also
answered 500; `displayIso`, `checkAmount`, `wordsFor` and `messageFor` now live in plain modules, so a server may
call them. A new test builds a Next.js app with every server wrapper that hands work to a client component and
renders it as a server component and in Chromium; another refuses a value export from a `"use client"` module.

What to change: install 1.11.1 and remove the local wrapper around the Create and account menus. No API change, no
migration, setting or environment variable. `LinkMenu` and `ModuleSwitcherMenu` take `strings` from a server
component; `t` still works from a client component.
