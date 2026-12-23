---
"@infrabyx/ui": minor
---

The Equator theme, a product's whole token set, and tokens for shape (EquatorCl PR-EQ-019; R1-D-545; guide §7kd).

- **Equator only:** the `EQ` theme now carries the owner's colours of 30 November 2026 in all four themes, in place of teal, coral and green, with its shape (12 px corners, chip pills, no card shadow) and its own fourth chart series. No other product's page changes.
- `themeCss` also takes a whole set of your own, one `TokenSet` per theme, started from `buildTheme`. It refuses a set below a contrast floor.
- New optional tokens where the styles wrote a value themselves: `--radius-chip`, `--radius-dialog`, `--shadow-block`, `--shadow-block-hover`, `--pagetabs-edge`, `--nav-hover-line`, `--font-weight-heading`, `--main-width`, `--control-edge`. Unset, they give today's look.
- `border` on `surface` is now declared as decoration, with no contrast floor. Use `border-control` or `border-strong` for the edge of a control. A `switch` over `PairKind` has one more value, `decorative`.
