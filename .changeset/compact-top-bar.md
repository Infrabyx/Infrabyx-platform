---
"@infrabyx/ui": minor
---

`Header` gains `compact` (R1-D-530): below 48rem the top bar is one row of 56 px (menu button, brand, a search
button, the utilities, the account menu). The search button opens `search` as a sheet at the top of the screen, a
native popover; focus moves to its field, and Esc returns focus to the button. `narrowUtilities` picks the icon
buttons kept in the narrow bar. `AppShell` gains `menuExtras`, shown at the top of the sidebar drawer below 48rem
(the business date, Create); the compact bar hides the switcher, the business date and Create only when the drawer
carries them. From 48rem the bar is unchanged. Opt-in: a header without `compact` renders as before.
