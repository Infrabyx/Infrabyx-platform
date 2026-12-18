---
"@infrabyx/ui": patch
---

PR-FBX-995 (a) (R1-D-498): the Next.js render test now renders every exported component of every subpath as a server component in an App Router page, checks that each page hydrates without an error, and fails when an export is rendered by no page. It found two faults, fixed here. `ClickToLoad` could not hydrate (React error #418: React does not hydrate a `<template>`'s children), so React threw the page's tree away and rendered it again in the browser; the provider's iframe is now the template's markup, every value attribute-escaped, and the consent controller clones it as before. `Tooltip` threw under `next dev` when its child came from a server component (a lazy reference, not an element); it now renders such a child as it is and links the description once mounted. Nothing to change in a product. See guide §7jb.
