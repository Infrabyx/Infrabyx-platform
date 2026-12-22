---
"@infrabyx/ui": patch
"@infrabyx/testing": patch
---

Two defects from the products' request lists (R1-D-538).

- `ui`: a required radio `OptionCardGroup` is now a `radiogroup`, so its `aria-required` is allowed and axe finds nothing (FinbyxCl PR-FBX-990). Turn `required` back on where you left it off.
- `testing`: `nextProxyZstdContractCases` takes a proxy typed with `NextRequest`, from what `toRequest` returns (EquatorCl PR-EQ-002). `c.run(proxy)` type-checks as the guide shows; remove the wrapper. No behaviour change.
