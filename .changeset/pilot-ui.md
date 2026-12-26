---
"@infrabyx/ui": patch
---

The root only re-exports, and names what it takes from a client component, so that Next.js can leave out what a page does not use (PR-FBX-1010).
