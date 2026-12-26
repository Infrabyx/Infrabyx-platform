// The Studio frame's layout on the `ui` tokens: the section list beside the content from 64rem,
// a fold above it below that; everything reflows at 320 px.
export const STUDIO_CSS = String.raw`
.ibx-studio { display: grid; gap: var(--space-6); grid-template-columns: minmax(0, 1fr); }
@media (min-width: 64rem) { .ibx-studio { grid-template-columns: 14rem minmax(0, 1fr); } }
.ibx-studio__nav ul { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: var(--space-2); }
.ibx-studio__sections { display: none; }
.ibx-studio__fold { border: 1px solid var(--color-border-strong); border-radius: var(--radius-md); }
.ibx-studio__fold > summary { display: flex; align-items: center; min-height: 2.75rem; padding: 0 var(--space-3); cursor: pointer; font-weight: 700; }
.ibx-studio__fold > summary::before { content: "\25B8"; content: "\25B8" / ""; width: 1.5rem; }
.ibx-studio__fold[open] > summary::before { content: "\25BE"; content: "\25BE" / ""; }
.ibx-studio__fold > ul { gap: 0; padding: 0 0 var(--space-2); }
.ibx-studio__fold a { display: flex; align-items: center; min-height: 2.75rem; }
@media (min-width: 64rem) { .ibx-studio__sections { display: block; } .ibx-studio__fold { display: none; } }
.ibx-studio__nav a { display: block; padding: var(--space-2) var(--space-3); border-radius: var(--radius-md); }
.ibx-studio__nav a[aria-current="page"] { font-weight: 700; text-decoration: underline; background: var(--color-surface-raised); }
.ibx-studio__content { min-width: 0; }
.ibx-studio__content > * + * { margin-top: var(--space-5); }
.ibx-studio__box { border-top: 1px solid var(--color-border); padding-top: var(--space-4); }
.ibx-studio__box form { display: grid; gap: var(--space-3); max-width: 48rem; }
.ibx-studio__box textarea { font-family: var(--font-mono, monospace); min-height: 12rem; }
.ibx-studio__op { display: inline-block; margin: 0 var(--space-2) var(--space-2) 0; }
.ibx-studio__filter { display: flex; flex-wrap: wrap; gap: var(--space-3); align-items: end; }
.ibx-studio__reveal { overflow-wrap: anywhere; }
.ibx-badge { display: inline-block; padding: 0 var(--space-2); border: 1px solid var(--color-border-strong); border-radius: var(--radius-sm); font-size: var(--text-sm); }
.ibx-table td form { margin: 0 0 var(--space-2); }
.ibx-studio__blocks { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--space-4); }
.ibx-studio__block { border: 1px solid var(--color-border); border-radius: var(--radius-md); padding: var(--space-3); min-width: 0; }
.ibx-studio__ops { display: flex; flex-wrap: wrap; }
.ibx-studio__group, .ibx-studio__row { border: 1px solid var(--color-border); border-radius: var(--radius-sm); padding: var(--space-3); margin: 0; min-width: 0; display: grid; gap: var(--space-3); }
.ibx-studio__group legend, .ibx-studio__row legend { font-weight: 700; padding: 0 var(--space-1); }
.ibx-studio__json summary { cursor: pointer; }
`;
