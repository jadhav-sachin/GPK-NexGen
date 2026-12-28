# Nivaran OS | Design system 1.3

Working proposal for T02u review. Use the sign-in folded N as the single mark. Recreate one accessible vector and reuse it everywhere. Use the civic homepage C composition, A's sans type and B's waveform during capture. Keep illustrations on public pages. Never pass an illustration off as evidence. Mockups describe hierarchy. The route contract, permission rules and actual data take precedence over invented labels, dates and numbers.

## Shared tokens
| Role | Value | Use |
|---|---|---|
| Canvas / surface | #F7F8FC / #FFFFFF | Workspaces and panels |
| Ink / secondary | #0F172A / #475569 | Primary and supporting text |
| Action / hover | #4938CF / #3827AD | Primary action, active link |
| Selection | #EFEDFF | Current row, nav or selected step with explicit marker |
| Success / warning / danger | #08665D / #92400E / #B42318 | Label and icon on white, verify each pairing |
| Divider / field edge | #DBDFE9 / #64748B | Decorative rules / interactive boundaries |

Use existing shared CSS variables. Map existing names once. Inter or system sans with tested Noto Sans Devanagari fallback. Body 16/24, compact table 14/21, section 20/28 semibold, title 28/36 bold, hero fluid 36–64. Allow extra Devanagari line height. Use tabular numbers for dates and counts. Spacing 4/8/12/16/24/32/48. Field radius 10, panel 14, 1px borders, shadow for floating surfaces. Use a single icon family. One primary action per decision.

## Layout
Below 768px use 16px gutters, single column and 44px touch targets. Support safe area, software keyboard, long words and zoom. Collapse wordmark before hiding language. At 768–1023 use 24px gutters and a drawer. At 1024+ allow a 232px rail, 32px gutters, 1280px max content and a 2:1 queue/preview if both fit. When cramped, open case detail separately and preserve filters. Keep forms within 440px. Avoid duplicating inbox controls.

## Interaction contract
Reuse AppShell, LocaleMenu, Field, ActionButton, StatusLabel, CaseRow, Timeline, EvidencePanel, ConfirmDialog, RunStep and StatePanel across routes. Keep semantics native. Every state label includes text. Use visible 3px focus with offset, Escape and focus return in dialogs. Move focus to new page title or first invalid field. Announce results once. Preserve action widths while pending. 150ms button feedback, 200ms overlay, 250ms drawer. Prefer opacity and transform. Disable nonessential animation under reduced motion. Never delay navigation. Drive recording and trace motion from real events.
