---
"@infrabyx/ui": minor
---

Page tabs in labelled sections, and a visible workspace label (FinbyxCl PR-FBX-985, PR-FBX-986, R1-D-528). `NavPage.section` splits `PageTabs` into one list per run of pages, each named by its visible label; `pageSections()` gives the runs. `WorkspaceSwitcher`'s `labelVisible` shows "Workspace" beside the name, still read once. Both are off unless used.
