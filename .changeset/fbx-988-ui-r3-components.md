---
"@infrabyx/ui": minor
---

R3 of the opt-in design style: the rest of the components sheet (PR-FBX-988; R1-D-489, owner question #303; guide
§7it). All server components; no new dependency or subpath.

- `ConfirmDialog`: a route-rendered confirmation for irreversible or regulated acts; works without script, modal with
  it, focus on Cancel for a destructive act, Esc cancels, focus returns to the opener.
- `ToastRegion` and `Toast`: success as a status that closes itself after 6 s unless hovered or focused; failure as an
  alert that stays; both dismissible; announced after hydration.
- `AutosaveChip`, `Stepper`.
- `SettingsRow` with `SettingClassBadge` (regulatory floor or commercial, as icon and word), `ChangeReview` (the
  maker-checker diff: before and after in text, consequences, maker and checker, Approve and Return with a required
  comment; `viewerIsMaker` shows why Approve is unavailable), `EffectiveDatedHistory`, `ActivityTimeline`.
- `VidhiPanel`: Vidhi's side panel, with the AI label, data class and autonomy always shown, sources, "Why this
  answer?" and a proposed action a person approves or dismisses.
- `FileDrop`: a file field whose whole zone takes a click or a drop, with each uploaded file's scan state.

**What FinbyxCl switches or changes:** render `ConfirmDialog` when the URL asks for a confirmation (write-off,
regulated submissions) instead of a hand-made modal; flash outcomes after the redirect as `Toast` inside one
`ToastRegion` in the shell, and keep showing errors where they happened; use `SettingsRow`, `ChangeReview` and
`EffectiveDatedHistory` for the settings screens and the checker's review (keep the maker-is-not-checker rule on the
server); `ActivityTimeline` on record pages; `VidhiPanel` for Vidhi beside the page, passing the AI label from
`@infrabyx/vidhi`; `FileDrop` for uploads, re-rendering the scan state; `Stepper` and `AutosaveChip` for long flows.
No setting, migration or environment variable.
